/**
 * @fileoverview 验证已发布包使用隔离 npm 配置完成身份核对和安装探测
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const VERIFY = join(ROOT, "scripts", "verify-published-package.ts");
const {name, version} = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    name: string;
    version: string;
};
const spec = `${name}@${version}`;

/**
 * 用假 npm 运行核验脚本并记录实际调用
 * @param scenario 本次模拟的发布包状态或命令结果
 */
function runVerifier(scenario: string) {
    const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "parax-published-verify-")));
    try {
        const env = lifecycleEnvironment(sandbox);
        const fakeBin = join(sandbox, "fake-bin");
        const npm = join(fakeBin, "npm");
        const calls = join(sandbox, "npm-calls.jsonl");
        mkdirSync(fakeBin);
        writeFileSync(npm, `#!${process.execPath}
import assert from "node:assert/strict";
import {appendFileSync, chmodSync, mkdirSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {assertLifecyclePath} from ${JSON.stringify(join(ROOT, "test/helpers/lifecycle-isolation.ts"))};
const args = process.argv.slice(2);
const scenario = ${JSON.stringify(scenario)};
const root = process.cwd();
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({args, root}) + "\\n");
assert.equal(dirname(root), ${JSON.stringify(env.TMPDIR)});
for (const key of [
    "HOME", "npm_config_cache", "npm_config_prefix", "npm_config_userconfig", "npm_config_globalconfig",
    "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "BUN_INSTALL_CACHE_DIR", "TMPDIR",
]) {
    assertLifecyclePath(root, process.env[key], key);
}
assert.equal(process.env.NPM_TOKEN, undefined);
assert.equal(process.env.NODE_AUTH_TOKEN, undefined);
const pkg = {name: ${JSON.stringify(name)}, version: ${JSON.stringify(version)}};
if (args[0] === "view") {
    if (scenario === "silent view") {
        process.exit(17);
    }
    if (scenario === "view stderr" || scenario === "view stdout") {
        console.log("registry JSON error");
        if (scenario === "view stderr") {
            console.error("registry error");
        }
        process.exit(17);
    }
    if (scenario === "registry name") {
        pkg.name = "other-package";
    }
    if (scenario === "registry version") {
        pkg.version = "2.0.0";
    }
    console.log(JSON.stringify({...pkg, description: "Registry description"}));
    process.exit(0);
}
if (args[0] === "install") {
    const prefix = args[args.indexOf("--prefix") + 1];
    assert.equal(prefix, join(root, "install"));
    assert.deepEqual(args.slice(1).sort(), ["--prefix", prefix, "--no-audit", "--no-fund", "--ignore-scripts", ${JSON.stringify(spec)}].sort());
    if (scenario === "install failure") {
        console.error("install error");
        process.exit(23);
    }
    const pkgDir = join(prefix, "node_modules", pkg.name);
    mkdirSync(pkgDir, {recursive: true});
    if (scenario === "installed name") {
        pkg.name = "other-package";
    }
    if (scenario === "installed version") {
        pkg.version = "2.0.0";
    }
    if (scenario === "malformed version") {
        pkg.version = "1.0";
    }
    writeFileSync(join(pkgDir, "package.json"), JSON.stringify(pkg));
    if (scenario !== "missing CLI") {
        const bin = join(prefix, "node_modules", ".bin");
        mkdirSync(bin, {recursive: true});
        const cli = join(bin, "parax");
        const help = scenario === "wrong help" ? "Other help" : "Usage: parax";
        const exitCode = scenario === "CLI failure" ? 2 : 0;
        writeFileSync(cli, '#!/bin/sh\\n[ "$#" = 1 ] && [ "$1" = "--help" ] || exit 92\\necho "' + help + '"\\nexit ' + exitCode + '\\n');
        chmodSync(cli, 0o755);
    }
    process.exit(0);
}
process.exit(91);
`);
        chmodSync(npm, 0o755);
        const result = Bun.spawnSync([process.execPath, VERIFY], {
            cwd: sandbox,
            env: {
                ...env,
                PATH: `${fakeBin}:${dirname(process.execPath)}`,
                NPM_TOKEN: "fixture-token",
                NODE_AUTH_TOKEN: "fixture-token",
            },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        const entries = readFileSync(calls, "utf8").trim().split("\n")
            .map((line) => JSON.parse(line) as {args: string[]; root: string});
        expect(existsSync(entries[0]!.root)).toBe(false);
        const recorded = entries.map(({args}) => args);
        return {code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString(), recorded};
    } finally {
        rmSync(sandbox, {recursive: true, force: true});
    }
}

describe("published package verifier", () => {
    test("installs the exact version and runs its CLI even when descriptions differ", () => {
        const result = runVerifier("success");
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout).toBe(`PUBLISHED_PACKAGE_OK ${name} ${version}\n`);
        expect(result.recorded[0]).toEqual(["view", spec, "name", "version", "--json"]);
        expect(result.recorded.map(([command]) => command)).toEqual(["view", "install"]);
    });

    test.each([
        ["view stderr", "registry identity check failed with exit 17: registry error"],
        ["view stdout", "registry identity check failed with exit 17: registry JSON error"],
        ["silent view", "registry identity check failed with exit 17"],
        ["registry name", `registry identity mismatch for ${spec}`],
        ["registry version", `registry identity mismatch for ${spec}`],
    ])("stops before install on %s", (scenario, message) => {
        const result = runVerifier(scenario);
        expect(result.code).toBe(1);
        expect(result.stderr).toBe(`published package verification failed: ${message}\n`);
        expect(result.recorded).toEqual([["view", spec, "name", "version", "--json"]]);
    });

    test("rejects a malformed installed version", () => {
        const result = runVerifier("malformed version");
        expect(result.code).toBe(1);
        expect(result.recorded.map(([command]) => command)).toEqual(["view", "install"]);
        const install = result.recorded[1]!;
        const manifest = join(install[install.indexOf("--prefix") + 1]!, "node_modules", name, "package.json");
        expect(result.stderr).toBe(`published package verification failed: invalid package identity ${manifest}\n`);
    });

    test.each([
        ["install failure", "registry install failed with exit 23: install error"],
        ["installed name", `installed package identity mismatch for ${spec}`],
        ["installed version", `installed package identity mismatch for ${spec}`],
        ["missing CLI", `installed CLI is missing for ${spec}`],
        ["wrong help", `installed CLI returned unexpected help for ${spec}`],
        ["CLI failure", "installed CLI smoke test failed with exit 2: Usage: parax"],
    ])("rejects %s after the install attempt", (scenario, message) => {
        const result = runVerifier(scenario);
        expect(result.code).toBe(1);
        expect(result.stderr).toBe(`published package verification failed: ${message}\n`);
        expect(result.recorded.map(([command]) => command)).toEqual(["view", "install"]);
    });
});
