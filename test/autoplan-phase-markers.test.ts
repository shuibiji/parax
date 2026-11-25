/**
 * @fileoverview 验证 Autoplan 各阶段的机器可读完成标记
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库文件
 * @param rel 仓库相对路径
 * @returns 文件正文
 */
function read(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
}

// 阶段标题及其完成标记
const PHASES: ReadonlyArray<{heading: string; marker: string}> = [
    {heading: "## Phase 0 — Intake", marker: "**Phase 0 complete.**"},
    {heading: "## Phase 1 — plan-review (inline + auto-decide)", marker: "**Phase 1 complete.**"},
    {heading: "## Phase 2 — plan-design-review (conditional, inline + auto-decide)", marker: "**Phase 2 complete.**"},
    {heading: "## Phase 2.5 — plan-case-review (inline)", marker: "**Phase 2.5 complete.**"},
    {heading: "## Phase 3 — plan-eng-review (inline + auto-decide)", marker: "**Phase 3 complete.**"},
    {heading: "## Phase 4 — Final Approval Gate (user decides)", marker: "**Phase 4 complete.**"},
];

/**
 * 检查各阶段完成标记的归属和顺序
 * @param skill Autoplan 产物正文
 * @returns 标记问题列表
 *
 * 阶段边界使用已知标题，避免最终批准闸中的 Markdown 示例被误判为新阶段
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
        for (let index = 1; index < positions.length; index++) {
            if (positions[index]! <= positions[index - 1]!) {
                problems.push("completion markers are not in phase order 0 -> 1 -> 2 -> 2.5 -> 3 -> 4");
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

describe("Autoplan phase completion markers", () => {
    for (const rel of ["skills/autoplan/SKILL.md", "skills/autoplan/SKILL.md.tmpl"]) {
        test(`${rel} keeps all six markers inside their phases and in order`, () => {
            expect(markerProblems(read(rel))).toEqual([]);
        });
    }

    test("detects a removed Phase 1 marker", () => {
        const source = read("skills/autoplan/SKILL.md");
        const mutated = source.replace("**Phase 1 complete.**", "**Phase 1 done.**");
        expect(mutated, "The marker mutation did not reach the generated Skill").not.toBe(source);
        expect(markerProblems(mutated))
            .toContain("phase body has no completion marker: **Phase 1 complete.**");
    });

    test("detects a Phase 2 marker moved into Phase 1", () => {
        // 全文包含检查无法识别标记被移入错误阶段
        const source = read("skills/autoplan/SKILL.md");
        const phaseOne = source.indexOf("**Phase 1 complete.**");
        const moved = `${source.slice(0, phaseOne)}**Phase 2 complete.** ${source.slice(phaseOne)}`
            .replace(/\n> \*\*Phase 2 complete\.\*\*[^\n]*\n/g, "\n");
        expect(moved, "The marker move did not reach the generated Skill").not.toBe(source);
        const problems = markerProblems(moved);
        expect(problems.length, `The guard accepted a moved marker: ${JSON.stringify(problems)}`)
            .toBeGreaterThan(0);
    });
});
