/**
 * @fileoverview 验证 SECTION 分段在不同宿主中的指针和内联行为
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdirSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {getHostConfig} from "../hosts";

// 临时 Skill 目录
const SKILLS_DIR = join(import.meta.dir, "..", "skills");
const SKILL = "zz-test-sections";
const DIR = join(SKILLS_DIR, SKILL);

// 同时包含分段索引和分段正文的最小模板
const TMPL = `---
name: ${SKILL}
preamble-tier: 2
---
Intro prose.

{{SECTION_INDEX:${SKILL}}}

{{SECTION:alpha}}

Outro prose.
`;

beforeAll(() => {
    mkdirSync(join(DIR, "sections"), {recursive: true});
    writeFileSync(join(DIR, "SKILL.md.tmpl"), TMPL);
    writeFileSync(
        join(DIR, "sections", "manifest.json"),
        JSON.stringify({
            skill: SKILL,
            sections: [{
                id: "alpha",
                file: "alpha.md",
                title: "Alpha step",
                trigger: "doing the alpha step",
            }],
        }),
    );
    // 内层占位符用于验证内联后的多轮解析
    writeFileSync(
        join(DIR, "sections", "alpha.md.tmpl"),
        "## Alpha body\n\n{{TEST_FAILURE_TRIAGE}}\n",
    );
});

afterAll(() => {
    rmSync(DIR, {recursive: true, force: true});
});

describe("host-aware SECTION rendering", () => {
    test("Claude emits a STOP-Read pointer to the section file", () => {
        const output = renderTemplate(TMPL, SKILL, getHostConfig("claude"));
        expect(output).toContain("**STOP.** Before doing the alpha step, Read");
        expect(output).toContain(`/skills/${SKILL}/sections/alpha.md`);
        expect(output).not.toContain("## Alpha body");
    });

    test("Claude emits the manifest-driven section index", () => {
        const output = renderTemplate(TMPL, SKILL, getHostConfig("claude"));
        expect(output).toContain("## Section index");
        expect(output).toContain("| doing the alpha step | `sections/alpha.md` |");
    });

    test("Codex inlines the section and resolves nested placeholders", () => {
        const output = renderTemplate(TMPL, SKILL, getHostConfig("codex"));
        expect(output).toContain("## Alpha body");
        expect(output).not.toContain("**STOP.** Before doing the alpha step");
        expect(output).not.toContain("{{TEST_FAILURE_TRIAGE}}");
    });

    test("Codex omits the redundant section index", () => {
        const output = renderTemplate(TMPL, SKILL, getHostConfig("codex"));
        expect(output).not.toContain("## Section index");
    });

    test("rejects an unknown section id during generation", () => {
        const invalid = TMPL.replace("{{SECTION:alpha}}", "{{SECTION:nope}}");
        expect(() => renderTemplate(invalid, SKILL, getHostConfig("claude")))
            .toThrow(/no section "nope"/);
    });

    test("rejects SECTION when the Skill has no manifest", () => {
        expect(() => renderTemplate(
            "---\npreamble-tier: 2\n---\n{{SECTION:x}}",
            "learn",
            getHostConfig("claude"),
        )).toThrow(/missing/);
    });

    test("preserves existing parameterless placeholders", () => {
        const output = renderTemplate(
            "---\npreamble-tier: 2\n---\n{{TEST_FAILURE_TRIAGE}}",
            SKILL,
            getHostConfig("claude"),
        );
        expect(output.length).toBeGreaterThan(50);
        expect(output).not.toContain("{{");
    });
});
