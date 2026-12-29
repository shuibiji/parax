/**
 * @fileoverview 核对 Autoplan 最终批准、原方向保护和中断出口
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

for (const [host, path] of [
    ["Claude", join(import.meta.dir, "../skills/autoplan/SKILL.md")],
    ["Codex", codexSkillPath("autoplan")],
] as const) {
    const doc = readFileSync(path, "utf8");
    const gate = doc.slice(doc.indexOf("## Phase 4 — Final Approval Gate"), doc.indexOf("### 4.1 Publish phase tasks"));

    test(`${host} queues disputed premises and direction changes without a mid-run stop`, () => {
        expect(doc).toContain("One final business approval gate");
        expect(doc).toContain("Ask permission at the first applicable external search");
        expect(doc).toContain("Choices that change the user's direction stay proposals until explicitly accepted");
        expect(doc).not.toMatch(/(?<!#)## Decision Audit Trail/);
        expect(doc).toContain("In `planBase.reviewerConcerns`, preserve previous concerns and append to `### Decision Audit Trail`");
        expect(doc).toContain("# | Phase | Decision | Classification | Principle | Rationale | Rejected");
        expect(doc).not.toContain("present the premises to the user for confirmation");
    });

    test(`${host} distinguishes revised content, unanswered questions and rejection from acceptance`, () => {
        expect(gate.match(/^- \*\*([A-E]2?)\)/gm)).toEqual(["- **A)", "- **B)", "- **B2)", "- **C)", "- **D)", "- **E)"]);
        expect(gate).toContain("re-present the updated version and wait for explicit acceptance");
        expect(gate).toContain("a challenge answer is not final approval");
        expect(gate).toContain("Leave the formal Plan, phase task batches and final ledger unchanged");
        expect(gate).toContain("preserve the actual saved CASE, images, checklist, history and restore point");
        expect(gate).toContain("three revision cycles");
        expect(doc).toContain("at most two attempts to complete missing review outputs");
        expect(doc).toContain("Explicit approval may retain unresolved findings");
    });
}
