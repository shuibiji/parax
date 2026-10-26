/**
 * @fileoverview 读取问题选项的显示文字，并把用户选择解析为登记表选项键
 */

// 选项行开头的字母标签
const LETTER_PREFIX = /^[A-Za-z]\s*[).:、]\s*/;

// 选项行结尾的推荐标记
const RECOMMENDED_SUFFIX = /\(recommended\)\s*$/i;

/**
 * 提取 AskUserQuestion 选项的显示文字
 * @param options 原始选项
 * @returns 选项显示文字
 */
export function optionLabels(options: Array<string | {label?: string; description?: string}>): string[] {
    return options.map((option) => (
        typeof option === "string" ? option : option.label || option.description || ""
    ));
}

/**
 * 归一化选项显示文字
 * @param label 选项显示文字
 * @returns 去除字母和推荐标记的小写文字
 */
function normalizeLabel(label: string): string {
    return label.trim().replace(LETTER_PREFIX, "").replace(RECOMMENDED_SUFFIX, "").trim().toLowerCase();
}

/**
 * 读取选项行开头的字母
 * @param option 选项显示文字
 * @returns 大写字母或空值
 */
function letterOf(option: string): string | undefined {
    const match = option.trim().match(/^([A-Za-z])\s*[).:、]/);
    return match ? match[1]!.toUpperCase() : undefined;
}

/**
 * 将单字母答案还原为实际展示的选项行
 *
 * 自带字母的选项按显示字母匹配，否则才按数组位置匹配
 * @param letter 用户选择的字母
 * @param options 实际展示的选项
 * @returns 匹配的选项行或空值
 */
function rowForLetter(letter: string, options: readonly string[]): string | undefined {
    const byLetter = options.find((option) => letterOf(option) === letter);
    if (byLetter !== undefined) {
        return byLetter;
    }
    if (options.some((option) => letterOf(option) !== undefined)) {
        return undefined;
    }
    const index = letter.charCodeAt(0) - 65;
    return index >= 0 ? options[index] : undefined;
}

/**
 * 将用户选择解析为稳定选项键
 *
 * 单字母答案先还原实际选项行，再按归一化文字匹配，避免展示顺序影响结果
 * @param keys 登记表中的稳定选项键
 * @param label 用户选择的整行文字或单个字母
 * @param options 本次实际展示的选项文字
 * @returns 匹配的选项键或空值
 */
export function resolveOptionKey(
    keys: readonly string[] | undefined,
    label: string,
    options: readonly string[],
): string | undefined {
    if (!keys || keys.length === 0) {
        return undefined;
    }
    let text = label.trim();
    // 宿主回传的完整标签优先于单字母位置解析
    const isVerbatimLabel = options.some((option) => option.trim() === text);
    if (!isVerbatimLabel && /^[A-Za-z]$/.test(text)) {
        const shown = rowForLetter(text.toUpperCase(), options);
        if (shown === undefined) {
            return undefined;
        }
        text = shown;
    }
    const normalized = normalizeLabel(text);
    if (normalized === "") {
        return undefined;
    }
    const hyphenated = normalized.replace(/\s+/g, "-");
    // 多个同文选项无法从宿主回传文字中确定具体选择
    const sameText = options.filter((option) => {
        const candidate = normalizeLabel(option);
        return candidate === normalized || candidate.replace(/\s+/g, "-") === hyphenated;
    });
    if (sameText.length > 1) {
        return undefined;
    }
    return keys.find((key) => key.toLowerCase() === normalized)
        ?? keys.find((key) => key.toLowerCase() === hyphenated);
}
