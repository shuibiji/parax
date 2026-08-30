/**
 * @fileoverview 验证 Autoplan 阶段完成标记
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

// 阶段标题与仅在该阶段完成后打印的标记。
const PHASES: ReadonlyArray<{heading: string; marker: string}> = [
    {heading: "## Phase 0 — Intake", marker: "**Phase 0 complete.**"},
    {heading: "## Phase 1 — plan-review (inline + auto-decide)", marker: "**Phase 1 complete.**"},
    {heading: "## Phase 2 — plan-design-review (conditional, inline + auto-decide)", marker: "**Phase 2 complete.**"},
    {heading: "## Phase 3 — plan-eng-review (inline + auto-decide)", marker: "**Phase 3 complete.**"},
    {heading: "## Phase 4 — Final Approval Gate (user decides)", marker: "**Phase 4 complete.**"},
];

/**
 * 标记问题清单。空数组 = 合契约。
 *
 * 阶段归属按已知阶段标题划界，不按任意 `##` 行划界；最终批准闸包含一个围栏示例，
 * 示例正文同样以 `##` 开头。
 */
function markerProblems(skill: string): string[] {
    const problems: string[] = [];
    const positions: number[] = [];

    for (const [index, {heading, marker}] of PHASES.entries()) {
        const start = skill.indexOf(`\n${heading}`);
        if (start < 0) {
            problems.push(`missing phase heading: ${heading}`);
            continue;
        }
        const nextPhase = PHASES[index + 1]?.heading;
        const nextHeading = nextPhase
            ? skill.indexOf(`\n${nextPhase}`, start + 1)
            : skill.indexOf("\n## Important Rules", start + 1);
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
                problems.push("completion markers are not in phase order 0 -> 1 -> 2 -> 3 -> 4");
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

describe("Autoplan emits a machine-readable marker after each phase", () => {
    for (const rel of ["skills/autoplan/SKILL.md", "skills/autoplan/SKILL.md.tmpl"]) {
        test(`${rel} 五个标记齐全、各在自己的阶段里、顺序正确`, () => {
            expect(markerProblems(read(rel))).toEqual([]);
        });
    }

    test("the guard rejects a missing Phase 1 marker", () => {
        const source = read("skills/autoplan/SKILL.md");
        const mutated = source.replace("**Phase 1 complete.**", "**Phase 1 done.**");
        expect(mutated, "the mutation did not reach the tested artifact").not.toBe(source);
        expect(markerProblems(mutated))
            .toContain("phase body has no completion marker: **Phase 1 complete.**");
    });

    test("the guard rejects a Phase 2 marker moved into Phase 1", () => {
        // 这一条守的是"标记必须在自己的段落里"。全文 includes 判不出来这种挪动，
        // 而挪动之后模型可以在 Phase 1 就打出 Phase 2 的标记，顺序判据变成永远成立。
        const source = read("skills/autoplan/SKILL.md");
        const p1 = source.indexOf("**Phase 1 complete.**");
        const moved = `${source.slice(0, p1)}**Phase 2 complete.** ${source.slice(p1)}`
            .replace(/\n> \*\*Phase 2 complete\.\*\*[^\n]*\n/, "\n");
        expect(moved, "the mutation did not reach the tested artifact").not.toBe(source);
        const problems = markerProblems(moved);
        expect(problems.length, `挪动后守卫没咬：${JSON.stringify(problems)}`).toBeGreaterThan(0);
    });
});
