/**
 * @fileoverview 解析本机 Claude Code 二进制的绝对路径
 */

/**
 * 按覆盖变量和 PATH 解析 Claude Code 二进制
 *
 * 固定本机二进制可避免 Agent SDK 改用内置版本，解析失败时由调用方决定降级方式
 * @param env 进程环境变量
 * @returns 可执行文件绝对路径或空值
 */
export function resolveClaudeBinary(env: NodeJS.ProcessEnv = process.env): string | null {
    const override = (env["PARAX_CLAUDE_BIN"] ?? env["CLAUDE_BIN"] ?? "").trim();
    const candidate = stripWrappingQuotes(override) || "claude";
    // Bun.which 统一处理 PATH、可执行位和 Windows PATHEXT
    return Bun.which(candidate) ?? null;
}

/**
 * 移除覆盖值外层的双引号
 * @param value 原始覆盖值
 * @returns 去除外层引号的值
 */
function stripWrappingQuotes(value: string): string {
    return value.replace(/^"(.*)"$/, "$1");
}
