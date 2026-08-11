/*
 * @fileoverview autoplan 三个阶段的**机器可读完成标记**。
 *
 * Tier: gate · Cost: free · Method: static guard + guard mutation.
 *
 * ## 为什么要有标记
 *
 * 顺序这件事，gstack 是靠标记验的：它的付费用例轮询屏幕，抓
 * `**Phase N complete.**` 第一次出现的时刻，按时刻比先后
 * （`~/.cache/parax-gstack-ref/test/skill-e2e-autoplan-chain.test.ts:87-89` 的
 * `phasePattern`，:126-131 看到 Phase 3 标记就 break）。
 *
 * parax 此前只有 Phase 4 一个标记（`skills/autoplan/SKILL.md.tmpl:527`），
 * 前两个阶段没有。于是顺序只能靠**间接证据**去猜（子代理派发下标、台账写入下标），
 * 而那些证据要等整条流程跑完才拿得到 —— 一次 26 分钟，连续三次撞 1600 秒超时，
 * 一个结论都没拿到。有了标记，付费用例可以像 gstack 那样**看到终局标记就收工**。
 *
 * ## 这份守卫钉什么
 *
 * 三个标记逐字存在、各自落在自己的阶段段落里、文档顺序为 1 → 2 → 4 → Next Steps。
 * 判据只认逐字与结构（CLAUDE.md 6.4）：它不保证模型一定会把标记打出来 ——
 * 那由付费用例观测。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

/** 三个阶段：段落标题行 → 该阶段结束时必须打出的标记。 */
const PHASES: ReadonlyArray<{heading: string; marker: string}> = [
    {heading: "## Phase 1 — plan-review (inline + auto-decide)", marker: "**Phase 1 complete.**"},
    {heading: "## Phase 2 — plan-eng-review (inline + auto-decide)", marker: "**Phase 2 complete.**"},
    {heading: "## Phase 4 — plan-case (mandatory after approval)", marker: "**Phase 4 complete.**"},
];

/**
 * 标记问题清单。空数组 = 合契约。
 *
 * 归属按**段落切片**判，不是全文 includes：全文判会放过"三个标记都堆在 Phase 4 里"
 * 这种写法 —— 那样模型会在最后一次性打印三行，时刻全挤在一起，顺序判据当场作废。
 */
function markerProblems(skill: string): string[] {
    const problems: string[] = [];
    const positions: number[] = [];

    for (const {heading, marker} of PHASES) {
        const start = skill.indexOf(`\n${heading}`);
        if (start < 0) {
            problems.push(`missing phase heading: ${heading}`);
            continue;
        }
        // 段落终点 = 下一个 `## ` 标题（同级），没有就到文末。
        const nextHeading = skill.indexOf("\n## ", start + 1);
        const body = skill.slice(start, nextHeading < 0 ? skill.length : nextHeading);
        const at = body.indexOf(marker);
        if (at < 0) {
            problems.push(`phase body has no completion marker: ${marker}`);
            continue;
        }
        positions.push(start + at);
    }

    if (positions.length === PHASES.length) {
        for (let i = 1; i < positions.length; i++) {
            if (positions[i]! <= positions[i - 1]!) {
                problems.push("completion markers are not in phase order 1 -> 2 -> 4");
                break;
            }
        }
        const nextSteps = skill.indexOf("\n## Next Steps");
        if (nextSteps < 0 || nextSteps < positions[positions.length - 1]!) {
            problems.push("Next Steps does not come after the last completion marker");
        }
    }
    return problems;
}

describe("autoplan 每个阶段跑完都打一个机器可读标记", () => {
    for (const rel of ["skills/autoplan/SKILL.md", "skills/autoplan/SKILL.md.tmpl"]) {
        test(`${rel} 三个标记齐全、各在自己的阶段里、顺序正确`, () => {
            expect(markerProblems(read(rel))).toEqual([]);
        });
    }

    test("守卫会咬：删掉 Phase 1 的标记会失败", () => {
        const source = read("skills/autoplan/SKILL.md");
        const mutated = source.replace("**Phase 1 complete.**", "**Phase 1 done.**");
        expect(mutated, "变异没有落到被测产物").not.toBe(source);
        expect(markerProblems(mutated))
            .toContain("phase body has no completion marker: **Phase 1 complete.**");
    });

    test("守卫会咬：把 Phase 2 的标记挪进 Phase 1 会失败", () => {
        // 这一条守的是"标记必须在自己的段落里"。全文 includes 判不出来这种挪动，
        // 而挪动之后模型可以在 Phase 1 就打出 Phase 2 的标记，顺序判据变成永远成立。
        const source = read("skills/autoplan/SKILL.md");
        const p1 = source.indexOf("**Phase 1 complete.**");
        const moved = `${source.slice(0, p1)}**Phase 2 complete.** ${source.slice(p1)}`
            .replace(/\n> \*\*Phase 2 complete\.\*\*[^\n]*\n/, "\n");
        expect(moved, "变异没有落到被测产物").not.toBe(source);
        const problems = markerProblems(moved);
        expect(problems.length, `挪动后守卫没咬：${JSON.stringify(problems)}`).toBeGreaterThan(0);
    });
});
