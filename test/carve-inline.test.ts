/**
 * @fileoverview A/B 对照组自己的守卫:证明「分段版 vs 单体版」两臂**只差分段一件事**。
 *
 * 付费那条 A/B(test/skill-e2e-carve-ab.test.ts)烧钱跑两遍真代理,然后断言
 * "分段版不比单体版差"。这个断言有两种假绿:
 *
 *  1. **两臂其实一模一样** —— 对照组构建器哪天悄悄退化成"原样返回骨架",
 *     A/B 就变成同一份散文跟自己比,永远绿,而分段真退化了也照样绿。
 *  2. **对照组是残的** —— 内联时把分段内容漏掉一半,对照组当然差,
 *     "分段版不比它差"于是白送。
 *
 * 这个文件免费,拦的就是这两种。判据全部是逐字与结构(手段①),
 * 语义留给付费那条 —— 静态判据只承诺逐字与结构(CLAUDE.md 6.4)。
 *
 * 覆盖是**自动**的:遍历 `sectionedSkills()`,以 sections/manifest.json 存在为准,
 * 与 gen-sections.ts 同一判据。新拆一个技能出来,它自动进这张网,不用改名单。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {buildInlinedSkill, sectionedSkills} from "./helpers/carve-inline.ts";
import {readSkillForParity} from "./helpers/parity-baseline.ts";

const REPO = join(import.meta.dir, "..");
const SKILLS = sectionedSkills();

/** 骨架里那句分段指针的逐字形状,出处 scripts/resolvers/gen-sections.ts:120。 */
const STOP_POINTER = "**STOP.** Before";
/** 索引表标题,出处 gen-sections.ts:137。 */
const SECTION_INDEX_HEADING = "## Section index";
/** 分段自检那一节,字面写在各 SKILL.md.tmpl 里。 */
const SELF_CHECK_HEADING = "## Section self-check";

/** 一个技能全部**已渲染**分段文件的正文。 */
function renderedSections(skill: string): Array<{file: string; body: string}> {
    const dir = join(REPO, "skills", skill, "sections");
    return readdirSync(dir).sort()
        .filter((f) => f.endsWith(".md") && !f.endsWith(".md.tmpl"))
        .map((file) => ({file, body: readFileSync(join(dir, file), "utf8")}));
}

describe("分段技能的 A/B 对照组", () => {
    test("★ 至少发现一个分段技能 —— 发现不到就全套空转,一条都不会红", () => {
        // 判据取"发现机制还活着",不写死数量:数量是会变的,空集是坏的。
        expect(SKILLS.length).toBeGreaterThan(0);
    });

    describe.each(SKILLS)("%s", (skill) => {
        test("★ 盘上那份(实验组)确实是分段的 —— 两臂不同的前提", () => {
            // 这条是**守卫的守卫**:实验组要是哪天不再分段,A/B 就是自己跟自己比。
            const carved = readFileSync(join(REPO, "skills", skill, "SKILL.md"), "utf8");
            expect(carved, `${skill} 的骨架里没有分段指针`).toContain(STOP_POINTER);
            expect(carved, `${skill} 的骨架里没有索引表`).toContain(SECTION_INDEX_HEADING);
        });

        test("★ 对照组不留任何分段指向 —— 留着就会去找一个不存在的文件", () => {
            const inlined = buildInlinedSkill(skill);
            expect(inlined, "对照组里还有分段指针").not.toContain(STOP_POINTER);
            expect(inlined, "对照组里还有索引表").not.toContain(SECTION_INDEX_HEADING);
            expect(inlined, "对照组里还有分段自检").not.toContain(SELF_CHECK_HEADING);
            // 自检那句的另一半:ship 版写的是 "the Section index named as applying",
            // 不含 `sections/` 路径,只查路径会漏掉它。
            expect(inlined, "对照组里还在提索引表").not.toContain("Section index named");
            expect(inlined, "对照组里还有 sections/ 路径").not.toContain("sections/");
        });

        test("★ 对照组带着全部分段内容 —— 每个分段的每个 H2 都在", () => {
            const inlined = buildInlinedSkill(skill);
            const sections = renderedSections(skill);
            expect(sections.length, `${skill} 一个已渲染分段都没有`).toBeGreaterThan(0);
            for (const {file, body} of sections) {
                const headings = [...body.matchAll(/^## .+$/gm)].map((m) => m[0]);
                expect(headings.length, `${file} 里一个 H2 都没有,这条判据等于没查`).toBeGreaterThan(0);
                for (const h of headings) {
                    expect(inlined, `对照组缺 ${file} 的一节:${h}`).toContain(h);
                }
            }
        });

        test("★ 对照组体积贴着并集 —— 差的只该是指针、索引表与自检", () => {
            // 实测四个技能落在 0.975–0.985(2026-08-09)。下限 0.95 容得下
            // 自检那一节再长一点;上限 1.00 —— 单体版**不可能**比并集还大,
            // 大了说明内联重复插了。
            const inlinedBytes = Buffer.byteLength(buildInlinedSkill(skill), "utf8");
            const {unionBytes} = readSkillForParity(REPO, skill);
            const ratio = inlinedBytes / unionBytes;
            expect(ratio, `${skill} 对照组 ${inlinedBytes} / 并集 ${unionBytes} = ${ratio.toFixed(3)}`)
                .toBeGreaterThan(0.95);
            expect(ratio, `${skill} 对照组比并集还大,像是内联重复插了`).toBeLessThanOrEqual(1.0);
        });
    });
});
