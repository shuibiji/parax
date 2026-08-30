// * @fileoverview 解析测试使用的 Claude 可执行文件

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

// 覆盖值从 shell 或配置里带进来时可能裹着引号。
function stripWrappingQuotes(value: string): string {
    return value.replace(/^"(.*)"$/, "$1");
}
