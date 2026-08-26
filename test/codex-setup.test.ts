// 层级 gate，成本 free，方法为平台命令纯函数和伪造下载脚本真实执行
/**
 * @fileoverview 验证 Codex 官方安装器的平台分派和安全执行边界
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";

import {
    codexInstallCommand,
    codexRuntimeEnvironment,
    installCodexCli,
} from "../lib/codex-setup.ts";

const roots: string[] = [];

/**
 * 创建由测试负责清理的临时目录
 * @returns 临时目录路径
 */
function temporaryRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-codex-setup-"));
    roots.push(root);
    return root;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Codex official installer", () => {
    test("uses the official macOS and Linux curl installer", () => {
        expect(codexInstallCommand("linux")).toEqual({
            command: "sh",
            args: ["-c", "curl -fsSL https://chatgpt.com/codex/install.sh | sh"],
        });
        expect(codexInstallCommand("darwin")).toEqual(codexInstallCommand("linux"));
    });

    test("uses the official Windows PowerShell installer", () => {
        expect(codexInstallCommand("win32")).toEqual({
            command: "powershell",
            args: [
                "-NoProfile",
                "-ExecutionPolicy",
                "ByPass",
                "-Command",
                "irm https://chatgpt.com/codex/install.ps1 | iex",
            ],
        });
    });

    test("executes downloaded Unix installer content without using npm", async () => {
        const root = temporaryRoot();
        const bin = join(root, "bin");
        const marker = join(root, "installed.txt");
        mkdirSync(bin, {recursive: true});
        const curl = join(bin, "curl");
        writeFileSync(curl, `#!/bin/sh\nprintf '%s\\n' 'printf installed > "${marker}"'\n`);
        chmodSync(curl, 0o755);

        const result = await installCodexCli(root, {
            platform: "linux",
            env: {...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`},
        });

        expect(result.ok, result.stderr || result.error).toBe(true);
        expect(await Bun.file(marker).text()).toBe("installed");
    });

    test("adds common user bin directories without discarding PATH", () => {
        const env = codexRuntimeEnvironment({HOME: "/home/test", PATH: "/usr/bin"}, "linux");
        expect(env.PATH?.split(delimiter)).toEqual([
            "/home/test/.local/bin",
            "/home/test/.codex/bin",
            "/usr/bin",
        ]);
    });
});
