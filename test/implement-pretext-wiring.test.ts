/**
 * @fileoverview 验证 Implement 安装 Pretext 依赖及对应锁文件
 */
import {afterEach, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-pretext-install.ts");
const roots: string[] = [];

/**
 * 创建包管理器安装夹具
 * @param manager 包管理器
 * @returns 项目和命令替身路径
 */
function fixture(manager: "bun" | "pnpm" | "yarn" | "npm") {
    const root = mkdtempSync(join(tmpdir(), "parax-pretext-install-"));
    roots.push(root);
    const project = join(root, "project");
    const source = join(project, "src", "page.tsx");
    const bin = join(root, "bin");
    const log = join(root, "manager.json");
    mkdirSync(join(project, "src"), {recursive: true});
    mkdirSync(bin);
    writeFileSync(source, "export default null;\n");
    writeFileSync(join(project, "package.json"), JSON.stringify({name: "fixture", private: true}, null, 2) + "\n");
    const lockName = {bun: "bun.lock", pnpm: "pnpm-lock.yaml", yarn: "yarn.lock", npm: "package-lock.json"}[manager];
    writeFileSync(join(project, lockName), `${manager} lock before\n`);
    const stub = join(bin, manager);
    writeFileSync(stub, [
        "#!/usr/bin/env node",
        "const fs = require('fs'); const path = require('path');",
        "const pkgPath = path.join(process.cwd(), 'package.json');",
        "const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));",
        "pkg.dependencies = {...pkg.dependencies, '@chenglou/pretext': '0.0.8'};",
        "fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\\n');",
        `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(lockName)}), '@chenglou/pretext 0.0.8\\n');`,
        "fs.writeFileSync(process.env.STUB_LOG, JSON.stringify(process.argv.slice(2)));",
    ].join("\n"));
    chmodSync(stub, 0o755);
    return {root, project, source, bin, log, manager, lockName};
}

/**
 * 执行 Pretext 安装命令
 * @param fx 安装夹具
 * @param command CLI 动作
 * @returns 命令结果
 */
function run(fx: ReturnType<typeof fixture>, command = "install") {
    const child = Bun.spawnSync([process.execPath, CLI, command, fx.source], {
        cwd: fx.project,
        env: {...process.env, PATH: `${fx.bin}:${process.env.PATH}`, STUB_LOG: fx.log},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Implement Pretext dependency handoff", () => {
    for (const [manager, expected] of [
        ["bun", ["add", "--exact", "@chenglou/pretext@0.0.8"]],
        ["pnpm", ["add", "--save-exact", "@chenglou/pretext@0.0.8"]],
        ["yarn", ["add", "--exact", "@chenglou/pretext@0.0.8"]],
        ["npm", ["install", "--save-exact", "@chenglou/pretext@0.0.8"]],
    ] as const) {
        test(`${manager} installs the exact direct dependency and updates its lock`, () => {
            const fx = fixture(manager);
            const result = run(fx);
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            expect(JSON.parse(readFileSync(fx.log, "utf8"))).toEqual(expected);
            const pkg = JSON.parse(readFileSync(join(fx.project, "package.json"), "utf8"));
            expect(pkg.dependencies["@chenglou/pretext"]).toBe("0.0.8");
            expect(readFileSync(join(fx.project, fx.lockName), "utf8")).toContain("@chenglou/pretext 0.0.8");
            expect(JSON.parse(result.stdout)).toMatchObject({changed: true, manager, version: "0.0.8"});
        });
    }

    test("an already exact dependency is an idempotent no-op", () => {
        const fx = fixture("bun");
        const pkgPath = join(fx.project, "package.json");
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        pkg.dependencies = {"@chenglou/pretext": "0.0.8"};
        writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
        writeFileSync(join(fx.project, fx.lockName), "@chenglou/pretext 0.0.8\n");
        const result = run(fx);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({changed: false, manager: "bun"});
        expect(existsSync(fx.log)).toBe(false);
    });

    test("check mode reports missing handoff without changing the package", () => {
        const fx = fixture("npm");
        const before = readFileSync(join(fx.project, "package.json"), "utf8");
        const result = run(fx, "check");
        expect(result.exitCode).toBe(3);
        expect(JSON.parse(result.stdout)).toMatchObject({installed: false, manager: "npm"});
        expect(readFileSync(join(fx.project, "package.json"), "utf8")).toBe(before);
        expect(existsSync(fx.log)).toBe(false);
    });
});
