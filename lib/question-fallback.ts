/**
 * @fileoverview 判断提问失败和答案缺失并按会话类型给出回退指令
 */

// 会话类型的环境变量名
export const SESSION_KIND_ENV = "PARAX_SESSION_KIND";

/**
 * 读取会话类型，默认按交互会话处理
 * @param env 进程环境变量
 */
export function readSessionKind(env: Readonly<NodeJS.ProcessEnv> = process.env): "spawned" | "interactive" {
    return env[SESSION_KIND_ENV] === "spawned" ? "spawned" : "interactive";
}

/**
 * 判断工具响应是否缺少可用答案
 * @param response 工具响应
 * @returns 响应是否表示错误或缺失结果
 */
export function isErrorResponse(response: unknown): boolean {
    if (response === null || response === undefined) {
        return true;
    }
    if (typeof response === "string") {
        const normalized = response.trim();
        if (normalized === "") {
            return true;
        }
        return /tool result missing/i.test(normalized);
    }
    if (typeof response === "object") {
        const record = response as Record<string, unknown>;
        if (record.is_error === true || record.isError === true) {
            return true;
        }
        if (typeof record.error === "string" && record.error.trim() !== "") {
            return true;
        }
        const content = record.content;
        if (typeof content === "string") {
            return /tool result missing/i.test(content);
        }
        if (Array.isArray(content)) {
            const text = content.map((entry) => (
                typeof entry === "string" ? entry : (entry as Record<string, unknown>)?.text ?? ""
            )).join(" ");
            return /tool result missing/i.test(text);
        }
    }
    return false;
}

/**
 * 生成当前会话的提问回退指令
 * @param kind 会话类型
 * @returns 降级指令
 */
export function directiveFor(kind: "spawned" | "interactive"): string {
    const lead = "If the question may have reached the user, wait for the original answer. If it was never shown, follow the skill's own instructions to stop or ask in text. Otherwise retry the same call at most once. Use any answer it returns. If delivery is uncertain, wait. If it definitely failed again before showing the question, follow the session rule below. ";
    switch (kind) {
        case "spawned":
            return lead + "SESSION_KIND=spawned. Do not ask in chat. Take a recommended option only within the authority the user gave you. Leave decisions that need the user's own approval pending.";
        case "interactive":
        default:
            return lead + "SESSION_KIND=interactive. Ask the same question in chat and wait. Use the skill's question format if it has one.";
    }
}

/**
 * 检查 Codex 各问题是否都收到了非空回答
 * @param response 提问工具回执
 */
export function isEmptyCodexAnswerResponse(response: unknown): boolean {
    const answers = (response as {answers?: Record<string, {answers?: string[]}>})?.answers;
    const entries = Object.values(answers ?? {});
    return entries.length === 0 || entries.some((item) => !item?.answers?.some((text) => text.trim()));
}

/**
 * 判断原生编号答案是否完整，保留用户正文中的错误提示文字
 * @param text 工具结果或会话记录中的答复
 */
export function hasAgyAnswers(text: string): boolean {
    return /^A1:[ \t]*\S/m.test(text) && !/^A\d+:[ \t]*(?:User Skipped)?[ \t]*$/im.test(text);
}
