/**
 * @fileoverview 验证升级只接受记录完整且包名正确的受管安装
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {releaseServer, UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const UPGRADE = join(ROOT, "bin", "parax-upgrade.ts");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {name: string; version: string};
let sandbox = UNINITIALIZED_DIR;
let runtimeRoot = UNINITIALIZED_DIR;
let server: ReturnType<typeof releaseServer>;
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
        installation: {method: "release", baseUrl: server.baseUrl}, ...marker,
    }));
}

/**
 * 读取发布站点收到的请求路径
 */
function requests(): string[] {
    const path = join(sandbox, "requests");
    return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n") : [];
}

/**
 * 在隔离主目录中执行生产升级器
 */
function runUpgrade() {
    const result = Bun.spawnSync([process.execPath, UPGRADE], {
        cwd: sandbox, env: {...process.env, ...env, },
        stdin: "ignore", stdout: "pipe", stderr: "pipe",
    });
    return {exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-upgrade-id-"));
    env = lifecycleEnvironment(sandbox);
    runtimeRoot = join(env.HOME, ".parax", "runtimes", "claude");
    server = releaseServer(sandbox);
    writeFileSync(join(sandbox, "VERSION"), PACKAGE.version);
    mkdirSync(runtimeRoot, {recursive: true});
});
afterEach(() => {
    server.stop();
    rmSync(sandbox, {recursive: true, force: true});
});

describe("upgrade installation identity", () => {
    test("missing owned installations stop before release requests", () => {
        rmSync(runtimeRoot, {recursive: true});
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("no parax-owned host installation found");
        expect(requests()).toEqual([]);
    });

    test.each([undefined, "", "Changed package description"])("package identity does not depend on description: %j", (description) => {
        stubRuntime({description});
        const result = runUpgrade();
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toBe(`PARAX_ALREADY_CURRENT ${PACKAGE.version} ${PACKAGE.version}\n`);
        expect(requests()).toEqual(["/latest/download/VERSION"]);
    });

    test.each(["parax", "another-package"])("rejects an installed package named %s", (name) => {
        stubRuntime({name});
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain(`invalid ParaX package identity ${join(runtimeRoot, "package.json")}`);
        expect(requests()).toEqual([]);
    });

    test.each(["9.0", "01.0.0", "latest"])("rejects an invalid installed version %s", (version) => {
        stubRuntime({version});
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain(`invalid ParaX package identity ${join(runtimeRoot, "package.json")}`);
        expect(requests()).toEqual([]);
    });

    test.each([
        [{installation: {method: "package"}}, "invalid or unreadable ownership marker"],
        [{installation: {method: "git", source: "relative/source"}}, "invalid or unreadable ownership marker"],
        [{package: "parax"}, "invalid ownership marker"],
        [{host: "codex"}, "invalid ownership marker"],
    ] as const)("rejects invalid ownership without guessing a source: %j", (marker, reason) => {
        stubRuntime({}, marker);
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain(`${reason} ${join(runtimeRoot, ".parax-owned.json")}`);
        expect(requests()).toEqual([]);
    });

    test("an invalid second host is not ignored", () => {
        stubRuntime();
        const second = join(env.HOME, ".parax", "runtimes", "codex");
        mkdirSync(second, {recursive: true});
        writeFileSync(join(second, ".parax-owned.json"), "{invalid");
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain(`invalid or unreadable ownership marker ${join(second, ".parax-owned.json")}`);
        expect(requests()).toEqual([]);
    });

    test("different recorded sources stop before release requests", () => {
        stubRuntime();
        const second = join(env.HOME, ".parax", "runtimes", "codex");
        mkdirSync(second, {recursive: true});
        writeFileSync(join(second, "package.json"), JSON.stringify(PACKAGE));
        writeFileSync(join(second, ".parax-owned.json"), JSON.stringify({
            package: PACKAGE.name, version: PACKAGE.version, host: "codex",
            installation: {method: "release", baseUrl: "https://other.test"},
        }));
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("installations disagree");
        expect(requests()).toEqual([]);
    });

    test("a missing release version returns the HTTP error", () => {
        stubRuntime();
        rmSync(join(sandbox, "VERSION"));
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("HTTP 404");
        expect(result.stdout).not.toContain("PARAX_ALREADY_CURRENT");
        expect(requests()).toEqual(["/latest/download/VERSION"]);
    });

    test("an invalid release version never starts installation", () => {
        stubRuntime();
        writeFileSync(join(sandbox, "VERSION"), "latest");
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("invalid release version");
        expect(requests()).toEqual(["/latest/download/VERSION"]);
    });
});
