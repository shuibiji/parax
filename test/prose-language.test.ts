/**
 * @fileoverview 检查 Skill 的 .md 和 .md.tmpl 文件，排除代码围栏内的 JSDoc 后每行最多 12 个汉字
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 统计一行中的中文字符
 * @param line 待统计的文本行
 * @returns 中文字符数量
 */
function hanCount(line: string): number {
    return (line.match(/[一-鿿㐀-䶿]/g) ?? []).length;
}

// 每行允许的汉字数上限
const DATA_MAX = 12;

/**
 * 查找汉字数超过上限的文本行
 * @param rel 仓库相对路径
 * @returns 超过上限的行号、正文和字符数
 */
function scan(rel: string): {line: number; text: string; n: number}[] {
    const source = readFileSync(join(ROOT, rel), "utf8");
    // 清空围栏内的 JSDoc，保留原始行号
    const prose = source.replace(/^```[^\n]*\n[\s\S]*?^```/gm,
        (block) => block.replace(/^[\t ]*\/\*\*\r?\n(?:[\t ]*\*[^\n]*\n)*?[\t ]*\*\/[\t ]*$/gm,
            (comment) => comment.replace(/[^\n]/g, "")));
    return prose.split("\n")
        .map((text, index) => ({line: index + 1, text, n: hanCount(text)}))
        .filter((row) => row.n > DATA_MAX);
}

/**
 * 按模式列出仓库文件
 * @param pattern Glob 模式
 * @returns 排序后的仓库相对路径
 */
function glob(pattern: string): string[] {
    return [...new Bun.Glob(pattern).scanSync({cwd: ROOT})].sort();
}

const PROSE = [
    ...glob("skills/*/SKILL.md"),
    ...glob("skills/*/SKILL.md.tmpl"),
    ...glob("skills/*/sections/*.md"),
    ...glob("skills/*/sections/*.md.tmpl"),
];

describe("Han character limit in Skill Markdown and templates outside fenced JSDoc", () => {
    for (const rel of PROSE) {
        test(`${rel} has at most ${DATA_MAX} Han characters per line`, () => {
            const bad = scan(rel);
            expect(
                bad.map((row) =>
                    `  :${row.line} (${row.n} Han characters) ${row.text.trim().slice(0, 60)}`
                ).join("\n"),
                `${rel} exceeds ${DATA_MAX} Han characters per line after excluding fenced JSDoc`,
            ).toBe("");
        });
    }
});
