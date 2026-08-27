/**
 * @fileoverview 读取响应事件中的真实模型并检查路由一致性
 */

/**
 * 返回最新顶层非错误助手响应报告的模型
 * @param events 响应事件
 * @returns 模型名称
 */
export function reportedTopLevelModel(events: readonly unknown[]): string {
    let reported = "unknown";
    for (const value of events) {
        if (!value || typeof value !== "object") {
            continue;
        }
        const event = value as Record<string, unknown>;
        if (event["type"] !== "assistant") {
            continue;
        }
        if (event["is_api_error_message"] === true) {
            continue;
        }
        const parent = event["parent_tool_use_id"];
        if (typeof parent === "string" && parent !== "") {
            continue;
        }
        const message = event["message"];
        if (!message || typeof message !== "object") {
            continue;
        }
        const model = (message as Record<string, unknown>)["model"];
        if (typeof model === "string" && model.trim() !== "") {
            reported = model;
        }
    }
    return reported;
}

/**
 * 返回所有非错误助手响应报告的模型
 * @param events 响应事件
 * @returns 去重后的模型名称
 */
export function reportedAssistantModels(events: readonly unknown[]): string[] {
    const reported = new Set<string>();
    for (const value of events) {
        if (!value || typeof value !== "object") {
            continue;
        }
        const event = value as Record<string, unknown>;
        if (event["type"] !== "assistant" || event["is_api_error_message"] === true) {
            continue;
        }
        const message = event["message"];
        if (!message || typeof message !== "object") {
            continue;
        }
        const model = (message as Record<string, unknown>)["model"];
        if (typeof model === "string" && model.trim() !== "") {
            reported.add(model);
        }
    }
    return [...reported];
}

/**
 * 描述父响应与助手响应之间的模型路由差异
 * @param parentModel 父响应模型
 * @param responseModels 助手响应模型
 * @returns 路由差异或空值
 */
export function modelRouteMismatch(
    parentModel: string,
    responseModels: readonly string[],
): string | null {
    if (parentModel === "unknown") {
        return null;
    }
    const mismatched = responseModels.filter((reported) => reported !== parentModel);
    return mismatched.length === 0
        ? null
        : `model_mismatch(parent=${parentModel}, responses=${responseModels.join(",")})`;
}
