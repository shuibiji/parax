/**
 * @fileoverview 在本次调用中禁写和禁执行并解析 AGY 回执
 */
import {type AgentDriver, type AgentRequest, jsonAgentResult, probeCli, runtimeBinEnv, spawnWithTimeout} from "./driver.ts";

/**
 * 使用原生登录状态探测 AGY
 */
function probe() {
    return probeCli("agy", runtimeBinEnv(), ["login", "--status"]);
}

/**
 * 通过具名提示参数发起或续接 AGY 会话
 * @param request 调用参数
 * @param sessionId 要求续接的会话
 */
function run(request: AgentRequest, sessionId?: string) {
    // 禁用斜杠命令时计划模式失效，读写权限由本次拒绝规则限定
    const settings = {permissions: {deny: ["write_file(*)", "command(*)"]}};
    const argv = ["agy", "--output-format", "json", "--mode", "plan", "--sandbox", "--disable-slash-commands",
        "--settings", JSON.stringify(settings), ...(sessionId ? ["--resume", sessionId] : []),
        ...(request.effort ? ["--effort", request.effort] : []), ...(request.model ? ["--model", request.model] : []),
        `-p=${request.prompt}`];
    return jsonAgentResult("agy", spawnWithTimeout(argv, {...request, prompt: ""}), sessionId);
}

export const agyDriver: AgentDriver = {probe, run, resume: (sessionId, request) => run(request, sessionId)};
