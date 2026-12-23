/**
 * @fileoverview 验证 QA 与 QA-only 的生成合同和职责边界
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {genQaMethodology} from "../scripts/resolvers/gen-qa-methodology.ts";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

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
    test("keeps the resolver source and all three fragments free of role labels", () => {
        expect(read("scripts/resolvers/gen-qa-methodology.ts")).not.toMatch(FORBIDDEN);
        for (const mode of ["baseline", "repair", "ship"]) {
            expect(genQaMethodology(mode)).not.toMatch(FORBIDDEN);
        }
    });

    test.each(["baseline", "ship"])("%s uses the independent CASE receipt even before the report is linked", (mode) => {
        const text = genQaMethodology(mode);
        expect(text).toContain("`readPlanCase` receipt");
        expect(text).toContain("its exact `path` and full `body`");
        expect(text).toContain("Only `null` means both the CASE record and the report link are absent");
        expect(text).toContain(mode === "ship" ? "For `null`, the Plan-bound check is NOT_APPLICABLE" : "For `null`, record NOT_PROVIDED");
        expect(text).not.toContain("canonical Plan filename");
    });

    test("QA-only retains the checkout baseline and hands writes to the host QA command", () => {
        const intake = read("skills/qa-only/sections/intake.md.tmpl");
        expect(intake.split("\n\n")[1]).toMatch(/HEAD.*refs.*local Git config.*index.*tracked.*untracked.*content/i);
        for (const [text, command] of [
            [read("skills/qa-only/sections/intake.md") + read("skills/qa-only/sections/execute-and-report.md"), "/parax:qa"],
            [readFileSync(codexSkillPath("qa-only"), "utf8"), "$parax-qa"],
            [agySkillText("qa-only"), "/parax-qa"],
        ] as const) {
            expect(text).toContain(`Hand checks requiring target writes to \`${command}\``);
            expect(text).toContain(`Hand a submission requiring a target write to \`${command}\``);
        }
    });

    test("Ship loads bounded QA after Plan verification", () => {
        const ship = read("skills/ship/sections/plan-completion.md.tmpl");
        expect(ship.match(/\{\{QA_METHODOLOGY:ship\}\}/g)).toHaveLength(1);
        expect(ship).toContain("{{SHIP_PLAN_VERIFICATION}}");
        expect(ship.indexOf("{{QA_METHODOLOGY:ship}}")).toBeGreaterThan(ship.indexOf("{{SHIP_PLAN_VERIFICATION}}"));
    });

    test("defines all four severity levels in the shared issue taxonomy", () => {
        const taxonomy = read("skills/qa/references/issue-taxonomy.md");
        for (const level of ["critical", "high", "medium", "low"]) {
            expect(taxonomy).toMatch(new RegExp(`^- \`${level}\`: .+`, "m"));
        }
    });

    for (const skill of SKILLS) {
        test(`${skill} wires its execution phases and TODO permissions on all three hosts`, () => {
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
            for (const body of [claude.join("\n"), readFileSync(codex, "utf8"), agySkillText(skill)]) {
                const entry = body.indexOf(skill === "qa" ? "\n## Setup\n" : "\n## Report-only inspection\n");
                expect(entry).toBeGreaterThan(-1);
                const workflow = body.slice(entry);
                expect(workflow).toContain('parax-test-plan.ts" list');
                expect(workflow).toContain("`report.body`");
                expect(workflow).toContain("A missing Plan is valid");
                expect(workflow).toMatch(/parax-qa-run\.ts"? help/);
                expect(workflow).toContain("evidence/visual/screenshots/<scenarioId>.png");
                expect(workflow).toContain("evidence/visual/screenshots/S1.png");
                expect(workflow).toContain("skills/qa/references/issue-taxonomy.md");
                expect(workflow).toContain("pathToFileURL(");
                expect(workflow).not.toMatch(/WebSearch|Use Read to|Read\/show|screen Read/);
                expect(workflow).not.toMatch(FORBIDDEN);
                expect(workflow).not.toMatch(/[㐀-鿿]/);
                expect(workflow.match(/## Shared QA Baseline\n/g)).toHaveLength(1);
                const resume = workflow.indexOf("`run.runId`");
                const inputsStart = workflow.indexOf("const {pathToFileURL}");
                const todoCheck = workflow.indexOf('parax-todos.ts" check');
                expect(todoCheck).toBeGreaterThan(-1);
                expect(todoCheck).toBeLessThan(resume);
                expect(resume).toBeLessThan(inputsStart);
                expect(workflow.slice(resume, inputsStart)).toContain("Reuse the `readPlanCase` receipt for this snapshot, including `null`. Only if the receipt is missing");
                const intake = workflow.slice(inputsStart, workflow.indexOf("## Shared QA Baseline"));
                expect(intake).toContain("Validate a found CASE only if validation for this snapshot is missing");
                if (skill === "qa") {
                    expect(workflow.match(/## Reproduced-failure Repair\n/g)).toHaveLength(1);
                    expect(workflow).toContain("Add or Skip");
                } else {
                    expect(workflow).not.toContain("## Reproduced-failure Repair");
                    expect(workflow).toContain("Do not write, annotate, or complete any item");
                    expect(workflow).toContain("target write");
                    expect(workflow).toContain("UNVERIFIED");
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
