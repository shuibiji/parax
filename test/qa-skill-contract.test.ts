/**
 * @fileoverview 验证 QA 与 QA-only 的生成合同和职责边界
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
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
    test("keeps all three generated fragments free of role labels", () => {
        for (const mode of ["baseline", "repair", "ship"]) {
            expect(genQaMethodology(mode)).not.toMatch(FORBIDDEN);
        }
    });

    test("QA-only hands writes to the host QA command", () => {
        for (const [text, command] of [
            [read("skills/qa-only/sections/intake.md") + read("skills/qa-only/sections/execute-and-report.md"), "/parax:qa"],
            [readFileSync(codexSkillPath("qa-only"), "utf8"), "$parax-qa"],
            [agySkillText("qa-only"), "/parax-qa"],
        ] as const) {
            expect(text).toContain(`Hand checks requiring target writes to \`${command}\``);
            expect(text).toContain(`Hand a submission requiring a target write to \`${command}\``);
        }
    });

    test("defines all four severity levels in the shared issue taxonomy", () => {
        const taxonomy = read("skills/qa/references/issue-taxonomy.md");
        for (const level of ["critical", "high", "medium", "low"]) {
            expect(taxonomy).toMatch(new RegExp(`^- \`${level}\`: [^\\S\\n]*\\S`, "m"));
        }
    });

    for (const skill of SKILLS) {
        test(`${skill} wires its execution phases and TODO permissions on all three hosts`, () => {
            const dir = `skills/${skill}`;
            const manifest = JSON.parse(read(`${dir}/sections/manifest.json`)) as {sections: Array<{file: string}>};
            const main = read(`${dir}/SKILL.md.tmpl`);
            expect(main).not.toMatch(FORBIDDEN);
            const claude: string[] = [read(`${dir}/SKILL.md`)];
            for (const {file} of manifest.sections) {
                const template = read(`${dir}/sections/${file}.tmpl`);
                expect(template).not.toMatch(FORBIDDEN);
                claude.push(read(`${dir}/sections/${file}`));
            }
            const codex = codexSkillPath(skill);
            for (const body of [claude.join("\n"), readFileSync(codex, "utf8"), agySkillText(skill)]) {
                const entry = body.indexOf(skill === "qa" ? "\n## Setup\n" : "\n## Report-only inspection\n");
                expect(entry).toBeGreaterThan(-1);
                const workflow = body.slice(entry);
                expect(workflow).toContain('parax-test-plan.ts" list');
                expect(workflow).toContain("`report.body`");
                expect(workflow).toContain("A missing Plan is valid");
                expect(workflow).toMatch(/parax-qa-run\.ts"? help/);
                expect(workflow).toContain("skills/qa/references/issue-taxonomy.md");
                expect(workflow).toContain("pathToFileURL(");
                expect(workflow).not.toMatch(/WebSearch|Use Read to|Read\/show|screen Read/);
                expect(workflow).not.toMatch(FORBIDDEN);
                expect(workflow).not.toMatch(/[㐀-鿿]/);
                if (skill === "qa-only") {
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
                }
            }
        });
    }
});
