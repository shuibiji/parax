import Anthropic from "@anthropic-ai/sdk";

export interface CurrentJudgeRoute {
    model: string;
    baseURL: string;
}

export interface CurrentJudgeRequest extends CurrentJudgeRoute {
    prompt: string;
    maxTokens: number;
    signal: AbortSignal;
}

export interface CurrentJudgeResponse {
    content: ReadonlyArray<{type: string; text?: string}>;
    model: string;
}

export type CurrentJudgeTransport = (
    request: CurrentJudgeRequest,
) => Promise<CurrentJudgeResponse>;

export interface CurrentRouteJudgeOptions {
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
    retryDelayMs?: number;
    maxTokens?: number;
    transport?: CurrentJudgeTransport;
}

const LOOPBACK_BASE_URL = /^http:\/\/127\.0\.0\.1(?::\d{1,5})?\/?$/;

export function resolveCurrentJudgeRoute(
    env: Record<string, string | undefined> = process.env,
): CurrentJudgeRoute {
    const model = env["PARAX_EVALS_MODEL"] ?? env["ANTHROPIC_MODEL"];
    const baseURL = env["ANTHROPIC_BASE_URL"];
    if (!model || !baseURL) {
        throw new Error("current model route is unavailable");
    }
    if (!LOOPBACK_BASE_URL.test(baseURL)) {
        throw new Error(`current judge requires a loopback base URL, got ${baseURL}`);
    }
    return {model, baseURL};
}

export function parseJudgeJson<T extends Record<string, unknown>>(text: string): T {
    const trimmed = text.trim();
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end < start) {
        throw new Error("judge returned no parseable JSON object");
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(trimmed.slice(start, end + 1));
    } catch {
        throw new Error("judge returned no parseable JSON object");
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("judge returned a value that is not a JSON object");
    }
    return parsed as T;
}

const anthropicTransport: CurrentJudgeTransport = async ({
    model,
    baseURL,
    prompt,
    maxTokens,
    signal,
}) => {
    const client = new Anthropic({
        apiKey: "parax-local-eval",
        baseURL,
        maxRetries: 0,
    });
    const response = await client.messages.create({
        model,
        max_tokens: maxTokens,
        messages: [{role: "user", content: prompt}],
    }, {signal});
    return {
        model: response.model,
        content: response.content,
    };
};

function errorStatus(error: unknown): number | undefined {
    if (error === null || typeof error !== "object" || !("status" in error)) {
        return undefined;
    }
    const status = (error as {status?: unknown}).status;
    return typeof status === "number" ? status : undefined;
}

export async function callCurrentRouteJson<T extends Record<string, unknown>>(
    prompt: string,
    options: CurrentRouteJudgeOptions = {},
): Promise<T> {
    const route = resolveCurrentJudgeRoute(options.env);
    const timeoutMs = options.timeoutMs ?? 60_000;
    const retryDelayMs = options.retryDelayMs ?? 1_000;
    const maxTokens = options.maxTokens ?? 2_048;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        throw new Error("judge timeout must be a positive finite number");
    }
    if (!Number.isFinite(retryDelayMs) || retryDelayMs < 0) {
        throw new Error("judge retry delay must be a non-negative finite number");
    }
    if (!Number.isInteger(maxTokens) || maxTokens <= 0) {
        throw new Error("judge max tokens must be a positive integer");
    }

    const transport = options.transport ?? anthropicTransport;
    const signal = AbortSignal.timeout(timeoutMs);
    let response: CurrentJudgeResponse;
    try {
        response = await transport({...route, prompt, maxTokens, signal});
    } catch (error) {
        if (errorStatus(error) !== 429) throw error;
        if (retryDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }
        response = await transport({...route, prompt, maxTokens, signal});
    }

    const text = response.content
        .filter((block) => block.type === "text" && typeof block.text === "string")
        .map((block) => block.text)
        .join("\n");
    return parseJudgeJson<T>(text);
}

export async function callCurrentRouteJudge<T extends Record<string, unknown>>(
    prompt: string,
    options: CurrentRouteJudgeOptions = {},
): Promise<T> {
    return callCurrentRouteJson<T>(prompt, options);
}
