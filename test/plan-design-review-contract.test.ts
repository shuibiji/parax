/**
 * @fileoverview 验证独立设计评审六阶段与共享生成器的接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {RESOLVERS, type BuildContext} from "../scripts/resolvers";
import {genCaptureDecisions} from "../scripts/resolvers/gen-capture-decisions.ts";
import {genPriorDecisions} from "../scripts/resolvers/gen-prior-decisions.ts";

const ROOT = join(import.meta.dir, "..");
const template = readFileSync(join(ROOT, "skills/plan-design-review/SKILL.md.tmpl"), "utf8");
const section = readFileSync(join(ROOT, "skills/plan-design-review/sections/review-sections.md.tmpl"), "utf8");
const context: BuildContext = {
    skillName: "plan-design-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin/", explainLevel: "default", hostName: "claude",
};

/**
 * 核对各步骤均存在且只按给定顺序出现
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

/**
 * 调用实际注册的共享生成器
 * @param name 动态块名称
 * @param hostName 当前宿主
 */
function block(name: string, hostName = "claude"): string {
    expect(Object.hasOwn(RESOLVERS, name), `missing resolver: ${name}`).toBe(true);
    return RESOLVERS[name]!({...context, hostName});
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

    test.each([
        ["Core Design Principles", ["Empty states are features", "first, second, and third",
            "concrete typography, color, spacing, layout, and interactions", "Long names, zero results, network failures, first use, and repeat use",
            "Reject generic card grids", "Mobile is an intentional layout", "Keyboard, screen readers, contrast, and touch targets",
            "Remove elements that do not serve", "builds or damages user trust"]],
        ["Review Reasoning Rules", ["complete flows and relationships", "weak networks, one-handed use",
            "Ask what needs answering before judging", "only three elements", "color-vision differences, and RTL",
            "without calling attention to its design", "Trace judgments to specific rules",
            "first five seconds, first five minutes, and long-term experience", "Storyboard important flows"]],
        ["User Behavior Rules", ["self-evident", "Users scan rather than read", "first plausible option",
            "reuse the first method that worked", "brief, timely, and at the point of action", "Thinking matters more than click count",
            "Remove half the words", "familiar logo, navigation, search", "within two seconds", "without hover",
            "Clarity beats consistency", "navigation visible", "breadcrumbs for deep pages", "mark the current section",
            "Hidden prices or limits", "punitive formatting requirements", "irrelevant questions", "forced tours",
            "disclose limits, save steps, explain errors", "at least 44px"]],
        ["Page Type Rules", ["MARKETING/LANDING", "APP UI", "HYBRID", "promotional regions", "functional regions",
            "first viewport is one composition", "brand → headline → body → CTA", "gradient, image, or subtle pattern",
            "hero is full-bleed", "one supporting sentence, one CTA group, and one image", "No cards in the hero",
            "two or three motions", "default to one accent", "at most two typefaces", "dense but readable information",
            "Minimize chrome", "primary workspace, navigation, secondary context", "Cards must be interactions",
            "CSS variables for colors", "Inter, Roboto, Arial, or a system stack", "at least 16px", "at least 4.5:1",
            "labels remain visible", "visited from unvisited links", "heading visually closer"]],
        ["Hard Rejections", ["generic SaaS card-grid first screen", "beautiful imagery with weak identity",
            "strong headline without a clear action", "busy imagery behind text", "same mood or promotional claim",
            "carousel without a narrative purpose", "app UI that stacks cards"]],
        ["Seven Litmus Checks", ["1. Is the application, service, or screen purpose immediately recognizable?",
            "2. Is there one strong visual anchor?", "3. Can the page be understood by scanning headlines alone?",
            "4. Does each section have one job?", "5. Is every card necessary?",
            "6. Does motion improve hierarchy or atmosphere?", "7. Does the design still work without decorative shadows?"]],
        ["AI Slop Blacklist", ["purple or blue-purple gradient backgrounds", "symmetrical three-column features",
            "decorative colored-circle icons", "centered-everything layouts", "one large radius on every element",
            "blobs, floating circles, and wave SVGs", "emoji used as design elements", "colored left borders on cards",
            '"Welcome to"', '"Unlock the power of"', '"all-in-one solution"',
            "hero → three features → testimonial → pricing → CTA", "`system-ui`", "`-apple-system`"]],
        ["Priority Under Context Pressure", ["Still execute all seven passes", "Preserve UI scope, Design Assessment, visual choices, Interaction State Coverage, AI Slop Risk, Information Architecture, and User Journey first",
            "does not excuse skipping another pass"]],
    ] as const)("retains contracted %s literals in the owning rule section", (heading, literals) => {
        const marker = `### ${heading}\n`;
        const rendered = renderTemplate(template, "plan-design-review");
        expect(rendered.split(marker)).toHaveLength(2);
        const body = rendered.split(marker)[1]!.split(/^##? /m)[0]!.split(/^### /m)[0]!.replace(/\s+/g, " ");
        for (const literal of literals) {
            expect(body, `${heading}: missing ${literal}`).toContain(literal);
        }
    });

    test("retains audit sources before assessment and the focus confirmation gate", () => {
        const audit = template.slice(template.indexOf("### Pre-review System Audit"), template.indexOf("### UI Scope Gate")).replace(/\s+/g, " ");
        for (const literal of ["complete Plan snapshot", "diff against `BASE_BRANCH`", "latest fifteen relevant commits",
            "`CLAUDE.md`", "root `DESIGN.md` in full", "production files", "`content`, `open`, and `completed`",
            "Completed items are history", 'parax-review-log.ts read || exit $?', "`---HEAD---`",
            "exact `PLAN_BASENAME`", "within seven days", "A Ledger read error stops"]) {
            expect(audit).toContain(literal);
        }
        const assessment = template.slice(template.indexOf("## Phase 2:"), template.indexOf("## Phase 3:")).replace(/\s+/g, " ");
        expectOrder(assessment, ["Initial Design Rating", "DESIGN.md Status", "Existing Design Leverage",
            "Review Targets", "Focus Areas", "### Focus Confirmation", 'AskUserQuestion: "This Plan is {N}/10.',
            "STOP until this call returns the user's answer."]);
        expect(assessment).toContain("I recommend all seven checks.");
        expect(assessment).toContain("Use the shared question format for one tool call.");
        expect(assessment).toContain("Focus preferences change emphasis, not the requirement to execute all seven passes.");
        expect(assessment).toContain("If the tool is unavailable or fails, follow the shared fallback rules.");
    });

    test.each(["claude", "codex"])("retains partial-write warnings and temporary examples for %s", (hostName) => {
        const setup = block("DESIGN_SETUP", hostName).replace(/\s+/g, " ");
        for (const literal of ["Report changed paths and the first unfinished step on failure",
            "Later failure does not undo earlier successful images", "an existing reference to that path sees the new bytes",
            "not proof that old image bytes remain", "An older Board's embedded images do not establish the current disk contents",
            "A file left by an earlier call is not proof of this call's success", "offer regeneration",
            "A/B/C must all succeed and complete inspection before the Board",
            "explicit skipped warning in `issues`", "proves no image quality"]) {
            expect(setup).toContain(literal);
        }
        const visual = renderTemplate(template, "plan-design-review", getHostConfig(hostName))
            .split("## Phase 3: Visual Mockups")[1]!.split("### Design Outside Voices")[0]!.replace(/\s+/g, " ");
        for (const literal of ["below 7/10 and imagegen is available", "ask once",
            "${TMPDIR:-/tmp}/parax-ideal-<dimension>.png", "Read the actual image",
            "outside formal designs, approval, and Approved Mockups",
            "formal mockups still need their full A/B/C selection and approval"]) {
            expect(visual).toContain(literal);
        }
    });

    test("retains completion scores and exact-path Handoff before the exit checks", () => {
        const completion = section.slice(section.indexOf("### Completion Summary"), section.indexOf("{{PARAX_REVIEW_LOG}}")).replace(/\s+/g, " ");
        for (const literal of ["Freeze `initial_score`", "`overall_score`", "`decisions_made`", "`unresolved`",
            "all seven final pass scores are at least 8", "After implementation, run /parax:design-review for visual QA",
            "separate from Review Log's whole-Plan clean rule"]) {
            expect(completion).toContain(literal);
        }
        const handoff = section.slice(section.indexOf("### Handoff")).replace(/\s+/g, " ");
        for (const literal of ["exact absolute `PLAN_FILE` value for the published Plan",
            "published Plan, exact independent task path, approved mockup paths",
            "`skip_eng_review=false`", "/parax:plan-eng-review", "/parax:plan-case-review", "/parax:design-shotgun",
            "/parax:design-html", "/parax:design-review", "/parax:design-consultation",
            "ending this review here, always available", "without invoking another Skill",
            "Section self-check and Exit Plan Mode gate before ending"]) {
            expect(handoff).toContain(literal);
        }
    });

    test("loads context before selecting and preparing the sole business revision", () => {
        expectOrder(template, ["{{BASE_BRANCH_DETECT}}", "{{PRIOR_DECISIONS}}", "{{PRIOR_LEARNINGS}}",
            "{{PLAN_SELECTION_POLICY:plan-design-review}}", "parax-plan.ts prepare-revision",
            "parax-plan.ts read-revision", "{{TODOS_POLICY:read}}", "### UI Scope Gate"]);
        expect(block("PRIOR_DECISIONS")).toBe(genPriorDecisions());
        expect(block("PRIOR_DECISIONS")).toContain("parax-decision.ts recent");
        expect(template).toContain("PLAN_BODY");
        expect(template).toContain("PLAN_BASENAME");
        expect(template).toContain("This Plan has no UI scope. Plan Design Review is not applicable.");
        expect(template).toContain('rm -f -- "$PLAN_TEMP"');
    });

    test("performs assessment and all visual choices before entering the review section", () => {
        expectOrder(template, ["## Phase 2: Design Assessment", "## Phase 3: Visual Mockups",
            "{{DESIGN_SETUP}}", "{{DESIGN_SHOTGUN_LOOP}}", "{{DESIGN_OUTSIDE_VOICES}}", "{{SECTION:review-sections}}"]);
        for (const heading of ["Initial Design Rating", "DESIGN.md Status", "Existing Design Leverage", "Review Targets", "Focus Areas"]) {
            expect(template).toContain(heading);
        }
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
        expect(section).toContain('update-base "$PLAN_TEMP"');
        expect(section).toContain('read-revision "$PLAN_TEMP"');
        expect(section).toContain("quick check");
        expect(section).toContain("screens, states, production files, and Plan fields");
    });

    test.each(["claude", "codex"])("bounds finding scores to the confirmed requirement for %s", (hostName) => {
        const host = getHostConfig(hostName);
        const rendered = hostName === "claude"
            ? renderTemplate(section, "plan-design-review", host)
            : renderTemplate(template, "plan-design-review", host);
        const rules = rendered.split("## Phase 4: Technical Design Review")[1]!
            .split("### Finding Decisions and Immediate Plan Updates")[0]!.replace(/\s+/g, " ");
        for (const literal of ["Assess completeness within the current requirement's confirmed scope",
            "Do not invent business scenarios or add goals and mechanisms outside that scope to justify a 10/10 score",
            "Ground each finding in a missing or conflicting design decision for that scope",
            "Keep checking its weak-network behavior and all five interaction states",
            "report the evidence and impact and wait for the user",
            "do not resolve it by inventing requirements",
            "Before reporting a finding or asking a question, check it against the complete current Plan and repository evidence",
            "A hypothetical implementation that violates an existing requirement does not establish a missing decision",
            "both satisfy the existing requirements",
            "If those requirements already settle the outcome, cite them and continue without a question"]) {
            expect(rules).toContain(literal);
        }
        expect(rules).toContain("Run all seven passes");
        expect(rules).toContain("screens, states, production files, and Plan fields");
        expect(rendered).toContain("Use one AskUserQuestion per finding");
        expect(rendered).toContain("For every user-visible feature, specify loading, empty, error, success, and partial states");
    });

    test.each(["claude", "codex"])("states current-review task replacement for %s", (hostName) => {
        const host = getHostConfig(hostName);
        const rendered = hostName === "claude"
            ? renderTemplate(section, "plan-design-review", host)
            : renderTemplate(template, "plan-design-review", host);
        const tasks = rendered.split("### Stage Implementation Tasks")[1]!
            .split("### Publish the Business Plan")[0]!.replace(/\s+/g, " ");
        expect(tasks).toContain("Include only implementation work from this review's final decisions.");
        expect(tasks).toContain("Replace the entire `Implementation Tasks` node; do not copy, append, or merge tasks from the incoming Plan or earlier phases.");
        expect(tasks).toContain("With no work from this review, use the zero-task input below even if the Plan already has tasks.");
    });

    test("publishes Plan before tasks and TODOs and freezes completion before logging", () => {
        expectOrder(section, ["## Phase 5: Finalize and Publish", "{{TASKS_SECTION_EMIT:plan-design-review}}",
            "parax-plan.ts publish-revision", "parax-plan.ts read-published",
            "{{PHASE_TASKS_PUBLISH:plan-design-review}}", "{{TODOS_POLICY:add}}",
            "## Phase 6: Completion and Handoff", "{{PARAX_REVIEW_LOG}}", "{{CAPTURE_DECISIONS}}",
            "{{REVIEW_DASHBOARD}}", "{{PLAN_FILE_REVIEW_REPORT}}", "{{CAPTURE_LEARNINGS}}", "### Handoff"]);
        expectOrder(template, ["{{SECTION:review-sections}}", "## Section self-check", "{{EXIT_PLAN_MODE_GATE}}"]);
    });

    test("merges complete mockup lists and retains existing constraints for Notes-only changes", () => {
        for (const text of ["PLAN_SNAPSHOT.approvedMockups", '"mockups"', '"screen"', '"path"', '"direction"', '"notes"',
            "Screen/Section | Mockup Path | Direction | Notes", "replace-mockups", "Keep current mockups"]) {
            expect(section).toContain(text);
        }
        expect(section).toContain("complete final list");
        expect(section).toContain("without repeating approval");
    });

    test("generates host-specific image setup and actual image checks", () => {
        const claude = block("DESIGN_SETUP");
        const codex = block("DESIGN_SETUP", "codex");
        expect(claude).toContain("parax-design.ts imagegen");
        expect(codex).toContain("current Codex host's `$imagegen`");
        expect(template).toContain('<screen-name>-$(date +%Y%m%d)');
        for (const text of [claude, codex]) {
            expect(text).toContain("entry's complete confirmed briefs, exact design directory");
            expect(text).toContain('{"pass":true,"issues":""}');
            expect(text).toContain('{"pass":false,"issues":"<concrete issue>"}');
            expect(text).toContain("text-only");
            expect(text).toContain("skipped");
        }
    });

    test("connects serial variants, current Board feedback and strict approval", () => {
        const text = renderTemplate(template, "plan-design-review").split("## Phase 3: Visual Mockups")[1]!;
        expectOrder(text, ["variant-A.png", "variant-B.png", "variant-C.png", "### Generate and Inspect",
            "Generate serially", "parax-design.ts compare",
            "parax-design.ts feedback read", "parax-design.ts board reload", "parax-design.ts approval write",
            "parax-design.ts approval read"]);
        expect(text).toContain('--open "$BOARD_URL"');
        expect(text).toContain("regenerated:true");
        expect(text).toContain("regenerated:false");
        expect(text).toContain("JSON `null`");
        expect(text).toContain("The Board is the chooser");
        expect(text).toContain("`Preferred`, `Ratings`, `Comments`, and `Direction`");
    });

    test("offers optional checks only on Claude and persists the actual terminal sources", () => {
        expect(block("DESIGN_OUTSIDE_VOICES", "codex")).toBe("");
        const text = block("DESIGN_OUTSIDE_VOICES");
        expect(text).toContain("The Claude subagent reads only that full Plan independently");
        for (const skillName of ["plan-design-review", "design-consultation"]) {
            const entry = {...context, skillName};
            const checks = RESOLVERS.DESIGN_OUTSIDE_VOICES!(entry);
            expect(checks.replace(/\s+/g, " ")).toContain("subagent through the Agent tool simultaneously");
            expect(checks).toContain("submit the Agent call first with `run_in_background:true`");
            expect(checks).toContain("Bash call with `run_in_background:false`");
            expect(checks).toContain("Wait for the Agent's native completion notification; its launch receipt is not a check result.");
            expect(RESOLVERS.DESIGN_OUTSIDE_VOICES!({...entry, hostName: "codex"})).toBe("");
        }
        expect(text).toContain("300000");
        expect(text).toContain('model_reasoning_effort="high"');
        expect(text).toContain("read-only");
        expect(text).toContain("write-design-outside-voices");
        for (const source of ["codex+subagent", "codex-only", "subagent-only", "unavailable", "CONFIRMED", "DISAGREE", "NOT SPEC'D"]) {
            expect(text).toContain(source);
        }
    });

    test("logs frozen design scores using the closed production command", () => {
        const text = block("PARAX_REVIEW_LOG");
        expect(text).toContain('write-plan-design-review "$PLAN_FILE"');
        expect(text).toContain('"planDesignReview":{"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N}');
        expect(text).toContain("issues_open");
        expect(text).toContain("overall_score >= 8");
        expect(text).toContain("frozen");
    });

    test("keeps Decision Log failure nonblocking without skipping report steps", () => {
        const text = block("CAPTURE_DECISIONS");
        expect(text).toBe(genCaptureDecisions("plan-design-review"));
        expect(text).toContain("save result is unconfirmed");
        expect(text).toContain("Dashboard, Review Report, Learning, and Handoff");
    });

    test.each(["claude", "codex"])("expands the production main and section for %s", (hostName) => {
        const host = getHostConfig(hostName);
        const main = renderTemplate(template, "plan-design-review", host);
        const body = hostName === "claude" ? renderTemplate(section, "plan-design-review", host) : main;
        expect(main).not.toContain("{{");
        expect(body).not.toContain("{{");
        expect(body).toContain("write-plan-design-review");
        expect(body).toContain("REPORT_PLAN_TEMP");
        expect(body).toContain("exact absolute `PLAN_FILE` value for the published Plan");
        if (hostName === "claude") {
            expect(main).toContain("sections/review-sections.md");
        } else {
            expect(main).toContain("## Phase 4: Technical Design Review");
        }
    });
});
