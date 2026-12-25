/**
 * @fileoverview 用 Claude 的只读工具集执行和续接外审
 */
import {type AgentDriver, type AgentRequest, jsonAgentResult, probeCli, runtimeBinEnv, spawnWithTimeout} from "./driver.ts";

// Claude 外审只开放读取和搜索工具
export const CLAUDE_READONLY_ARGS = [
    "--permission-mode", "dontAsk", "--tools", "Read,Glob,Grep", "--allowedTools", "Read,Glob,Grep",
    "--strict-mcp-config", "--disable-slash-commands",
] as const;

/**
 * 清除 Claude 子进程环境中的父会话标记
 * @param env 子进程环境
 * @returns 清理后的原环境对象
 */
export function stripClaudeParentEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    delete env.CLAUDECODE;
    delete env.CLAUDE_CODE_ENTRYPOINT;
    return env;
}

/**
 * 通过密钥或本机登录状态探测 Claude
 */
function probe() {
    const env = stripClaudeParentEnv(runtimeBinEnv());
    const key = env.ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_AUTH_TOKEN?.trim() || env.CLAUDE_CODE_OAUTH_TOKEN?.trim();
    return probeCli("claude", env, key ? undefined : ["auth", "status", "--json"]);
}

/**
 * 将提问交给仅有读取权限的 Claude 子进程
 * @param request 调用参数
 * @param sessionId 要求续接的会话
 */
function run(request: AgentRequest, sessionId?: string) {
    const argv = ["claude", "-p", "--output-format", "json", ...CLAUDE_READONLY_ARGS,
        ...(sessionId ? ["--resume", sessionId] : []), ...(request.effort ? ["--effort", request.effort] : []),
        ...(request.model ? ["--model", request.model] : [])];
    return jsonAgentResult("claude", spawnWithTimeout(argv, request, stripClaudeParentEnv(runtimeBinEnv())), sessionId);
}

export const claudeDriver: AgentDriver = {probe, run, resume: (sessionId, request) => run(request, sessionId)};
