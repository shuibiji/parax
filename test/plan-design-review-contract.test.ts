/**
 * @fileoverview 验证独立设计评审六阶段与共享生成器的接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
const ROOT = join(import.meta.dir, "..");
const template = readFileSync(join(ROOT, "skills/plan-design-review/SKILL.md.tmpl"), "utf8");
const section = readFileSync(join(ROOT, "skills/plan-design-review/sections/review-sections.md.tmpl"), "utf8");
/**
 * 按首次出现位置核对各步骤顺序
 * @param text 待核对正文
 * @param steps 有序步骤
 */
function expectOrder(text: string, steps: string[]): void {
    let previous = -1;
    for (const step of steps) {
        const current = text.indexOf(step);
        expect(current, `missing or misplaced step: ${step}`).toBeGreaterThan(previous);
        previous = current;
    }
}

describe("standalone plan design review contract", () => {
    test("pins the complete entry metadata and optional Claude tool", () => {
        const match = /^---\n([\s\S]*?)\n---/.exec(template);
        expect(match).not.toBeNull();
        expect(Bun.YAML.parse(match![1]!)).toEqual({
            name: "plan-design-review",
            description: "Reviews UI and UX decisions in an existing Plan and writes approved constraints\nback before implementation. Use before code; audit a running page with design-review.\n",
            "allowed-tools": ["Bash", "Read", "Glob", "Grep", "Write", "Agent", "AskUserQuestion"],
            when_to_use: "Use when the user wants a focused pre-implementation review of UI, UX, interaction,\nor visual decisions in an existing Plan.\n",
            "preamble-tier": 2,
            metadata: {version: "1.0.0"},
        });
    });

    test("renders the design rules and all seven numbered litmus checks", () => {
        const rendered = renderTemplate(template, "plan-design-review");
        expectOrder(rendered, ["### Core Design Principles", "### Review Reasoning Rules", "### User Behavior Rules",
            "### Page Type Rules", "### Hard Rejections", "### Seven Litmus Checks", "### AI Slop Blacklist", "### Priority Under Context Pressure"]);
        const checks = rendered.split("### Seven Litmus Checks")[1]!.split("###")[0]!;
        expect(checks.match(/^\d\. /gm)).toEqual(["1. ", "2. ", "3. ", "4. ", "5. ", "6. ", "7. "]);
        expect(checks).toContain("7. Feels premium without decorative shadows");
    });

    test("uses scoped audit evidence before asking for focus", () => {
        expectOrder(template.slice(template.indexOf("### Pre-review System Audit")), ["### Pre-review System Audit", "{{TODOS_POLICY:read}}", "{{DESIGN_SYSTEM_POLICY:consumer}}",
            'parax-review-log.ts" read', "---HEAD---", "PLAN_BASENAME", "design-outside-voices", "autoplan-voices",
            "### UI Scope Gate", "Initial Design Rating", "DESIGN.md Status", "Existing Design Leverage", "Review Targets", "Focus Areas", "### Focus Confirmation", "AskUserQuestion:", "STOP", "## Phase 3:"]);
    });

    test("keeps score fields, optional visual examples and downstream handoff", () => {
        expect(section).toContain("${TMPDIR:-/tmp}/parax-ideal-<dimension>.png");
        const summary = section.split("### Completion Summary")[1]!.split("{{PARAX_REVIEW_LOG}}")[0]!;
        expectOrder(summary, ["TODO proposed / saved / pending exit / failed / unconfirmed / built / skipped", "`initial_score`", "`overall_score`", "`decisions_made`", "`unresolved`"]);
        const handoff = section.split("### Handoff")[1]!;
        expect(handoff).toContain("If CASE is absent or affected behavior changed and the user has not skipped it, offer optional `/parax:plan-case-review` before engineering");
        for (const key of ["`PLAN_FILE`", "`skip_eng_review=false`", "/parax:plan-eng-review", "/parax:design-shotgun", "/parax:design-html", "/parax:plan-review"]) {
            expect(handoff).toContain(key);
        }
    });

    test("the generated continuation names the missing context status", () => {
        const main = readFileSync(join(ROOT, "skills/plan-design-review/SKILL.md"), "utf8");
        expect(main).toContain("\n## Same-run Continuation\n");
        expect(main.split("\n## Same-run Continuation\n")[1]).toContain("`NEEDS_CONTEXT`");
    });

    test("loads context before selecting and preparing the sole business revision", () => {
        expectOrder(template, ["{{BASE_BRANCH_DETECT}}", "{{PRIOR_DECISIONS}}", "{{CAPTURE_DECISIONS}}",
            "{{PLAN_SELECTION_POLICY:plan-design-review}}", 'parax-plan.ts" prepare-revision',
            'parax-plan.ts" read-revision', "{{TODOS_POLICY:read}}", "### UI Scope Gate"]);
        expect(template).toContain("PLAN_BODY");
        expect(template).toContain("This Plan has no UI scope. Plan Design Review is not applicable.");
    });

    test("managed no-UI exits reconcile approved references before returning without a phase", () => {
        const gate = template.split("### UI Scope Gate")[1]!.split("## Phase 2:")[0]!;
        expectOrder(gate, ["PLAN_SNAPSHOT.approvedMockups", "Managed single-stage", "replace-mockups", "Publish the Business Plan",
            "read-published", "{ui:false}", "without a phase batch or checkpoint"]);
        expect(gate).toContain("no changes");
        expectOrder(template, ["{{DESIGN_SHOTGUN_LOOP}}", "`reviewPath`", "release the slot", "`reviewLog`", "{{DESIGN_OUTSIDE_VOICES}}"]);
    });

    test("performs assessment and all visual choices before entering the review section", () => {
        expectOrder(template, ["## Phase 2: Design Assessment", "## Phase 3: Visual Mockups",
            "{{DESIGN_SETUP}}", "{{DESIGN_SHOTGUN_LOOP}}", "{{DESIGN_OUTSIDE_VOICES}}", "{{ANTI_SHORTCUT}}", "{{PRIOR_LEARNINGS}}", "{{SECTION:review-sections}}"]);
    });

    test("executes seven passes with finding decisions before the single post-pass", () => {
        expectOrder(section, ["## Phase 4: Technical Design Review", "### Pass 1: Information Architecture",
            "### Pass 2: Interaction State Coverage", "### Pass 3: User Journey and Emotional Arc",
            "### Pass 4: AI Slop Risk", "### Pass 5: Design System Alignment",
            "### Pass 6: Responsive and Accessibility", "### Pass 7: Unresolved Design Decisions",
            "### Post-pass Mockup Update", "## Phase 5: Finalize and Publish"]);
        for (const value of ["Apply to this Plan", "Defer", "Keep current behavior", "Add to TODOS.md", "Skip", "Build in the current Plan"]) {
            expect(section.slice(0, section.indexOf("### Pass 1:"))).toContain(value);
        }
        expect(section).toContain("quick check");
        expect(section).toContain("screens, states, production files, and Plan fields");
    });

    test("stages the current review's task replacement, including zero tasks", () => {
        const tasks = section.split("### Stage Implementation Tasks")[1]!.split("### Publish the Business Plan")[0]!;
        expectOrder(tasks, ["`Implementation Tasks`", "zero-task input", "{{TASKS_SECTION_EMIT:plan-design-review}}", "`DESIGN_REVIEW_TASKS_INPUT`"]);
    });

    test("publishes Plan before tasks and TODOs and freezes completion before logging", () => {
        expectOrder(section, ["## Phase 5: Finalize and Publish", "replace-mockups", "{{TASKS_SECTION_EMIT:plan-design-review}}",
            'parax-plan.ts" publish-revision', 'parax-plan.ts" read-published',
            "{{PHASE_TASKS_PUBLISH:plan-design-review}}", "{{TODOS_POLICY:add}}",
            "## Phase 6: Completion and Handoff", "{{PARAX_REVIEW_LOG}}",
            "{{REVIEW_DASHBOARD}}", "{{PLAN_FILE_REVIEW_REPORT}}", "{{CAPTURE_LEARNINGS}}", "### Handoff"]);
        expectOrder(template, ["{{SECTION:review-sections}}", "## Section self-check", "{{EXIT_PLAN_MODE_GATE}}", "After the gate and actual exit", "retained Add input"]);
    });

    test("merges complete mockup lists and retains existing constraints for Notes-only changes", () => {
        for (const text of ["PLAN_SNAPSHOT.approvedMockups", '"mockups"', '"screen"', '"path"', '"direction"', '"notes"',
            "Screen/Section | Mockup Path | Direction | Notes", "replace-mockups", "Keep current mockups"]) {
            expect(section).toContain(text);
        }
        expect(section).toContain("complete final list");
        expect(section).toContain("without repeating approval");
    });

    test("selects one approved group per original screen before outside checks", () => {
        expectOrder(template, ["{{DESIGN_SHOTGUN_LOOP}}", "strict approval receipt", "same feedback conversation", "original screen name", "{{DESIGN_OUTSIDE_VOICES}}"]);
        expect(section).toContain("only the final selected group under the original screen name");
    });

    test("handles individual TODO outcomes independently of publication and exit", () => {
        expectOrder(section, ["{{PHASE_TASKS_PUBLISH:plan-design-review}}", "root `TODOS.md` is not yet written", "Pending TODOs are not exit conditions", "{{TODOS_POLICY:add}}", "individual failed or unconfirmed save", "TODO proposed / saved / pending exit / failed / unconfirmed", "{{PARAX_REVIEW_LOG}}", "{{REVIEW_DASHBOARD}}", "{{PLAN_FILE_REVIEW_REPORT}}"]);
    });

    test.each(["claude", "codex"])("expands the production main and section for %s", (hostName) => {
        const host = getHostConfig(hostName);
        const main = renderTemplate(template, "plan-design-review", host);
        const body = hostName === "claude" ? renderTemplate(section, "plan-design-review", host) : main;
        expect(main).not.toContain("{{");
        expect(body).not.toContain("{{");
        expect(body).toContain("write-plan-design-review");
        expect(body).toContain("REPORT_PLAN_TEMP");
        expect(body).toContain("exact `PLAN_FILE` reference for the published Plan");

        const gateStart = main.indexOf("### UI Scope Gate");
        const gateEnd = main.indexOf("## Phase 2: Design Assessment");
        expect(gateStart).toBeGreaterThanOrEqual(0);
        expect(gateEnd).toBeGreaterThan(gateStart);
        const gate = main.slice(gateStart, gateEnd);
        expect(main).toContain("Start at the system audit; skip standalone context, selection, and preparation");
        expect(gate).toContain("Do not publish conflicting references or pass them to Case as synchronized");
        expect(gate).toContain("leave the shared draft intact, return `designReview=null` and `DESIGN_REVIEW_TASKS_INPUT=none` plus actual reference changes");
        expect(main).toContain("### PDR Inside Autoplan\n\nReuse the parent's retained `external_reviews` switch and probe result, including `REVIEW_AGENT`");
        expect(main).toContain("if undecided, settle only that choice in the same feedback conversation (inline: parent Taste)");

        const start = body.indexOf("### Stage Implementation Tasks");
        const end = body.indexOf("### Publish the Business Plan", start);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        const staged = body.slice(start, end).replace(/\s+/g, " ");
        expect(staged).toContain("`status`, `unresolved`, `issuesFound`, `visualStatus` and the selected image evidence to the parent for its final gate");
        expect(staged).toContain("`status`: `clean` or `issues_found`;");
        expect(staged).toContain("`visualStatus`: `pass`, `fail`, `unchecked` or `unavailable`");
        expect(staged).toContain("`unresolved <= issuesFound`");
        expect(staged).toContain("`clean` requires zero unresolved decisions; `fail` requires `issues_found`");
        expect(staged).toContain("Return the actual outside-check source, including `unavailable`");
        expect(staged).toContain("Do not perform the standalone publication or closing steps below.");
        expect(staged).not.toContain("publish-revision");
        if (hostName === "claude") {
            expect(main).toContain("sections/review-sections.md");
        } else {
            expect(main).toContain("## Phase 4: Technical Design Review");
        }
    });
});
