/**
 * @fileoverview 检查安装配置并初始化 Codegraph
 */

import {spawnSync} from "node:child_process";
import {join} from "node:path";

import {runSetupCommand, setupCommandError, type SetupCommandResult} from "./setup-command.ts";

// Codegraph 官方 npm 包
export const CODEGRAPH_PACKAGE = "@colbymchenry/codegraph";

// Codegraph 项目索引状态
export type CodegraphIndexState = "ready" | "missing" | "stale" | "unknown";

/**
 * Codegraph CLI 安装状态
 */
export interface CodegraphCliSetupStatus {
    cliAvailable: boolean;
    version: string;
    cliError: string;
}

/**
 * Codegraph 安装状态
 */
export interface CodegraphSetupStatus extends CodegraphCliSetupStatus {
    indexState: CodegraphIndexState;
    indexReason: string;
}

/**
 * 读取 Codegraph CLI 版本
 * @returns CLI 可用性版本和错误
 */
export function probeCodegraphCliSetup(): CodegraphCliSetupStatus {
    const result = spawnSync("codegraph", ["version"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 20_000,
    });
    if (result.status === 0) {
        return {
            cliAvailable: true,
            version: result.stdout.trim().split(/\r?\n/, 1)[0] ?? "unknown",
            cliError: "",
        };
    }
    return {
        cliAvailable: false,
        version: "",
        cliError: result.stderr?.trim()
            || result.error?.message
            || `codegraph version exited ${result.status ?? "unknown"}`,
    };
}

/**
 * 读取 ParaX 的 Codegraph 项目索引探测结果
 * @param runtimeRoot ParaX 运行时根目录
 * @param projectRoot 当前项目根目录
 * @returns 索引状态和说明
 */
function probeCodegraphIndex(
    runtimeRoot: string,
    projectRoot: string,
): Pick<CodegraphSetupStatus, "indexState" | "indexReason"> {
    const result = spawnSync(
        process.execPath,
        [join(runtimeRoot, "bin", "parax-codegraph.ts"), projectRoot],
        {
            cwd: projectRoot,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 20_000,
        },
    );
    try {
        const parsed = JSON.parse(result.stdout) as {
            available?: unknown;
            stale?: unknown;
            reason?: unknown;
        };
        let indexState: CodegraphIndexState = "unknown";
        if (parsed.available !== true) {
            indexState = "missing";
        } else if (parsed.stale === true) {
            indexState = "stale";
        } else if (parsed.stale === false) {
            indexState = "ready";
        }
        return {
            indexState,
            indexReason: typeof parsed.reason === "string" ? parsed.reason : "",
        };
    } catch {
        return {
            indexState: "unknown",
            indexReason: result.stderr.trim() || "Codegraph index probe returned invalid output",
        };
    }
}

/**
 * 检查 Codegraph CLI 和当前项目索引
 * @param runtimeRoot ParaX 运行时根目录
 * @param projectRoot 当前项目根目录
 * @returns Codegraph 安装状态
 */
export function probeCodegraphSetup(
    runtimeRoot: string,
    projectRoot: string,
): CodegraphSetupStatus {
    return {
        ...probeCodegraphCliSetup(),
        ...probeCodegraphIndex(runtimeRoot, projectRoot),
    };
}

/**
 * 在不执行外部 CLI 的情况下检查 Codegraph 和当前项目索引
 * @param runtimeRoot ParaX 运行时根目录
 * @param projectRoot 当前项目根目录
 * @returns 不产生 Codegraph 遥测写入的安装状态
 */
export function probeCodegraphSetupReadOnly(
    runtimeRoot: string,
    projectRoot: string,
): CodegraphSetupStatus {
    const path = Bun.which("codegraph");
    return {
        cliAvailable: path !== null,
        version: path ? "detected" : "",
        cliError: path ? "" : "codegraph CLI not found on PATH",
        ...probeCodegraphIndex(runtimeRoot, projectRoot),
    };
}

/**
 * 安装 Codegraph 官方 npm 包
 * @param projectRoot 当前项目根目录
 * @returns 安装命令结果
 */
export function installCodegraphCli(projectRoot: string): Promise<SetupCommandResult> {
    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    return runSetupCommand(
        npm,
        ["install", "-g", CODEGRAPH_PACKAGE],
        {cwd: projectRoot, timeoutMs: 300_000},
    );
}

/**
 * 为一个宿主配置 Codegraph MCP
 * @param host 宿主名称
 * @param projectRoot 当前项目根目录
 * @param env 命令环境
 * @returns 配置命令结果
 */
export function configureCodegraphHost(
    host: string,
    projectRoot: string,
    env: NodeJS.ProcessEnv = process.env,
): Promise<SetupCommandResult> {
    return runSetupCommand(
        "codegraph",
        ["install", `--target=${host}`, "--location=global", "--yes"],
        {cwd: projectRoot, env, timeoutMs: 120_000},
    );
}

/**
 * 断言 Codegraph 命令成功
 * @param result 命令执行结果
 * @param label 失败操作名称
 */
export function assertCodegraphCommand(result: SetupCommandResult, label: string): void {
    if (!result.ok) {
        throw new Error(`${label} failed\n${setupCommandError(result)}`);
    }
}
