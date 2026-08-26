#!/usr/bin/env bun
/**
 * @fileoverview 判断当前会话是否能够回答交互问题
 */

// 会话类型的合法取值
const SESSION_KINDS = ["spawned", "headless", "interactive"] as const;
// 会话类型
type SessionKind = (typeof SESSION_KINDS)[number];

/**
 * 根据进程环境判断会话类型
 * @param env 进程环境变量
 * @returns 当前会话类型
 */
export function detectSessionKind(env: Record<string, string | undefined>): SessionKind {
    const explicit = env["PARAX_SESSION_KIND"];
    if (isSessionKind(explicit)) {
        return explicit;
    }
    if (env["CLAUDE_CODE_ENTRYPOINT"] === "cli") {
        return "interactive";
    }
    if (env["CI"] || env["GITHUB_ACTIONS"]) {
        return "headless";
    }
    return "interactive";
}

/**
 * 判断字符串是否为合法会话类型
 * @param value 待检查的字符串
 * @returns 字符串是否为合法会话类型
 */
function isSessionKind(value: string | undefined): value is SessionKind {
    return value !== undefined && SESSION_KINDS.includes(value as SessionKind);
}

/**
 * 输出当前会话类型
 */
function main(): void {
    process.stdout.write(detectSessionKind(process.env));
}

if (import.meta.main) {
    main();
}
