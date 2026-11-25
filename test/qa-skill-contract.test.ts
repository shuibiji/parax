/**
 * @fileoverview 验证 QA 与 QA-only 的生成合同和职责边界
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {genQaMethodology} from "../scripts/resolvers/gen-qa-methodology.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// 直接提供 QA 能力的 Skill
const SKILLS = ["qa", "qa-only"] as const;
// QA 业务正文禁止使用的包装概念
const FORBIDDEN = /\b(?:expert|army|persona|viewpoint|reviewer|role)\b/i;

/**
 * 读取仓库中的文本文件
 * @param path 仓库相对路径
 */
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

describe("QA generated contracts", () => {
    test("keeps exact QA visual paths", () => {
        const baseline = genQaMethodology("baseline");
        const visual = JSON.parse(baseline.match(/```json\n([\s\S]*?)\n```/)![1]!);
        expect(visual.spec.comparisons).toEqual([{
            scenarioId: "S1",
            sourcePath: "/exact/designs/dashboard-20260908/variant-A.png",
            screenshotPath: "/exact/qa-run/evidence/visual/screenshots/S1.png",
        }]);
        expect(read("scripts/resolvers/gen-qa-methodology.ts")).not.toMatch(FORBIDDEN);
        expect(baseline.replace("real observable boundary", "expert viewpoint")).toMatch(FORBIDDEN);
    });

    test("Ship loads bounded QA after Plan verification", () => {
        const ship = read("skills/ship/sections/plan-completion.md.tmpl");
        expect(ship.match(/\{\{QA_METHODOLOGY:ship\}\}/g)).toHaveLength(1);
        expect(ship.indexOf("{{QA_METHODOLOGY:ship}}")).toBeGreaterThan(ship.indexOf("{{SHIP_PLAN_VERIFICATION}}"));
    });

    for (const skill of SKILLS) {
        test(`${skill} wires its execution phases and TODO permissions on both hosts`, () => {
            const dir = `skills/${skill}`;
            const manifest = JSON.parse(read(`${dir}/sections/manifest.json`)) as {
                skill: string;
                sections: Array<{file: string}>;
            };
            expect(manifest.skill).toBe(skill);
            expect(manifest.sections.length).toBeGreaterThanOrEqual(2);
            const main = read(`${dir}/SKILL.md.tmpl`);
            expect(main).not.toMatch(FORBIDDEN);
            const claude: string[] = [read(`${dir}/SKILL.md`)];
            for (const {file} of manifest.sections) {
                expect(main).toContain(`{{SECTION:${file.replace(/\.md$/, "")}}}`);
                const template = read(`${dir}/sections/${file}.tmpl`);
                expect(template).not.toMatch(FORBIDDEN);
                claude.push(read(`${dir}/sections/${file}`));
            }
            const execute = skill === "qa" ? "execute-and-evidence" : "execute-and-report";
            expect(read(`${dir}/sections/${execute}.md.tmpl`).match(/\{\{QA_METHODOLOGY:baseline\}\}/g)).toHaveLength(1);
            if (skill === "qa") {
                expect(read(`${dir}/sections/repair-and-regression.md.tmpl`).match(/\{\{QA_METHODOLOGY:repair\}\}/g)).toHaveLength(1);
            }
            const codex = codexSkillPath(skill);
            expect(existsSync(codex)).toBe(true);
            for (const body of [claude.join("\n"), readFileSync(codex, "utf8")]) {
                const entry = body.indexOf(skill === "qa" ? "\n## Setup\n" : "\n## Report-only inspection\n");
                expect(entry).toBeGreaterThan(-1);
                const workflow = body.slice(entry);
                expect(workflow).toContain("A missing Plan is valid");
                expect(workflow).toMatch(/parax-qa-run\.ts"? help/);
                expect(workflow).toContain("evidence/visual/screenshots/<scenarioId>.png");
                expect(workflow).toContain("evidence/visual/screenshots/S1.png");
                expect(workflow).toContain("do not inspect `bin/` or `lib/` to infer aliases");
                expect(workflow).not.toMatch(FORBIDDEN);
                expect(workflow).not.toMatch(/[㐀-鿿]/);
                expect(workflow.match(/## Shared QA Baseline\n/g)).toHaveLength(1);
                if (skill === "qa") {
                    expect(workflow.match(/## Reproduced-failure Repair\n/g)).toHaveLength(1);
                    expect(workflow).toContain("Add or Skip");
                } else {
                    expect(workflow).not.toContain("## Reproduced-failure Repair");
                    expect(workflow).toContain("Do not write, annotate, or complete any item");
                    expect(workflow).toContain("Execute them through Phase 4 `record` after initialization.");
                    const reuse = workflow.indexOf("Reuse an applicable TODO check from this inspection.");
                    expect(reuse).toBeGreaterThan(-1);
                    expect(workflow.indexOf('parax-todos.ts" check', reuse)).toBeGreaterThan(reuse);
                    const resume = workflow.indexOf("Match the exact `run.runId` with `run.owner` equal to `qa-only` and `run.state` equal to `open`");
                    expect(resume).toBeGreaterThan(-1);
                    expect(workflow.indexOf("Select and consume the complete inputs")).toBeLessThan(resume);
                    const checkout = workflow.indexOf("compare the available checkout evidence with intake");
                    expect(checkout).toBeGreaterThan(-1);
                    expect(workflow.indexOf("## Shared QA Baseline")).toBeGreaterThan(checkout);
                    const inputs = workflow.indexOf("const found = readPlanCase(");
                    expect(inputs).toBeGreaterThan(-1);
                    const validation = workflow.indexOf('parax-case-validate.ts" "$PLAN_FILE"', inputs);
                    const checklist = workflow.indexOf('parax-test-plan.ts" read "$TEST_PLAN_FILE"', validation);
                    expect(validation).toBeGreaterThan(inputs);
                    expect(checklist).toBeGreaterThan(validation);
                    expect(workflow.indexOf("## Shared QA Baseline")).toBeGreaterThan(checklist);
                    expect(workflow).not.toContain("validate its embedded CASE");
                }
            }
        });
    }
});
