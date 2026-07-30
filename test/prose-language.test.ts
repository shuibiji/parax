/**
 * @fileoverview 散文用英文写；中文只能作为被引用的数据出现。
 *
 * SKILL.md 是产品本身——技能触发时整份进模型的运行时上下文。中文触发词必须留
 * (用户说"代码评审"技能才响)、讲中文输入怎么处理时也得举中文的例；但解释性的
 * 中文叙述不该在里面,那是写给开发者的话,该待在 .ts 注释里。
 *
 * 判据是**一行的中文字数**,不是"在不在引号里"——反引号模板字符串会把整段叙述
 * 也算成"引号内"。现存的数据类中文最长 8 字(`- 冻结目录 / 只允许改`),最短的
 * 叙述 15 字,阈值取 12,两边都有余量。
 *
 * 分界是**这行字会不会变成散文**,不是它在哪个文件里。生成器的 .ts 注释照旧写
 * 中文——那是给开发者的。危险的是它的模板字符串:bash 的 `#` 注释写在模板字符串
 * 里就是产物内容,长得像注释而已。本轮我就是这么错的。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
/** 不带 /g：`.test()` 在全局正则上是有状态的,连续调用会给出错的答案。 */
const HAN = /[一-鿿㐀-䶿]/;

/** 一行里的中文字数。 */
function hanCount(line: string): number {
    return (line.match(/[一-鿿㐀-䶿]/g) ?? []).length;
}

/** 超过这个字数就不是"被引用的词",是在写话。 */
const DATA_MAX = 12;

function scan(rel: string): {line: number; text: string; n: number}[] {
    return readFileSync(join(ROOT, rel), "utf8")
        .split("\n")
        .map((text, i) => ({line: i + 1, text, n: hanCount(text)}))
        .filter((r) => r.n > DATA_MAX);
}

function glob(pattern: string): string[] {
    return [...new Bun.Glob(pattern).scanSync({cwd: ROOT})].sort();
}

const PROSE = [...glob("skills/*/SKILL.md"), ...glob("skills/*/SKILL.md.tmpl"),
    ...glob("skills/*/sections/*.md"), ...glob("skills/*/sections/*.md.tmpl")];

const PROSE_GENERATORS = [...glob("scripts/resolvers/**/*.ts"), "scripts/gen-skill-docs.ts"];

describe("散文里的中文只能是被引用的数据", () => {
    test("扫到了散文文件", () => {
        expect(PROSE.length).toBeGreaterThan(30);
    });

    for (const rel of PROSE) {
        test(`${rel} 没有中文叙述`, () => {
            const bad = scan(rel);
            expect(
                bad.map((b) => `  :${b.line} (${b.n} 字) ${b.text.trim().slice(0, 60)}`).join("\n"),
                `${rel} 里有中文叙述——散文用英文写,中文只留触发词和要匹配的词`,
            ).toBe("");
        });
    }
});

describe("产散文的脚本:渲染进产物的中文同样不许是叙述", () => {
    /**
     * `.ts` 的真注释(双斜杠与块注释)不在管辖内 —— 那是给开发者的,中文照写。
     * 这条只管会离开这个文件的字:模板字符串里的内容、终端输出。
     */
    const isComment = (s: string): boolean => /^\s*(\/\/|\*|\/\*)/.test(s);

    for (const rel of PROSE_GENERATORS) {
        test(`${rel} 的非注释行没有中文叙述`, () => {
            const bad = scan(rel).filter((b) => !isComment(b.text));
            expect(
                bad.map((b) => `  :${b.line} (${b.n} 字) ${b.text.trim().slice(0, 60)}`).join("\n"),
                `${rel} 有中文会进产物或终端输出`,
            ).toBe("");
        });
    }
});
