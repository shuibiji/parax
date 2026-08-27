/**
 * @fileoverview 调用生产 Codex 适配器并解析真实结果
 */
import {spawnSync} from "node:child_process";
import {join} from "node:path";

/**
 * Codex 适配器返回的结果字段
 */
export interface CodexResult {
    status?: string;
    agent_text?: string;
    trace?: string;
    session_id?: string | null;
    tokens?: Record<string, number> | null;
    auth_failed?: boolean;
    reason?: string;
}

/**
 * 执行生产 Codex 适配器
 * @param runtimeRoot ParaX 运行时根目录
 * @param cwd 目标仓库目录
 * @param env 环境变量覆盖值
 * @param args 适配器参数
 * @param prompt 标准输入题面
 * @returns Codex 结果
 */
export function runCodexAdapter(
    runtimeRoot: string,
    cwd: string,
    env: Record<string, string>,
    args: string[],
    prompt: string,
): CodexResult {
    const result = spawnSync(
        "bun",
        [join(runtimeRoot, "bin", "parax-codex.ts"), ...args],
        {
            cwd,
            input: prompt,
            encoding: "utf8",
            timeout: 300_000,
            env: {
                ...process.env,
                PARAX_CODEX_EXPLICIT: "1",
                REPO_ROOT: cwd,
                ...env,
            },
        },
    );
    if (!result.stdout) {
        throw new Error(
            `Codex adapter produced no JSON; stderr=${(result.stderr ?? "").slice(0, 400)}`,
        );
    }
    return JSON.parse(result.stdout) as CodexResult;
}
