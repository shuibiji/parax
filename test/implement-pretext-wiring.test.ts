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
        "fs.mkdirSync('node_modules/@chenglou/pretext', {recursive: true});",
        "fs.writeFileSync('node_modules/@chenglou/pretext/package.json', JSON.stringify({name: '@chenglou/pretext', version: '0.0.8'}));",
        "fs.writeFileSync('node_modules/@chenglou/pretext/index.js', 'exports.ready = true;\\n');",
        manager === "npm"
            ? "fs.writeFileSync('package-lock.json', JSON.stringify({lockfileVersion: 3, packages: {'': {dependencies: pkg.dependencies}, 'node_modules/@chenglou/pretext': {version: '0.0.8'}}}));"
            : `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(lockName)}), '@chenglou/pretext 0.0.8\\n');`,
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
            const lock = readFileSync(join(fx.project, fx.lockName), "utf8");
            if (manager === "npm") {
                expect(JSON.parse(lock).packages["node_modules/@chenglou/pretext"].version).toBe("0.0.8");
            } else {
                expect(lock).toContain("@chenglou/pretext 0.0.8");
            }
            expect(JSON.parse(result.stdout)).toMatchObject({changed: true, manager, version: "0.0.8"});
        });
    }

    test.each(["absent", "outdated"])('restores a %s local dependency from a pinned workspace without changing the lock', (state) => {
        const fx = fixture("npm");
        const local = join(fx.project, "packages", "pretext");
        mkdirSync(local, {recursive: true});
        writeFileSync(join(local, "package.json"), JSON.stringify({name: "@chenglou/pretext", version: "0.0.8", main: "index.js"}));
        writeFileSync(join(local, "index.js"), "exports.ready = true;\n");
        writeFileSync(join(fx.project, "package.json"), JSON.stringify({name: "fixture", private: true, workspaces: ["packages/*"], dependencies: {"@chenglou/pretext": "0.0.8"}}));
        rmSync(join(fx.project, fx.lockName));
        const env = {
            ...process.env,
            HOME: fx.root,
            npm_config_cache: join(fx.root, "npm-cache"),
            npm_config_userconfig: join(fx.root, "npmrc"),
            npm_config_update_notifier: "false",
            npm_config_offline: "true",
            npm_config_audit: "false",
            npm_config_fund: "false",
        };
        const options = {cwd: fx.project, env, stdout: "pipe", stderr: "pipe"} as const;
        const prepare = Bun.spawnSync(["npm", "install", "--package-lock-only", "--ignore-scripts"], options);
        expect(prepare.exitCode, prepare.stderr.toString()).toBe(0);
        const lock = readFileSync(join(fx.project, fx.lockName), "utf8");
        const resolve = ["node", "-e", 'console.log(require("@chenglou/pretext").ready)'];
        if (state === "outdated") {
            const old = join(fx.project, "node_modules/@chenglou/pretext");
            mkdirSync(old, {recursive: true});
            writeFileSync(join(old, "package.json"), JSON.stringify({name: "@chenglou/pretext", version: "0.0.7"}));
            writeFileSync(join(old, "index.js"), "exports.ready = false;\n");
            const before = Bun.spawnSync(resolve, options);
            expect(before.exitCode, before.stderr.toString()).toBe(0);
            expect(before.stdout.toString().trim()).toBe("false");
        } else {
            expect(Bun.spawnSync(resolve, options).exitCode).not.toBe(0);
        }
        const install = Bun.spawnSync([process.execPath, CLI, "install", fx.source], options);
        expect(install.exitCode, install.stderr.toString()).toBe(0);
        const loaded = Bun.spawnSync(resolve, options);
        expect(loaded.exitCode, loaded.stderr.toString()).toBe(0);
        expect(loaded.stdout.toString().trim()).toBe("true");
        expect(readFileSync(join(fx.project, fx.lockName), "utf8")).toBe(lock);
    });

    test("npm repairs the Pretext lock entry when another package has the required version", () => {
        const fx = fixture("npm");
        const local = join(fx.project, "pretext");
        const unrelated = join(fx.project, "unrelated");
        mkdirSync(local);
        mkdirSync(unrelated);
        const localManifest = {name: "@chenglou/pretext", version: "0.0.7"};
        const owner = {name: "fixture", private: true, workspaces: ["pretext", "unrelated"], dependencies: {"@chenglou/pretext": "0.0.7"}};
        writeFileSync(join(local, "package.json"), JSON.stringify(localManifest));
        writeFileSync(join(local, "index.js"), "exports.ready = true;\n");
        writeFileSync(join(unrelated, "package.json"), JSON.stringify({name: "unrelated", version: "0.0.8"}));
        writeFileSync(join(fx.project, "package.json"), JSON.stringify(owner));
        const lockPath = join(fx.project, fx.lockName);
        rmSync(lockPath);
        const env = {
            ...process.env,
            HOME: fx.root,
            npm_config_cache: join(fx.root, "npm-cache"),
            npm_config_userconfig: join(fx.root, "npmrc"),
            npm_config_update_notifier: "false",
            npm_config_offline: "true",
            npm_config_audit: "false",
            npm_config_fund: "false",
        };
        const options = {cwd: fx.project, env, stdout: "pipe", stderr: "pipe"} as const;
        const prepare = Bun.spawnSync(["npm", "install", "--ignore-scripts"], options);
        expect(prepare.exitCode, prepare.stderr.toString()).toBe(0);
        expect(JSON.parse(readFileSync(lockPath, "utf8")).packages.pretext.version).toBe("0.0.7");
        localManifest.version = "0.0.8";
        owner.dependencies["@chenglou/pretext"] = "0.0.8";
        writeFileSync(join(local, "package.json"), JSON.stringify(localManifest));
        writeFileSync(join(fx.project, "package.json"), JSON.stringify(owner));
        const install = Bun.spawnSync([process.execPath, CLI, "install", fx.source], options);
        expect(install.exitCode, install.stderr.toString()).toBe(0);
        expect(JSON.parse(readFileSync(lockPath, "utf8")).packages.pretext.version).toBe("0.0.8");
        expect(JSON.parse(install.stdout.toString()).changed).toBe(true);
    });

    test("an already exact dependency is an idempotent no-op", () => {
        const fx = fixture("bun");
        const pkgPath = join(fx.project, "package.json");
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        pkg.dependencies = {"@chenglou/pretext": "0.0.8"};
        writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
        writeFileSync(join(fx.project, fx.lockName), "@chenglou/pretext 0.0.8\n");
        const moduleDir = join(fx.project, "node_modules/@chenglou/pretext");
        mkdirSync(moduleDir, {recursive: true});
        writeFileSync(join(moduleDir, "package.json"), JSON.stringify({name: "@chenglou/pretext", version: "0.0.8"}));
        writeFileSync(join(moduleDir, "index.js"), "exports.ready = true;\n");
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
