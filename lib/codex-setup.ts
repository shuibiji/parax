/**
 * @fileoverview 检查并安装 Claude 双声使用的 Codex CLI
 */

import {spawnSync} from "node:child_process";
import {homedir} from "node:os";
import {join} from "node:path";

import {runSetupCommand, type SetupCommandResult} from "./setup-command.ts";

// Codex 官方安装器地址
export const CODEX_INSTALL_URL = "https://chatgpt.com/codex/install.sh";
export const CODEX_INSTALL_PS1_URL = "https://chatgpt.com/codex/install.ps1";

// Codex 双声就绪状态
export type CodexSecondVoiceState =
    | "ready"
    | "missing"
    | "auth-required"
    | "version-bad"
    | "unknown";

/**
 * Codex 双声探测结果
 */
export interface CodexSecondVoiceStatus {
    state: CodexSecondVoiceState;
    reason: string;
    version: string;
}

/**
 * Codex 官方安装命令
 */
export interface CodexInstallCommand {
    command: string;
    args: string[];
}

/**
 * Codex 安装选项
 */
export interface CodexInstallOptions {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
}

/**
 * 生成当前平台使用的官方 Codex 安装命令
 * @param platform 目标操作系统
 * @returns 可执行文件和参数
 */
export function codexInstallCommand(
    platform: NodeJS.Platform = process.platform,
): CodexInstallCommand {
    if (platform === "win32") {
        return {
            command: "powershell",
            args: [
                "-NoProfile",
                "-ExecutionPolicy",
                "ByPass",
                "-Command",
                `irm ${CODEX_INSTALL_PS1_URL} | iex`,
            ],
        };
    }
    return {
        command: "sh",
        args: ["-c", `curl -fsSL ${CODEX_INSTALL_URL} | sh`],
    };
}

/**
 * 将官方安装器常用目录加入 Codex 探测环境
 * @param env 原始进程环境
 * @param platform 目标操作系统
 * @returns 保留原值并补齐用户目录的环境
 */
export function codexRuntimeEnvironment(
    env: NodeJS.ProcessEnv = process.env,
    platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
    const home = env.HOME || env.USERPROFILE || homedir();
    const separator = platform === "win32" ? ";" : ":";
    const additions = [join(home, ".local", "bin"), join(home, ".codex", "bin")];
    const current = (env.PATH ?? "").split(separator).filter(Boolean);
    const path = [...new Set([...additions, ...current])].join(separator);
    return {...env, PATH: path};
}

/**
 * 检查 Codex CLI 认证和版本是否满足双声调用
 * @param runtimeRoot ParaX 运行时根目录
 * @param env Codex 探测环境
 * @returns Codex 双声状态
 */
export function probeCodexSecondVoice(
    runtimeRoot: string,
    env: NodeJS.ProcessEnv = codexRuntimeEnvironment(),
): CodexSecondVoiceStatus {
    const result = spawnSync(
        process.execPath,
        [join(runtimeRoot, "bin", "parax-codex.ts"), "probe"],
        {
            cwd: process.cwd(),
            env,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 30_000,
        },
    );
    try {
        const parsed = JSON.parse(result.stdout ?? "") as {
            available?: unknown;
            exitCode?: unknown;
            reason?: unknown;
            version?: unknown;
        };
        const exitCode = typeof parsed.exitCode === "number" ? parsed.exitCode : result.status;
        let state: CodexSecondVoiceState = "unknown";
        if (exitCode === 0 && parsed.available === true) {
            state = "ready";
        } else if (exitCode === 1) {
            state = "missing";
        } else if (exitCode === 2) {
            state = "auth-required";
        } else if (exitCode === 3) {
            state = "version-bad";
        }
        return {
            state,
            reason: typeof parsed.reason === "string" ? parsed.reason : "",
            version: typeof parsed.version === "string" ? parsed.version : "",
        };
    } catch {
        return {
            state: "unknown",
            reason: result.stderr?.trim()
                || result.error?.message
                || "Codex readiness probe returned invalid output",
            version: "",
        };
    }
}

/**
 * 运行当前平台的 Codex 官方安装器
 * @param projectRoot 当前项目根目录
 * @param options 平台和进程环境
 * @returns 安装命令结果
 */
export function installCodexCli(
    projectRoot: string,
    options: CodexInstallOptions = {},
): Promise<SetupCommandResult> {
    const platform = options.platform ?? process.platform;
    const command = codexInstallCommand(platform);
    return runSetupCommand(
        command.command,
        command.args,
        {
            cwd: projectRoot,
            env: codexRuntimeEnvironment(options.env ?? process.env, platform),
            timeoutMs: 300_000,
        },
    );
}
