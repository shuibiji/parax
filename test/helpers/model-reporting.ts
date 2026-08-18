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
