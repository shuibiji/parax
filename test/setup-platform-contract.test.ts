/**
 * @fileoverview 验证 Setup 的 Windows 入口和跨平台进程边界
 */

import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库中的 UTF-8 文本文件
 * @param path 仓库相对路径
 * @returns 文件内容
 */
function source(path: string): string {
    return readFileSync(join(ROOT, path), "utf8");
}

describe("Setup platform contract", () => {
    test("ships source entry points for POSIX shells and PowerShell", () => {
        const pkg = JSON.parse(source("package.json")) as {files?: string[]};
        expect(pkg.files).toContain("setup.ts");
        expect(pkg.files).not.toContain("setup");
        expect(pkg.files).not.toContain("setup.ps1");
        expect(source("install.sh")).toContain("/setup.ts");
        expect(source("install.ps1")).toContain("setup.ts");
        expect(source("install.sh")).toContain("find_native_cmd agy");
        expect(source("install.ps1")).toContain("Get-Command agy");
    });

    if (process.platform === "win32") {
        test("the emitted Windows launcher forwards spaced arguments and returns the runtime exit code", () => {
            const home = mkdtempSync(join(tmpdir(), "parax user "));
            const bin = join(home, "Local AppData", "parax", "bin");
            const install = join(home, ".parax", "install");
            const runtime = join(install, "releases", "1.0.0", "bin");
            const launcher = join(bin, "parax.cmd");
            try {
                mkdirSync(runtime, {recursive: true});
                writeFileSync(join(runtime, "parax.ts"), 'console.log(JSON.stringify(process.argv.slice(2))); process.exit(37);');
                const env = {...process.env, USERPROFILE: home, TEST_BIN: bin, TEST_INSTALL: install, TEST_BUN: process.execPath};
                // 使用安装器实际写入口和版本指针的代码，不改用户注册表
                const ps = source("install.ps1");
                const activation = ps.slice(ps.indexOf("[IO.Directory]::CreateDirectory($BinDir)"), ps.indexOf("$userPath ="));
                const setup = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
                    '$ErrorActionPreference="Stop"; $Version="1.0.0"; $BinDir=$env:TEST_BIN; $InstallRoot=$env:TEST_INSTALL; $BunExe=$env:TEST_BUN; $Launcher=Join-Path $BinDir "parax.cmd"; ' + activation], {env, encoding: "utf8"});
                expect(setup.status, setup.stderr).toBe(0);
                expect(readFileSync(join(install, "current-version"))).toEqual(Buffer.from("1.0.0\n", "ascii"));
                const result = spawnSync("cmd.exe", ["/d", "/s", "/c", `""${launcher}" "two words" plain"`], {env, encoding: "utf8", windowsVerbatimArguments: true});
                expect(result.status, result.stderr).toBe(37);
                expect(JSON.parse(result.stdout.trim())).toEqual(["two words", "plain"]);
            } finally {
                rmSync(home, {recursive: true, force: true});
            }
        });
    }

    test("does not prompt or write a language during Setup", () => {
        const setup = source("setup.ts");
        expect(setup).not.toContain("promptForSetupLanguage");
        expect(setup).not.toContain("shouldOfferSetupLanguage");
    });

    test("checks ownership before installing each host and gates legacy Codex cleanup on its CLI", () => {
        const setup = source("setup.ts");
        const targets = setup.slice(setup.indexOf("async function installTargets("));
        expect(targets).toMatch(/assertRuntimeAvailable\(host\);\s+assertSkillsAvailable\(host\);\s+installFor\(host\);/);
        expect(setup).toMatch(/if \(cliOnPath\("codex"\)\) \{\s+const removed = removeCodexPlugin/);
    });

    test("uses Windows junctions and avoids Unix device paths in Codex", () => {
        expect(source("setup.ts")).toContain('process.platform === "win32" ? "junction"');
        const codex = source("bin/parax-codex.ts");
        const agent = source("bin/parax-agent.ts");
        expect(codex).toContain("agentMain(process.argv.slice(2), true)");
        expect(agent).toContain('readFileSync(0, "utf8")');
        expect(agent).not.toContain("/dev/stdin");
        expect(agent).not.toContain("/dev/null");
        expect(codex).not.toContain("/dev/stdin");
        expect(codex).not.toContain("/dev/null");
    });

    test("managed link comparisons use the native separator on all lifecycle paths", () => {
        for (const [file, roots] of [
            ["lib/platform/codex-hooks.ts", ["canonical"]],
            ["setup.ts", ["canonical"]],
            ["bin/parax-doctor.ts", ["legacyRoot", "legacyRoot"]],
            ["bin/parax-uninstall.ts", ["legacySkills"]],
        ] as const) {
            const code = source(file);
            for (const root of new Set(roots)) {
                const prefix = "startsWith(`${" + root + "}${sep}`)";
                expect(code.split(prefix).length - 1).toBe(roots.filter(name => name === root).length);
            }
        }
    });

    test("keeps the Windows Browser launch probe on Node", () => {
        const browser = source("lib/browser/browser-chromium.ts");
        expect(browser).toContain('process.platform === "win32" ? "node" : process.execPath');
    });
});
