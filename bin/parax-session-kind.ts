/**
 * @fileoverview 会话类型探测:判断当前运行时有没有人能回答 AskUserQuestion。
 * 输出 spawned | headless | interactive,供 preamble 回显、AUQ 降级分支据此选路。
 * 用法: bun parax-session-kind.ts   stdout=会话类型
 */

/** 合法会话类型;preamble 回显与 AUQ 三分支共用这一套取值。 */
const SESSION_KINDS = ["spawned", "headless", "interactive"] as const;
type SessionKind = (typeof SESSION_KINDS)[number];

/**
 * 从环境变量判会话类型,优先级从高到低:
 * 1. `PARAX_SESSION_KIND` 显式覆盖——eval/E2E 或编排器直接声明;`spawned` 当前无自动
 *    产生源,仅能通过此途径显式进入(AUQ 降级的 spawned 分支是前瞻 hook,非死代码)。
 * 2. `CLAUDE_CODE_ENTRYPOINT=cli`——交互式 CLI,有人在场。
 * 3. `CI` / `GITHUB_ACTIONS`——自动化流水线,无人值守。
 * 4. 兜底 `interactive`——歧义一律当有人:漏判一条散文,好过该停时没停。
 * 不用 TTY 或非 cli 的 entrypoint 区分:交互与无头场景下它们会撞值,无法判别。
 * @param env 进程环境,注入便于测试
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

/** 收窄任意字符串到 SessionKind,供显式覆盖校验复用合法取值集。 */
function isSessionKind(value: string | undefined): value is SessionKind {
    return value !== undefined && SESSION_KINDS.includes(value as SessionKind);
}

function main(): void {
    process.stdout.write(detectSessionKind(process.env));
}

if (import.meta.main) {
    main();
}
