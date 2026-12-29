/**
 * @fileoverview 验证主工作流有无计划时的分流和证据时序
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取 Skill 生成正文并合并换行
 * @param name Skill 名称
 */
function skill(name: string): string {
    return readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8").replace(/\s+/g, " ").replace(/`|\*\*/g, "");
}

describe("no-plan routing", () => {
    for (const name of ["autoplan", "plan-case-review", "plan-eng-review"]) {
        test(`${name} offers to run Plan or stop`, () => {
            const text = readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8").replace(/`|\*\*/g, "");
            const [selection, rest] = text.split(/^## Prerequisite Skill Offer$/m);
            expect(selection).toContain("NO_PLAN → go to the Prerequisite Skill Offer");
            const offer = rest!.split(/^## /m)[0]!;
            const a = offer.indexOf("If they choose A:");
            const b = offer.indexOf("If they choose B:");
            expect(a).toBeGreaterThan(0);
            expect(b).toBeGreaterThan(a);
            expect(offer.slice(0, a)).toMatch(/A\) Run \/parax:plan now[\s\S]+B\) Stop for now/);
            const run = offer.slice(a, b);
            expect(run).toContain("Do not re-run default selection or list other Plans.");
            expect(run).toContain("read-published against that same PLAN_FILE");
            const stop = offer.slice(b);
            expect(stop).toStartWith("If they choose B: stop cleanly.");
            expect(stop).toContain("Do not re-offer later in the session.");
        });
    }

    for (const [name, title] of [["plan-review", "Plan Review"], ["plan-design-review", "Plan Design Review"]] as const) {
        test(`${name} stops and recommends Plan without choosing a substitute`, () => {
            expect(skill(name)).toContain(`NO_PLAN → STOP, report that standalone ${title} requires one existing formal Plan, and recommend /parax:plan`);
        });
    }

    test("implement retains its selected Plan, otherwise reuses or asks for the mode", () => {
        const text = skill("implement");
        expect(text).toContain("NO_PLAN → continue to the consumer's explicit no-plan mode fork; do not assume a mode");
        expect(text).toContain("Pipeline: keep the exact PLAN_FILE and complete PLAN_SNAPSHOT");
        expect(text).toContain("A branch switch never selects a different Plan.");
        expect(text).toMatch(/Standalone: with no selected Plan, use the user's existing choice\. If none, ask whether to run \/(?:parax:)?plan first \(end this invocation\) or implement the direct request now/);
        expect(text).toContain("Without a decision, wait or report BLOCKED");
        expect(text).toContain("Standalone skips the Plan, engineering and CASE checks, and uses classic TDD without creating any of those inputs");
    });

    test("review audits the standalone requirement against the diff without Plan clearance", () => {
        const text = skill("review");
        expect(text).toContain("NO_PLAN → continue in standalone mode; no plan-scoped checks apply");
        expect(text).toContain("In standalone mode review the actual requirement against the diff, with no Plan clearance.");
        expect(text).toContain('plan:"none" grants no Plan clearance.');
    });

    test("ship freezes the selected mode and records none for a standalone Plan", () => {
        const text = skill("ship");
        expect(text).toContain("NO_PLAN → continue in standalone mode; no plan-scoped checks apply");
        expect(text).toContain("Pipeline: SHIP_MODE=pipeline, PLAN_PATH is the selected parax-plan://<slug>/<plan_key> reference from PLAN_FILE, PLAN_BASE is its plan key.");
        expect(text).toContain("Standalone: no Plan was selected. Set SHIP_MODE=standalone, leave PLAN_PATH empty and set PLAN_BASE=none.");
        expect(text).toContain('plan is the located plan\'s basename (pipeline mode) or "none" (standalone)');
    });
});

test("every preamble consumer invokes the session startup command", () => {
    const consumers = [...new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})]
        .filter((rel) => /^preamble-tier:\s*\d+/m.test(readFileSync(join(ROOT, rel), "utf8")))
        .map((rel) => rel.split("/")[1]!);
    expect(consumers).toHaveLength(21);
    expect(consumers).toContain("plan-design-review");
    expect(consumers).toContain("case-review");
    for (const name of consumers) {
        expect(skill(name), name).toContain('parax-preamble-start.ts" --host claude');
    }
});

describe("pipeline evidence", () => {
    test("engineering uses current substance and an explicit run decision for missing evidence", () => {
        const text = skill("implement");
        expect(text).toContain("latest record per type in the last seven days with plan equal to the exact Plan basename");
        expect(text).toContain("issues_open: stop production writes");
        expect(text).toContain("git rev-list --count <record-commit>..HEAD and the actual substance against the current requirement");
        expect(text).toContain("neither an absent heading nor a newer direction-review timestamp establishes when the Plan changed");
        expect(text).toContain("Honor the user's previous choice or ask whether to run engineering review first or explicitly continue for this run");
        expect(text).toContain("current-run continuation retains the limitation in the handoff without writing a false pass");
    });

    test("CASE absence, read errors, validation failures and same-path changes have separate exits", () => {
        const text = skill("implement");
        expect(text).toContain("On a reader error (wrong link, missing linked record, unreadable CASE), report the original diagnostic and stop dependent implementation. Do not substitute another record or treat the error as absence.");
        expect(text).toContain("null means both CASE record and link are absent. If the user already chose Case first");
        expect(text).toContain("with implementation authorized and engineering and other prerequisites satisfied, use classic TDD against the full Plan without asking");
        expect(text).toContain("Require exit 0 and VALID_CASE");
        expect(text).toContain("Compare the complete CASE with the complete Plan");
        expect(text).toContain("A validation failure, conflict or unavailable required interface stops affected work");
        expect(text).toContain("repeat the full read and validation even with unchanged Plan/report/link, then recheck affected assertions and engineering conclusions");
    });

    test("plan-case-review accepts a Plan without an engineering review", () => {
        expect(skill("plan-case-review")).toContain("A missing engineering review is normal.");
    });

    test("no-UI skips visual review and records only applicable reference changes", () => {
        const design = skill("plan-design-review");
        expect(design).toContain("return designReview=null and DESIGN_REVIEW_TASKS_INPUT=none plus actual reference changes");
        expect(design).toContain("All no-UI exits produce no visuals, scores, phase tasks (including zero tasks), TODOs, Review Log, Dashboard, or Review Report.");
    });

    test("Autoplan runs four phases in order and publishes only after approval", () => {
        const text = skill("autoplan");
        let previous = -1;
        for (const heading of ["## Phase 1 — plan-review", "## Phase 2 — plan-design-review", "## Phase 2.5 — plan-case-review", "## Phase 3 — plan-eng-review", "## Phase 4 — Final Approval Gate", "### 4.1 Publish phase tasks (A or explicitly accepted B only)"]) {
            const index = text.indexOf(heading);
            expect(index, heading).toBeGreaterThan(previous);
            previous = index;
        }
        expect(text).toContain("Phase 2 skipped — no UI scope; no design review record.");
        expect(text).toContain("E) Reject — end this run. Leave the formal Plan, phase task batches and final ledger unchanged.");
    });
});
