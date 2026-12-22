/**
 * @fileoverview 判断一个模型名该用哪一套补充规则，也就是归到哪个模型类别
 */

// 认识的模型类别
export const ALL_MODEL_NAMES = [
    "claude",
    "opus-4-7",
    "fable-5",
    "opus-4-8",
    "sonnet-5",
    "gpt",
    "gpt-5.4",
    "gpt-5.6-sol",
    "gpt-6-astra",
    "gemini",
    "o-series",
] as const;

// 模型类别
export type Model = (typeof ALL_MODEL_NAMES)[number];

// 按前缀归类的规则，细分类别排在大类别前面
const PREFIX_RULES: readonly (readonly [RegExp, Model])[] = [
    [/^gpt-5\.4(-|$)/, "gpt-5.4"],
    [/^gpt-6(\.\d+)?-astra(-|$)/, "gpt-6-astra"],
    [/^gpt(-|$)/, "gpt"],
    [/^o[0-9]+(-|$)/, "o-series"],
    [/^claude-opus-4-7(-|$)/, "opus-4-7"],
    [/^claude-fable-5(-|$)/, "fable-5"],
    [/^claude-opus-4-8(-|$)/, "opus-4-8"],
    [/^claude-sonnet-5(-|$)/, "sonnet-5"],
    [/^claude(-|$)/, "claude"],
    [/^gemini(-|$)/, "gemini"],
];

/**
 * 把模型名归到认识的模型类别，gpt-5.6-sol 只认完全一样的名字
 * @param input 模型名
 * @returns 模型类别，不认识时为 null
 */
export function resolveModel(input: string): Model | null {
    const normalized = input.trim();
    if (!normalized) {
        return null;
    }
    if ((ALL_MODEL_NAMES as readonly string[]).includes(normalized)) {
        return normalized as Model;
    }
    return PREFIX_RULES.find(([pattern]) => pattern.test(normalized))?.[1] ?? null;
}
