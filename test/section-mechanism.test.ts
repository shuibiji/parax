/**
 * @fileoverview 验证 SECTION 分段在不同宿主中的指针和内联行为
 */
import {describe, expect, test} from "bun:test";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {getHostConfig} from "../hosts";

// Ship 的测试分段还包含失败归属占位符
const TMPL = "---\nname: ship\npreamble-tier: 2\n---\n{{SECTION_INDEX:ship}}\n\n{{SECTION:tests}}";
const POINTER = "**STOP.** Before running the test suites (Steps 4-5), Read";
const HEADING = "## Step 4: Test Framework Bootstrap";

describe("host-aware SECTION rendering", () => {
    test("Claude emits a STOP-Read pointer to the section file", () => {
        const output = renderTemplate(TMPL, "ship", getHostConfig("claude"));
        expect(output).toContain(POINTER);
        expect(output).toContain("/skills/ship/sections/tests.md");
        expect(output).not.toContain(HEADING);
    });

    test("Claude emits the manifest-driven section index", () => {
        const output = renderTemplate(TMPL, "ship", getHostConfig("claude"));
        expect(output).toContain("## Section index");
        expect(output).toContain("| running the test suites (Steps 4-5) | `sections/tests.md` |");
    });

    test("Codex inlines the section and resolves nested placeholders", () => {
        const output = renderTemplate(TMPL, "ship", getHostConfig("codex"));
        expect(output).toContain(HEADING);
        expect(output).not.toContain(POINTER);
        expect(output).toContain("## Test Failure Ownership Triage");
        expect(output).not.toContain("{{TEST_FAILURE_TRIAGE}}");
    });

    test("Codex omits the redundant section index", () => {
        const output = renderTemplate(TMPL, "ship", getHostConfig("codex"));
        expect(output).not.toContain("## Section index");
    });

    test("rejects an unknown section id during generation", () => {
        const invalid = TMPL.replace("{{SECTION:tests}}", "{{SECTION:nope}}");
        expect(() => renderTemplate(invalid, "ship", getHostConfig("claude")))
            .toThrow(/no section "nope"/);
    });

    test("rejects SECTION when the Skill has no manifest", () => {
        expect(() => renderTemplate(
            "---\npreamble-tier: 2\n---\n{{SECTION:x}}",
            "learn",
            getHostConfig("claude"),
        )).toThrow(/section manifest .*[/\\]skills[/\\]learn[/\\]sections[/\\]manifest\.json: ENOENT/);
    });

    test("preserves existing parameterless placeholders", () => {
        const output = renderTemplate(
            "---\npreamble-tier: 2\n---\n{{TEST_FAILURE_TRIAGE}}",
            "ship",
            getHostConfig("claude"),
        );
        expect(output).toContain("## Test Failure Ownership Triage");
        expect(output).not.toContain("{{");
    });
});
