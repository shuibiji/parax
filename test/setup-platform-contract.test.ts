// 层级 gate，成本 free，方法为平台分支静态合同和可移植入口核对
/**
 * @fileoverview 验证 Setup 的 Windows 入口和跨平台进程边界
 */

import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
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
        expect(pkg.files).toEqual(expect.arrayContaining(["setup", "setup.ps1", "setup.ts"]));
        expect(source("setup")).toContain("exec bun \"$ROOT/setup.ts\" \"$@\"");
        expect(source("setup.ps1")).toContain("& bun (Join-Path $Root \"setup.ts\") @args");
    });

    test("does not prompt or write a language during Setup", () => {
        const setup = source("setup.ts");
        expect(setup).not.toContain("promptForSetupLanguage");
        expect(setup).not.toContain("shouldOfferSetupLanguage");
        expect(setup).not.toContain('setConfigValue("tui_language"');
    });

    test("uses Windows junctions and avoids Unix device paths in Codex", () => {
        expect(source("setup.ts")).toContain('process.platform === "win32" ? "junction"');
        const codex = source("bin/parax-codex.ts");
        expect(codex).toContain('readFileSync(0, "utf8")');
        expect(codex).not.toContain("/dev/stdin");
        expect(codex).not.toContain("/dev/null");
    });

    test("keeps the Windows Browser launch probe on Node", () => {
        const browser = source("lib/browser-setup.ts");
        expect(browser).toContain('process.platform === "win32" ? "node" : process.execPath');
    });
});
