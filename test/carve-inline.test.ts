/**
 * @fileoverview 验证分段版与内联版 Skill 只存在分段机制差异
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {buildInlinedSkill, sectionedSkills} from "./helpers/carve-inline.ts";
import {readSkillForParity} from "./helpers/parity-baseline.ts";

// 仓库内全部分段 Skill
const REPO = join(import.meta.dir, "..");
const SKILLS = sectionedSkills();

// 分段骨架和自检的固定标记
const STOP_POINTER = "**STOP.** Before";
const SECTION_INDEX_HEADING = "## Section index";
const SELF_CHECK_HEADING = "## Section self-check";

/**
 * 读取指定 Skill 的全部已渲染分段
 * @param skill Skill 名称
 * @returns 分段文件名和正文
 */
function renderedSections(skill: string): Array<{file: string; body: string}> {
    const directory = join(REPO, "skills", skill, "sections");
    return readdirSync(directory).sort()
        .filter((file) => file.endsWith(".md") && !file.endsWith(".md.tmpl"))
        .map((file) => ({
            file,
            body: readFileSync(join(directory, file), "utf8"),
        }));
}

describe("sectioned Skill A/B control", () => {
    test("discovers at least one sectioned Skill", () => {
        expect(SKILLS.length).toBeGreaterThan(0);
    });

    test("preserves the business checks and closeout following each section read", () => {
        for (const [skill, anchor] of Object.entries({
            "design-consultation": "Verify\nthe selected output",
            "design-html": "Confirm accurate source consumption",
            "design-review": "Confirm running-page intake",
            plan: "If missing, obtain it before doing any dependent work.",
            "plan-case-review": "behavior coverage and individual decisions checked",
            "plan-design-review": "Verify Phase 4–6 ran in",
            "plan-eng-review": "Check the four sections, Tests checklist write and returned snapshot",
            "plan-review": "and the eleven checks, Required Outputs and Review Report followed it",
            "qa-only": "If one was missed, read it and complete only the missing work",
            ship: "For each applicable step,",
        })) {
            const carved = readFileSync(join(REPO, "skills", skill, "SKILL.md"), "utf8");
            const heading = carved.indexOf(SELF_CHECK_HEADING);
            const start = carved.indexOf(anchor, heading);
            expect(heading, skill).toBeGreaterThanOrEqual(0);
            expect(start, skill).toBeGreaterThan(heading);
            expect(buildInlinedSkill(skill), skill).toContain(carved.slice(start).trimEnd());
        }
    });

    describe.each(SKILLS)("%s", (skill) => {
        test("keeps the generated experiment product sectioned", () => {
            const carved = readFileSync(join(REPO, "skills", skill, "SKILL.md"), "utf8");
            expect(carved, `${skill} has no section pointer`).toContain(STOP_POINTER);
            expect(carved, `${skill} has no section index`).toContain(SECTION_INDEX_HEADING);
        });

        test("removes every section reference from the inlined control", () => {
            const inlined = buildInlinedSkill(skill);
            expect(inlined, "Inlined control retains a section pointer")
                .not.toContain(STOP_POINTER);
            expect(inlined, "Inlined control retains the section index")
                .not.toContain(SECTION_INDEX_HEADING);
            expect(inlined, "Inlined control retains a file-read instruction")
                .not.toMatch(/issued a Read for each|read the pointed-to file|read both indexed Sections|read the section at the generated pointer|Read linked sections when supplied/i);
            expect(inlined, "Inlined control still mentions the section index")
                .not.toContain("Section index named");
            expect(inlined, "Inlined control retains a sections path")
                .not.toContain("sections/");
        });

        test("includes every rendered section heading in the control", () => {
            const inlined = buildInlinedSkill(skill);
            const sections = renderedSections(skill);
            expect(sections.length, `${skill} has no rendered sections`).toBeGreaterThan(0);
            for (const {file, body} of sections) {
                const headings = [...body.matchAll(/^#{2,6} .+$/gm)].map((match) => match[0]);
                expect(headings.length, `${file} has no section heading`).toBeGreaterThan(0);
                for (const heading of headings) {
                    expect(inlined, `Inlined control lacks ${file} heading ${heading}`)
                        .toContain(heading);
                }
            }
        });

        test("keeps the control size close to the section union", () => {
            // 内联后只应少掉指针、索引等分段说明
            const inlinedBytes = Buffer.byteLength(buildInlinedSkill(skill), "utf8");
            const {unionBytes} = readSkillForParity(REPO, skill);
            const ratio = inlinedBytes / unionBytes;
            expect(
                ratio,
                `${skill} control ${inlinedBytes} / union ${unionBytes} = ${ratio.toFixed(3)}`,
            ).toBeGreaterThan(0.95);
            expect(ratio, `${skill} control is larger than the section union`)
                .toBeLessThanOrEqual(1.0);
        });
    });
});
