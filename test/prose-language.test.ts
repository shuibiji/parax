/**
 * @fileoverview 验证生成散文只把中文用于引用数据而非固定叙述
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

// 非全局正则避免连续 test 调用受 lastIndex 影响
const HAN = /[一-鿿㐀-䶿]/;

/**
 * 统计一行中的中文字符
 * @param line 待统计的文本行
 * @returns 中文字符数量
 */
function hanCount(line: string): number {
    return (line.match(/[一-鿿㐀-䶿]/g) ?? []).length;
}

// 引用数据允许出现的中文字符上限
const DATA_MAX = 12;

/**
 * 查找中文字符超过数据上限的文本行
 * @param rel 仓库相对路径
 * @returns 超过上限的行号、正文和字符数
 */
function scan(rel: string): {line: number; text: string; n: number}[] {
    const source = readFileSync(join(ROOT, rel), "utf8");
    // 围栏内的开发者注释保留行号，正文和可执行字符串照常检查
    const prose = rel.endsWith(".ts") ? source : source.replace(/^```[^\n]*\n[\s\S]*?^```/gm,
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

const PROSE_GENERATORS = [
    ...glob("scripts/resolvers/**/*.ts"),
    "scripts/gen-skill-docs.ts",
];

describe("Chinese in generated prose is limited to quoted data", () => {
    test("discovers the generated prose corpus", () => {
        expect(PROSE.length).toBeGreaterThan(30);
    });

    for (const rel of PROSE) {
        test(`${rel} contains no fixed Chinese prose`, () => {
            const bad = scan(rel);
            expect(
                bad.map((row) =>
                    `  :${row.line} (${row.n} Han characters) ${row.text.trim().slice(0, 60)}`
                ).join("\n"),
                `${rel} contains fixed Chinese prose; only quoted input and matching terms are allowed`,
            ).toBe("");
        });
    }
});

describe("prose generators do not render fixed Chinese narration", () => {
    /**
     * 判断源码行是否为开发者注释
     * @param source 待检查的源码行
     * @returns 是否为行注释或块注释
     */
    const isComment = (source: string): boolean => /^\s*(\/\/|\*|\/\*)/.test(source);

    for (const rel of PROSE_GENERATORS) {
        test(`${rel} contains no fixed Chinese prose outside comments`, () => {
            const bad = scan(rel).filter((row) => !isComment(row.text));
            expect(
                bad.map((row) =>
                    `  :${row.line} (${row.n} Han characters) ${row.text.trim().slice(0, 60)}`
                ).join("\n"),
                `${rel} contains Chinese text that can reach generated output or terminal output`,
            ).toBe("");
        });
    }
});
