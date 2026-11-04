/**
 * @fileoverview 验证升级只接受记录完整且包名正确的受管安装
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const UPGRADE = join(ROOT, "bin", "parax-upgrade.ts");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {name: string; version: string};
let sandbox = UNINITIALIZED_DIR;
let runtimeRoot = UNINITIALIZED_DIR;
let binDir = UNINITIALIZED_DIR;
let env: LifecycleEnvironment;

/**
 * 写入受管安装及其实际包信息
 * @param manifest 实际包字段覆盖值
 * @param marker 所有权记录覆盖值
 */
function stubRuntime(manifest: Record<string, unknown> = {}, marker: Record<string, unknown> = {}): void {
    writeFileSync(join(runtimeRoot, "package.json"), JSON.stringify({
        name: PACKAGE.name, version: PACKAGE.version, ...manifest,
    }));
    writeFileSync(join(runtimeRoot, ".parax-owned.json"), JSON.stringify({
        package: PACKAGE.name, version: PACKAGE.version, host: "claude",
        installation: {method: "npm", mode: "global"}, ...marker,
    }));
}

/**
 * 写入记录版本查询的 npm 模拟命令
 * @param version 版本输出
 * @param exitCode 退出码
 */
function stubNpm(version = PACKAGE.version, exitCode = 0): void {
    const path = join(binDir, "npm");
    writeFileSync(path, `#!${process.execPath}
import {appendFileSync} from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(join(binDir, "npm.argv"))}, JSON.stringify(args) + "\\n");
if (args.join(" ") !== "view parax-skills version") {
    process.exit(91);
}
console.log(${JSON.stringify(version)});
process.exit(${exitCode});
`);
    chmodSync(path, 0o755);
}

/**
 * 读取模拟命令收到的参数
 */
function npmCalls(): string[][] {
    const path = join(binDir, "npm.argv");
    return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

/**
 * 在隔离主目录中执行生产升级器
 */
function runUpgrade() {
    const result = Bun.spawnSync([process.execPath, UPGRADE], {
        cwd: sandbox, env: {...process.env, ...env, PATH: `${binDir}:${process.env.PATH ?? ""}`},
        stdin: "ignore", stdout: "pipe", stderr: "pipe",
    });
    return {exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-upgrade-id-"));
    env = lifecycleEnvironment(sandbox);
    runtimeRoot = join(env.HOME, ".parax", "runtime");
    binDir = join(sandbox, "fake-bin");
    mkdirSync(runtimeRoot, {recursive: true});
    mkdirSync(binDir, {recursive: true});
});
afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("upgrade installation identity", () => {
    test("missing owned installations stop before registry access", () => {
        rmSync(runtimeRoot, {recursive: true});
        stubNpm();
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("no parax-owned host installation found");
        expect(npmCalls()).toEqual([]);
    });

    test.each([undefined, "", "Changed package description"])("package identity does not depend on description: %j", (description) => {
        stubRuntime({description});
        stubNpm();
        const result = runUpgrade();
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toBe(`PARAX_ALREADY_CURRENT ${PACKAGE.version} ${PACKAGE.version}\n`);
        expect(npmCalls()).toEqual([["view", "parax-skills", "version"]]);
    });

    test.each(["parax", "another-package"])("rejects an installed package named %s", (name) => {
        stubRuntime({name});
        stubNpm();
        expect(runUpgrade().exitCode).not.toBe(0);
        expect(npmCalls()).toEqual([]);
    });

    test.each(["9.0", "01.0.0", "latest"])("rejects an invalid installed version %s", (version) => {
        stubRuntime({version});
        stubNpm();
        expect(runUpgrade().exitCode).not.toBe(0);
        expect(npmCalls()).toEqual([]);
    });

    test.each([
        {installation: {method: "package"}},
        {installation: {method: "git", source: "relative/source"}},
        {installation: {method: "npm", mode: "unknown"}},
        {package: "parax"},
        {host: "codex"},
    ])("rejects invalid ownership without guessing a source: %j", (marker) => {
        stubRuntime({}, marker);
        stubNpm();
        expect(runUpgrade().exitCode).not.toBe(0);
        expect(npmCalls()).toEqual([]);
    });

    test("an invalid second host is not ignored", () => {
        stubRuntime();
        stubNpm();
        const second = join(env.HOME, ".codex", "parax");
        mkdirSync(second, {recursive: true});
        writeFileSync(join(second, ".parax-owned.json"), "{invalid");
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain(second);
        expect(npmCalls()).toEqual([]);
    });

    test("different recorded sources stop before registry access", () => {
        stubRuntime();
        stubNpm();
        const second = join(env.HOME, ".codex", "parax");
        mkdirSync(second, {recursive: true});
        writeFileSync(join(second, "package.json"), JSON.stringify(PACKAGE));
        writeFileSync(join(second, ".parax-owned.json"), JSON.stringify({
            package: PACKAGE.name, version: PACKAGE.version, host: "codex",
            installation: {method: "npm", mode: "npx"},
        }));
        expect(runUpgrade().stderr).toContain("installations disagree");
        expect(npmCalls()).toEqual([]);
    });

    test("a registry failure cannot be accepted because it printed a version", () => {
        stubRuntime();
        stubNpm("9.0.0", 7);
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("npm version check failed");
        expect(result.stdout).not.toContain("PARAX_ALREADY_CURRENT");
        expect(npmCalls()).toEqual([["view", "parax-skills", "version"]]);
    });

    test("an invalid registry version never starts installation", () => {
        stubRuntime();
        stubNpm("latest");
        expect(runUpgrade().stderr).toContain("invalid ParaX version");
        expect(npmCalls()).toEqual([["view", "parax-skills", "version"]]);
    });
});
