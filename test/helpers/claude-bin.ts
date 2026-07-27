/**
 * @fileoverview 解析本机 `claude` 二进制的绝对路径。
 *
 * 移植自参考实现 browse/src/claude-bin.ts(73 行),只保留 parax 用得到的部分:
 * 那边还带一套 argsPrefix(给 wsl 之类的包装命令前置参数),parax 的运行器不需要,
 * 不搬。
 *
 * ## 为什么必须钉死路径
 *
 * Agent SDK 的 `pathToClaudeCodeExecutable` 不传就用它**自带的那份** claude。
 * 那样测的就不是本机装的这份,评测结论跟真实使用对不上。
 * (参考实现的设计规则原文:"Binary pinning via pathToClaudeCodeExecutable.
 *  Resolve with `which claude` at setup time; the SDK would otherwise use its
 *  bundled binary." — test/helpers/agent-sdk-runner.ts:15-17)
 *
 * 解析不出来返回 null,由调用方决定降级还是跳过——不抛异常。
 */

/**
 * 覆盖优先级:PARAX_CLAUDE_BIN → CLAUDE_BIN → PATH 上的 `claude`。
 * 覆盖值可以是绝对路径,也可以是 PATH 上能解析的命令名。
 */
export function resolveClaudeBinary(env: NodeJS.ProcessEnv = process.env): string | null {
    const override = (env["PARAX_CLAUDE_BIN"] ?? env["CLAUDE_BIN"] ?? "").trim();
    const candidate = stripWrappingQuotes(override) || "claude";
    // Bun.which 负责跨平台的那些事:PATH 拆分、可执行位、Windows 的 PATHEXT
    return Bun.which(candidate) ?? null;
}

/** 覆盖值从 shell 或配置里带进来时可能裹着引号。 */
function stripWrappingQuotes(value: string): string {
    return value.replace(/^"(.*)"$/, "$1");
}
