/**
 * @fileoverview 把用户选的那一项换成花名册登记的选项键。纯比对,不含任何数据表。
 *
 * 为什么单独一个文件:两个钩子都要把界面文字换成键,规则必须是同一份——各写一份
 * 会让同一次选择被记成不同的键。而花名册本身是常改的数据表,钩子只能在 main() 里
 * 动态加载并捕获失败(见 lib/registry-load.ts),不能顶层 import。规则与数据分开放,
 * 两个钩子直接 import 这个不含数据的文件,加载失败也影响不到比对逻辑本身。
 */

/** 选项行常见的字母前缀:"A) "、"B. "、"C:"。剥掉才能跟键比。 */
const LETTER_PREFIX = /^[A-Za-z]\s*[).:、]\s*/;
const RECOMMENDED_SUFFIX = /\(recommended\)\s*$/i;

/** 归一化一行选项文字:剥字母前缀、剥推荐尾巴、转小写。 */
function normalizeLabel(label: string): string {
    return label.trim().replace(LETTER_PREFIX, "").replace(RECOMMENDED_SUFFIX, "").trim().toLowerCase();
}

/** 选项行开头的字母,没有则 undefined。 */
function letterOf(option: string): string | undefined {
    const m = option.trim().match(/^([A-Za-z])\s*[).:、]/);
    return m ? m[1]!.toUpperCase() : undefined;
}

/**
 * 把单个字母的答案还原成界面上那一行。
 *
 * 选项行自带字母时按行上的字母认:界面可以只展示其中几项而保留原来的字母
 * (只给 B、C 两行),这时数组下标与用户看到的字母对不上。选项行不带字母时
 * 才按序号取第几行。两种情况都找不到就不猜。
 */
function rowForLetter(letter: string, options: readonly string[]): string | undefined {
    const byLetter = options.find((o) => letterOf(o) === letter);
    if (byLetter !== undefined) {
        return byLetter;
    }
    if (options.some((o) => letterOf(o) !== undefined)) {
        return undefined;
    }
    const idx = letter.charCodeAt(0) - 65;
    return idx >= 0 ? options[idx] : undefined;
}

/**
 * 取用户选的那一项对应的选项键。
 *
 * 用户看到的是 "A) Accept (recommended)",登记的键是 "accept"。按键取值的下游
 * (偏好判定、选择统计)拿文字一律查不到,所以记账前必须先换成键。
 *
 * **认的是文字,不是位置。** 花名册的 options 只承诺"这些键是稳定的",没有承诺
 * 键序与界面展示顺序一致——技能可以按情况重排选项(把推荐项提到首位是常见做法)。
 * 所以只有字母答案这一种情况才用位置,而且必须靠 options 把字母还原成那一行文字,
 * 再按文字找键;直接拿字母序号去键序取第几个,选项一重排就会把"拒绝"记成"接受"。
 *
 * 两路:
 * 1. 用户只打了个字母(散文兜底路径):先用它取出 options 里对应那行,再走第 2 路;
 * 2. 有整行文字:归一化后与键比对 —— 剥 "A) " 前缀、剥 "(recommended)" 尾巴、
 *    忽略大小写、空格与连字符视作相同。
 *
 * 比不上返回 undefined,由调用方保留原文。没登记的问题本就无键可换,
 * 硬猜一个键会把统计引到错误的那一项上,比不记还糟。
 *
 * @param keys 花名册为这题登记的选项键
 * @param label 用户选的那一项(整行文字,或散文兜底路径下的单个字母)
 * @param options 本次实际展示的选项文字,顺序即界面顺序;字母答案靠它还原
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
    // 单个字母既可能是快捷答案,也可能就是那一行的完整标签(标签短到只有一个字母)。
    // 标签能原样对上时以标签为准:那是宿主回传的原文,比按序号还原确定。
    const isVerbatimLabel = options.some((o) => o.trim() === text);
    if (!isVerbatimLabel && /^[A-Za-z]$/.test(text)) {
        const shown = rowForLetter(text.toUpperCase(), options);
        if (shown === undefined) {
            return undefined;
        }
        text = shown;
    }
    const want = normalizeLabel(text);
    if (want === "") {
        return undefined;
    }
    const hyphenated = want.replace(/\s+/g, "-");
    // 界面上出现两行归一化后相同的文字时,响应只回传文字,证明不了用户点的是哪一行。
    // 两行各自对应的键可能不同,任选一个都是猜的。
    const sameText = options.filter((o) => {
        const got = normalizeLabel(o);
        return got === want || got.replace(/\s+/g, "-") === hyphenated;
    });
    if (sameText.length > 1) {
        return undefined;
    }
    return keys.find((k) => k.toLowerCase() === want)
        ?? keys.find((k) => k.toLowerCase() === hyphenated);
}
