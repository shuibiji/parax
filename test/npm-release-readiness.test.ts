/**
 * @fileoverview 验证首次 npm 发布的版本、包内容和无副作用约束
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const RELEASE_VERSION = "1.0.0";
type Result = {exitCode: number; stdout: string; stderr: string};

let sandbox = "";
let env: LifecycleEnvironment;
let packResult: Result = {exitCode: -1, stdout: "", stderr: "pack did not run"};
let installResult: Result = {exitCode: -1, stdout: "", stderr: "install did not run"};
let cliResult: Result = {exitCode: -1, stdout: "", stderr: "CLI did not run"};
let publishDryRun: Result = {exitCode: -1, stdout: "", stderr: "publish dry-run did not run"};
let entries: string[] = [];

/**
 * 在发布隔离环境运行命令
 * @param command 命令及参数
 * @param cwd 工作目录
 * @returns 命令结果
 */
function run(command: string[], cwd: string): Result {
    const child = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-npm-release-"));
    env = lifecycleEnvironment(sandbox);
    const packDir = join(sandbox, "pack");
    const installRoot = join(sandbox, "install");
    const cwd = join(sandbox, "cwd");
    mkdirSync(packDir, {recursive: true});
    mkdirSync(cwd, {recursive: true});

    packResult = run(["npm", "pack", "--json", "--pack-destination", packDir], ROOT);
    if (packResult.exitCode !== 0) {
        return;
    }
    const filename = (JSON.parse(packResult.stdout) as Array<{filename: string}>)[0]!.filename;
    const tarball = join(packDir, filename);
    const listed = run(["tar", "-tf", tarball], cwd);
    if (listed.exitCode !== 0) {
        installResult = listed;
        return;
    }
    entries = listed.stdout.trim().split("\n").filter(Boolean).sort();
    installResult = run([
        "npm", "install", "--prefix", installRoot, "--no-audit", "--no-fund",
        "--ignore-scripts", tarball,
    ], cwd);
    if (installResult.exitCode === 0) {
        cliResult = run([join(installRoot, "node_modules", ".bin", "parax"), "--help"], cwd);
    }
    publishDryRun = run([
        "npm", "publish", "--dry-run", "--ignore-scripts", "--json",
    ], ROOT);
}, 120_000);

afterAll(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("npm 1.0.0 release readiness", () => {
    test("all release-version sources and the changelog agree", () => {
        const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
            version: string;
        };
        expect(pkg.version).toBe(RELEASE_VERSION);
        expect(readFileSync(join(ROOT, "VERSION"), "utf8")).toBe(`${RELEASE_VERSION}\n`);
        const lock = Bun.JSONC.parse(readFileSync(join(ROOT, "bun.lock"), "utf8")) as {
            workspaces?: {""?: {name?: unknown}};
        };
        expect(lock.workspaces?.[""]?.name).toBe("parax-skills");
        const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
        expect(changelog).toContain(`## [${RELEASE_VERSION}] - Unreleased`);
        expect(changelog).not.toMatch(new RegExp(`## \\[${RELEASE_VERSION.replaceAll(".", "\\.")}\\] - \\d{4}-\\d{2}-\\d{2}`));
        expect(changelog).not.toContain("First public npm release");
    });

    test("the manifest is public-ready without an automatic publish command", () => {
        const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
            private?: boolean;
            bin?: Record<string, string>;
            engines?: Record<string, string>;
            files?: string[];
            scripts?: Record<string, string>;
            publishConfig?: Record<string, string>;
        };
        expect(pkg.private).not.toBe(true);
        expect(pkg.bin).toEqual({parax: "bin/parax.ts"});
        expect(pkg.engines?.bun).toBe(">=1.0.0");
        expect(pkg.publishConfig?.access).toBe("public");
        expect(pkg.files).toEqual(expect.arrayContaining([
            "README.md",
            "CHANGELOG.md",
            "VERSION",
            "skills/",
            "assets/",
            "bin/",
            "setup",
            "setup.ps1",
            "setup.ts",
        ]));
        expect(Object.keys(pkg.scripts ?? {})).not.toContain("postinstall");
        expect(Object.values(pkg.scripts ?? {}).join("\n")).not.toMatch(/npm\s+publish/);
        expect(pkg.scripts?.test).toContain("bun test test/*.test.ts");
        expect(pkg.scripts?.test).not.toMatch(/bun test test\/\s/);
    });

    test("a real tarball contains every release-critical runtime file and no repository state", () => {
        expect(packResult.exitCode, `${packResult.stdout}\n${packResult.stderr}`).toBe(0);
        for (const path of [
            "package/package.json",
            "package/README.md",
            "package/CHANGELOG.md",
            "package/PARAX.md",
            "package/PARAX.zh-CN.md",
            "package/VERSION",
            "package/setup",
            "package/setup.ps1",
            "package/setup.ts",
            "package/bin/parax.ts",
            "package/bin/parax-upgrade.ts",
            "package/skills/upgrade/SKILL.md",
            "package/assets/pretext/pretext.js",
            "package/hooks/hooks.json",
            "package/hosts/index.ts",
        ]) {
            expect(entries, path).toContain(path);
        }
        expect(entries.some((path) => path.includes("/.git/"))).toBe(false);
        expect(entries.some((path) => path.startsWith("package/.notes/"))).toBe(false);
        expect(entries.some((path) => path.startsWith("package/test/"))).toBe(false);
        expect(entries.some((path) => /(?:^|\/)\.npmrc$/.test(path))).toBe(false);
    });

    test("the packed package installs and its public CLI runs from the isolated prefix", () => {
        expect(installResult.exitCode, `${installResult.stdout}\n${installResult.stderr}`).toBe(0);
        expect(cliResult.exitCode, `${cliResult.stdout}\n${cliResult.stderr}`).toBe(0);
        expect(cliResult.stdout).toContain("Usage: parax");
    });

    test("npm accepts the exact package payload in publish dry-run mode", () => {
        expect(publishDryRun.exitCode, `${publishDryRun.stdout}\n${publishDryRun.stderr}`).toBe(0);
        const report = JSON.parse(publishDryRun.stdout) as {name?: string; version?: string};
        expect(report.name).toBe("parax-skills");
        expect(report.version).toBe(RELEASE_VERSION);
    });

    test("the readiness fixture never uses a real npm user configuration", () => {
        expect(env.npm_config_userconfig.startsWith(sandbox)).toBe(true);
        expect(existsSync(env.npm_config_userconfig)).toBe(false);
    });
});
