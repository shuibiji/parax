/** Return the model reported by the latest top-level non-error assistant response. */
export function reportedTopLevelModel(events: readonly unknown[]): string {
    let reported = "unknown";
    for (const value of events) {
        if (!value || typeof value !== "object") { continue; }
        const event = value as Record<string, unknown>;
        if (event["type"] !== "assistant") { continue; }
        if (event["is_api_error_message"] === true) { continue; }
        const parent = event["parent_tool_use_id"];
        if (typeof parent === "string" && parent !== "") { continue; }
        const message = event["message"];
        if (!message || typeof message !== "object") { continue; }
        const model = (message as Record<string, unknown>)["model"];
        if (typeof model === "string" && model.trim() !== "") { reported = model; }
    }
    return reported;
}

/** 返回所有非错误助手响应报告的模型，包括子代理。 */
export function reportedAssistantModels(events: readonly unknown[]): string[] {
    const reported = new Set<string>();
    for (const value of events) {
        if (!value || typeof value !== "object") { continue; }
        const event = value as Record<string, unknown>;
        if (event["type"] !== "assistant" || event["is_api_error_message"] === true) { continue; }
        const message = event["message"];
        if (!message || typeof message !== "object") { continue; }
        const model = (message as Record<string, unknown>)["model"];
        if (typeof model === "string" && model.trim() !== "") { reported.add(model); }
    }
    return [...reported];
}

/** 描述响应模型切换；标签和缺失的响应模型都不能触发它。 */
export function modelRouteMismatch(parentModel: string, responseModels: readonly string[]): string | null {
    if (parentModel === "unknown") { return null; }
    const mismatched = responseModels.filter((reported) => reported !== parentModel);
    return mismatched.length === 0
        ? null
        : `model_mismatch(parent=${parentModel}, responses=${responseModels.join(",")})`;
}
