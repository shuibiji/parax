/**
 * @fileoverview 核对 Autoplan 四阶段顺序及交给实施的正式产物
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

/**
 * 按起止标题截取指定步骤
 * @param text 宿主产物正文
 * @param heading 起始标题
 * @param next 结束标题
 */
function section(text: string, heading: string, next: string): string {
    const start = text.lastIndexOf(heading);
    const end = text.indexOf(next, start + heading.length);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    return text.slice(start, end);
}

test.each(["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"])("%s publishes its own managed stage", skill => {
    const source = readFileSync(join(import.meta.dir, "../skills", skill, "SKILL.md.tmpl"), "utf8");
    const stage = source.split("\n\n").find(part => part.startsWith("**Managed single-stage (`auto` / `autopilot`):**"));
    expect(stage).toContain("read the assigned formal Plan directly and run all stage checks");
    expect(stage).toContain("routine in-scope choices under `auto_policy` and record the reasons");
    expect(stage).toContain("return to the parent for scope drift, missing permission or personal risk acceptance");
    expect(stage).toContain("never sign for the user");
    expect(stage).toContain("Plan revision, phase tasks and review record");
    expect(stage).toContain('`parax-review-log.ts write` for the main row (`via: "autoplan"`');
    if (skill === "plan-review" || skill === "plan-design-review") {
        expect(stage).toContain("one flat JSON object");
        expect(stage).toContain(`type: "${skill}"`);
        expect(stage).toContain("`plan` set to the Plan basename, `status`");
    }
    expect(stage).toContain("return the publication receipt");
});

test("autopilot handles routine Plan choices before manual gates and returns the actual publication", () => {
    const plan = readFileSync(codexSkillPath("plan"), "utf8");
    const entry = section(plan, "\n# Plan\n", "## Phase 1:");
    expect(entry).toMatch(/`autopilot`[\s\S]+`auto_policy`[\s\S]+`events`/);
    expect(entry).toMatch(/missing permission[\s\S]+risk acceptance[\s\S]+never sign/i);
    expect(plan).toMatch(/PREMISES:[\s\S]*`autopilot`[\s\S]*plain text to confirm/);
    expect(plan).toMatch(/`reviewPath`[\s\S]+release the slot[\s\S]+`reviewLog`[\s\S]+## Phase 4:/);
    expect(plan).toMatch(/RECOMMENDATION: Choose \[X\][\s\S]+`auto_policy`[\s\S]+until the user chooses/);
    expect(plan).toMatch(/## Phase 5:[\s\S]+`planPath`[\s\S]+`change.ui`[\s\S]+skip Phase 6/i);
});

test.each([
    ["plan-review", "### Implementation Alternatives", "## Phase 3:", "### Next review choice"],
    ["plan-design-review", "### Focus Confirmation", "## Phase 3:", "### Handoff"],
    ["plan-case-review", "### Decide each finding", "### Final consistency", "### Handoff"],
] as const)("%s leaves the next assignment to the parent", (skill, choice, end, handoff) => {
    const body = readFileSync(codexSkillPath(skill), "utf8");
    expect(section(body, choice, end)).toContain("`auto_policy`");
    expect(section(body, handoff, "\n##")).toMatch(/Managed single-stage[\s\S]+return[\s\S]+parent/);
});

test("managed reviews keep requirements and CASE even for small fixes", () => {
    const source = readFileSync(join(import.meta.dir, "../skills/autoplan/SKILL.md.tmpl"), "utf8");
    const {"allowed-tools": tools} = Bun.YAML.parse(source.split("---")[1]!) as {"allowed-tools": string[]};
    expect(tools).toContain("Write");
    expect(tools).not.toContain("Edit");
    expect(source).toContain("`auto` or `autopilot` only, follow the parent's selected phases and gates in this order: "
        + "`plan-review`, `plan-design-review` for UI or existing `approvedMockups`, `plan-case-review`, then `plan-eng-review`");
    expect(source).toContain("Always run requirements, Case and Engineering");
});

for (const [host, doc] of [
    ["Claude", readFileSync(join(import.meta.dir, "../skills/autoplan/SKILL.md"), "utf8")],
    ["Codex", readFileSync(codexSkillPath("autoplan"), "utf8")],
    ["AGY", agySkillText("autoplan")],
] as const) {
    test(`${host} hands off the reviewed CASE before engineering and the report before implementation`, () => {
        const steps = ["## Phase 1 — plan-review", "## Phase 2 — plan-design-review", "## Phase 2.5 — plan-case-review", "## Phase 3 — plan-eng-review", "## Pre-Gate Verification", "## Phase 4 — Final Approval Gate", "### 4.1 Publish phase tasks", "### 4.2 Publish the reviewed Plan", "### 4.4 Record real phase results", "### 4.5 Display and publish the same report", "## Next Steps"];
        const positions = steps.map(step => doc.indexOf(step));
        expect(positions).not.toContain(-1);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        const preflight = doc.slice(doc.indexOf("## Phase 0.5"), positions[0]);
        expect(preflight).toContain(`as \`REVIEW_AGENT\` (codex, claude, agy, excluding ${host.toLowerCase()})`);
        expect(preflight).toContain("including the existing Design Runtime entry's Autoplan branch");
        expect(preflight).toContain(`preceding requirement findings only to the contextual external reviewer through that design entry`);
        expect(preflight).not.toContain("Design Runtime provides no external design review on this host");
        const design = doc.slice(positions[1], positions[2]);
        expect(design).toContain("complete-list writer and strict readback on this same `PLAN_TEMP`");
        expect(design).toContain("do not require or manufacture a design-run marker");
        expect(design).toContain("DESIGN_REVIEW_TASKS_INPUT=none");
        expect(design).toContain("For a cancelled target, read `review-sections.md` in full");
        expect(design).toContain("Execute only the Phase 1 route, **Merge Approved Mockups**");
        expect(design).toContain("Skip Phases 4 through 6 of the Section. With no reference change, skip the entire Section");
        expect(design).toContain("run the Design Runtime Autoplan outside review once on every host, using parent preflight and preceding requirement findings");
        expect(design).not.toContain("without a separate design outside review");
        const casePhase = doc.slice(positions[2], positions[3]);
        expect(casePhase).toContain("including unchanged text staged as `CASE_INPUT`");
        expect(casePhase).toContain("Reread the same record with `readPlanCase` and compare the returned body");
        expect(doc.slice(positions[3], positions[4])).toContain("complete exact CASE delivered above");
        expect(doc).toContain("read the CASE back with `readPlanCase` before Engineering");
        expect(doc.slice(positions[10])).toContain("Recommend implementation using the published artifacts");
    });
}
