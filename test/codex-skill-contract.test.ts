/**
 * @fileoverview 核对 Codex 三种模式的分段、公共接线和结果使用规则
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "../skills/codex");
const modes = ["review-mode", "challenge-mode", "consult-mode"];
const source = readFileSync(join(ROOT, "SKILL.md.tmpl"), "utf8");
const manifest = JSON.parse(readFileSync(join(ROOT, "sections/manifest.json"), "utf8"));

test("Codex connects the existing generators once in the contracted order", () => {
    expect([...source.matchAll(/\{\{(\w+)(?::([\w-]+))?\}\}/g)].map((match) => match[0])).toEqual([
        "{{PREAMBLE}}", "{{BASE_BRANCH_DETECT}}", "{{SECTION_INDEX:codex}}",
        "{{PLAN_SELECTION_POLICY:skip}}", "{{SECTION:review-mode}}", "{{SECTION:challenge-mode}}",
        "{{SECTION:consult-mode}}", "{{PLAN_FILE_REVIEW_REPORT}}", "{{EXIT_PLAN_MODE_GATE}}",
    ]);
    expect(source).toContain("preamble-tier: 2");
    expect(manifest.sections.map((section: {id: string; file: string}) => [section.id, section.file]))
        .toEqual(modes.map((mode) => [mode, `${mode}.md`]));
});

for (const suffix of [".tmpl", ""]) {
    const entry = readFileSync(join(ROOT, `SKILL.md${suffix}`), "utf8").replace(/\s+/g, " ");
    const [review, challenge, consult] = modes.map((mode) =>
        readFileSync(join(ROOT, `sections/${mode}.md${suffix}`), "utf8").replace(/\s+/g, " "),
    ) as [string, string, string];
    describe(`Codex ${suffix ? "source" : "generated"} contract`, () => {
        test("keeps explicit entry, scope selection and one loaded mode", () => {
            expect(entry).toContain("This entry is Claude Code only. Stop in another host");
            expect(entry).toContain("A Plan, CASE, design, QA, or prior review is not a prerequisite");
            expect(entry).toContain("A canceled, pending, or unavailable choice does not authorize a business call");
            expect(entry).toContain("Read the complete selected mode section before acting; do not load the other two");
        });
        test("keeps bounded model recovery and real timeout handling", () => {
            expect(entry).toContain("explicit model, repeat the probe once, then retry the selected mode once");
            expect(entry).toContain("Stop if no business attempt occurred; otherwise finish the actual mode's failure");
            expect(entry).toContain("use its tracked background task capability, not an oversized timeout parameter");
            expect(entry).toContain("Early signal termination is not timeout");
        });
        test("displays full results before recording and separates failure from success", () => {
            expect(entry).toContain("Then display the complete agent_text verbatim");
            expect(entry).toContain("missing usage alone is not proof of a broken stream");
            expect(entry).toContain("On any non-success with text, label it partial and show it in full");
            expect(entry).toContain("After the mode's display, recommendation, and applicable comparison, Review writes");
            expect(entry).toContain("no advisory, no Plan report, no dependent exit");
            expect(entry).toContain("skip Plan writes and the dependent exit checks");
            expect(entry).toContain("Review FAIL means issues_found, including a valid zero-findings verification failure");
        });
        test("native and custom Review retain distinct scope and prompt rules", () => {
            expect(review).toContain("Native --base uses the merge base and can include tracked working-tree changes");
            expect(review).toContain("Native scope accepts no prompt, including no `-` positional");
            expect(review).toContain("committed changes only, unlike native --base");
            expect(review).toContain("CODEX_TIMEOUT_MS=330000");
            expect(review).toContain("Only complete successful output with P2 and no P0/P1 can PASS");
        });
        test("Challenge and Consult keep mode-specific boundaries and recording limits", () => {
            expect(challenge).toContain("Build one prompt beginning with the full filesystem boundary");
            expect(challenge).toContain("end without an advisory record or Plan report");
            expect(consult).toContain("Every new and resumed prompt starts with the FULL filesystem boundary");
            expect(consult).toContain("BEFORE either a new or resumed call");
            expect(consult).toContain("New sessions embed the full snapshot body");
            expect(consult).toContain("Report the actual error and preserve the pointer");
            expect(consult).toContain("explicitly requested a new consultation");
            expect(consult).toContain("CODEX_SAVE_SESSION=0");
            expect(consult).toContain("stop only the dependent resume steps");
            expect(consult).toContain("Only a complete successful explicit Consult with a real valid UUID");
            expect(consult).toContain("without advisory or report publication");
        });
    });
}
