/**
 * @fileoverview 核对 Autoplan 四阶段顺序及交给实施的正式产物
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

for (const [host, path] of [
    ["Claude", join(import.meta.dir, "../skills/autoplan/SKILL.md")],
    ["Codex", codexSkillPath("autoplan")],
] as const) {
    test(`${host} hands off the reviewed CASE before engineering and the report before implementation`, () => {
        const doc = readFileSync(path, "utf8");
        const steps = ["## Phase 1 — plan-review", "## Phase 2 — plan-design-review", "## Phase 2.5 — plan-case-review", "## Phase 3 — plan-eng-review", "## Pre-Gate Verification", "## Phase 4 — Final Approval Gate", "### 4.1 Publish phase tasks", "### 4.2 Publish the reviewed Plan", "### 4.4 Record real phase results", "### 4.5 Display and publish the same report", "## Next Steps"];
        const positions = steps.map(step => doc.indexOf(step));
        expect(positions).not.toContain(-1);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        const preflight = doc.slice(doc.indexOf("## Phase 0.5"), positions[0]);
        if (host === "Codex") {
            expect(preflight).toContain("Design Runtime provides no external design review on this host");
            expect(preflight).not.toContain("through that design entry");
        } else {
            expect(preflight).toContain("through that design entry");
        }
        const design = doc.slice(positions[1], positions[2]);
        expect(design).toContain("complete-list writer and strict readback on this same `PLAN_TEMP`");
        expect(design).toContain("do not require or manufacture a design-run marker");
        expect(design).toContain("DESIGN_REVIEW_TASKS_INPUT=none");
        expect(design).toContain("For a cancelled target, read `review-sections.md` in full");
        expect(design).toContain("Execute only the Phase 1 route, **Merge Approved Mockups**");
        expect(design).toContain("Skip Phases 4 through 6 of the Section. With no reference change, skip the entire Section");
        expect(design).toContain(host === "Claude" ? "Claude runs the Design Runtime Autoplan outside review once"
            : "Codex proceeds directly to the seven checks without a separate design outside review");
        const casePhase = doc.slice(positions[2], positions[3]);
        expect(casePhase).toContain("including unchanged text with the original CASE path as input");
        expect(casePhase).toContain("Reread and recheck the actual same-path file against the returned body");
        expect(doc.slice(positions[3], positions[4])).toContain("complete exact CASE delivered above");
        expect(doc.slice(positions[10])).toContain("Recommend implementation using the published artifacts");
    });
}
