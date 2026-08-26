/**
 * @fileoverview 识别构建目标使用的模型家族
 */

// 构建器支持的模型名称
export const ALL_MODEL_NAMES = [
    "claude",
    "opus-4-7",
    "gpt",
    "gpt-5.4",
    "gemini",
    "o-series",
] as const;

// 构建器支持的模型名称类型
export type Model = (typeof ALL_MODEL_NAMES)[number];

/**
 * 将模型名称归入已知家族
 * @param input 命令行传入的模型名称
 * @returns 已知模型家族或空值
 */
export function resolveModel(input: string): Model | null {
    const normalized = input.trim();
    if (!normalized) {
        return null;
    }
    if ((ALL_MODEL_NAMES as readonly string[]).includes(normalized)) {
        return normalized as Model;
    }
    if (/^gpt-5\.4(-|$)/.test(normalized)) {
        return "gpt-5.4";
    }
    if (/^gpt(-|$)/.test(normalized)) {
        return "gpt";
    }
    if (/^o[0-9]+(-|$)/.test(normalized)) {
        return "o-series";
    }
    if (/^claude-opus-4-7(-|$)/.test(normalized)) {
        return "opus-4-7";
    }
    if (/^claude(-|$)/.test(normalized)) {
        return "claude";
    }
    if (/^gemini(-|$)/.test(normalized)) {
        return "gemini";
    }
    return null;
}
