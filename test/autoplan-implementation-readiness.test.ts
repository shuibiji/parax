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
        const design = doc.slice(positions[1], positions[2]);
        expect(design).toContain("complete-list writer and strict readback on this same `PLAN_TEMP`");
        expect(design).toContain("do not require or manufacture a design-run marker");
        expect(design).toContain("DESIGN_REVIEW_TASKS_INPUT=none");
        expect(doc.slice(positions[2], positions[3])).toContain("actual same-path file through Case's writer");
        expect(doc.slice(positions[3], positions[4])).toContain("complete exact CASE delivered above");
        expect(doc.slice(positions[10])).toContain("Recommend implementation using the published artifacts");
    });
}
