/**
 * @fileoverview 验证 SECTION 分段在不同宿主中的指针和内联行为
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products";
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

    test.each(["codex", "agy"])("%s inlines the section and resolves nested placeholders", (host) => {
        const output = renderTemplate(TMPL, "ship", getHostConfig(host));
        expect(output).toContain(HEADING);
        expect(output).not.toContain(POINTER);
        expect(output).toContain("## Test Failure Ownership Triage");
        expect(output).not.toContain("{{TEST_FAILURE_TRIAGE}}");
    });

    test.each(["codex", "agy"])("%s omits the redundant section index", (host) => {
        const output = renderTemplate(TMPL, "ship", getHostConfig(host));
        expect(output).not.toContain("## Section index");
    });

    test("Ship products use the host commit trailer, an unsigned PR body and the same post-ledger check", () => {
        const dir = join(import.meta.dir, "../skills/ship");
        const closeouts = ["claude", "codex", "agy"].map((host) => {
            const cli = host === "claude";
            const skill = host === "agy" ? agySkillText("ship")
                : readFileSync(cli ? join(dir, "SKILL.md") : codexSkillPath("ship"), "utf8");
            const commit = skill.match(/^## Step 15:[\s\S]*?(?=^## Step 16:)/m)?.[0];
            const messages = [...(commit ?? "").matchAll(/^git commit --only -m "\$\(cat <<'EOF'\n([\s\S]*?)\nEOF$/gm)];
            expect(messages, host).toHaveLength(1);
            const message = messages[0]?.[1];
            expect(message?.split("\n").at(-1), host).toBe(getHostConfig(host).coAuthorTrailer!);

            const ledger = skill.indexOf("## Step 20:");
            const trigger = cli ? "**STOP.** Before creating or updating the PR/MR (Step 19), Read" : "## Step 19: Create PR/MR";
            const step17 = skill.indexOf("## Step 17:");
            const start = skill.indexOf(trigger, step17);
            expect(step17, host).toBeGreaterThanOrEqual(0);
            expect(start, host).toBeGreaterThan(step17);
            expect(ledger, host).toBeGreaterThan(start);
            const section = skill.slice(start, ledger);
            if (cli) {
                expect(section).toContain("/skills/ship/sections/pr-body.md` and execute it");
            }
            const pr = cli ? readFileSync(join(dir, "sections/pr-body.md"), "utf8") : section;
            expect(pr, host).toContain("## Test plan");
            expect(pr, host).not.toMatch(/Generated with|Co-Authored-By:/i);

            const check = skill.indexOf("## Section self-check", ledger);
            expect(check, host).toBeGreaterThan(ledger);
            expect(skill.slice(ledger, check), host).toContain("`ledgerPath/records`");
            const end = skill.indexOf("\n---", check);
            expect(end, host).toBeGreaterThan(check);
            return skill.slice(check, end);
        });
        expect(closeouts[1]).toBe(closeouts[0]);
        expect(closeouts[2]).toBe(closeouts[0]);
        expect(closeouts[1]).not.toMatch(/Section index|issued a Read/i);
        expect(closeouts[1]).toContain("full section provided there");
        expect(closeouts[1]).toContain("first unfinished action without repeating completed work");
        expect(closeouts[1]).toContain("`parax-version-bump`");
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
        )).toThrow(/ENOENT.*[/\\]skills[/\\]learn[/\\]sections[/\\]manifest\.json/);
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
