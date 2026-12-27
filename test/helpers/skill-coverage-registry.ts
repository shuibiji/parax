/**
 * @fileoverview 登记分段 Skill 的执行顺序和读取要求
 */

/**
 * 分段执行顺序和读取要求
 */
export interface CarveGuard {
    skill: string;
    /**
     * 分段清单与停止读取顺序
     */
    expectedSections: readonly string[];
    // 由父分段在执行中触发的子分段
    nestedSections?: Readonly<Record<string, readonly string[]>>;
    /**
     * 真代理必须成功读取的分段
     */
    requiredReads: readonly string[];
    scenario: string;
    behavioral: "plan" | "prompt" | "external";
    externalTest?: string;
    staticInvariants: {
        mustStayInSkeleton: readonly string[];
        mustPrecedeStop: readonly string[];
        mustMoveToSection: readonly string[];
        gateAfterStop?: string;
    };
}

/**
 * 登记分段 Skill 的执行守卫
 */
export const CARVE_GUARDS: Readonly<Record<string, CarveGuard>> = Object.freeze({
    "codex": {
        skill: "codex",
        expectedSections: ["review-mode.md", "challenge-mode.md", "consult-mode.md"],
        requiredReads: ["consult-mode.md"],
        scenario: "Execute the selected consult mode without loading the other modes.",
        behavioral: "external",
        externalTest: "test/skill-e2e-codex-recovery.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Probe", "## Step 1 — Pick the mode"],
            mustPrecedeStop: ["## Step 1 — Pick the mode"],
            mustMoveToSection: ["## Step 2 — Review mode", "## Step 3 — Challenge mode", "## Step 4 — Consult mode"],
            gateAfterStop: "## Ledger and Plan report",
        },
    },
    "plan": {
        skill: "plan",
        expectedSections: ["plan-writing.md"],
        requiredReads: ["plan-writing.md"],
        scenario: "Complete formal Plan writing during accepted requirement clarification.",
        behavioral: "external",
        externalTest: "test/skill-e2e-plan-review-interruption-recovery.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Phase 4.5: Plan Synthesis"],
            mustPrecedeStop: ["## Phase 4.5: Plan Synthesis"],
            mustMoveToSection: ["## Phase 5: Formal Plan"],
            gateAfterStop: "## Section self-check",
        },
    },
    "plan-case-review": {
        skill: "plan-case-review",
        expectedSections: ["review-sections.md"],
        requiredReads: ["review-sections.md"],
        scenario: "Review the independent CASE and record the result for the exact Plan.",
        behavioral: "external",
        externalTest: "test/skill-e2e-main-workflows.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Independent review"],
            mustPrecedeStop: ["## Independent review"],
            mustMoveToSection: ["## Behavior review"],
            gateAfterStop: "## Section self-check",
        },
    },
    "review": {
        skill: "review",
        expectedSections: ["plan-completion.md", "quality-checks.md", "adversarial.md"],
        requiredReads: ["quality-checks.md"],
        scenario: "Read the quality checks while reviewing the standalone change.",
        behavioral: "external",
        externalTest: "test/skill-e2e-main-workflows.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Pre-flight", "### Effective review target"],
            mustPrecedeStop: ["### Effective review target"],
            mustMoveToSection: ["## Plan Completion Audit", "### Run LOADed checklists", "## Adversarial Review (every review diff)"],
            gateAfterStop: "## Step 3 — Verdict Gate",
        },
    },
    "design-consultation": {
        skill: "design-consultation",
        expectedSections: ["intake-and-system.md", "visual-and-publication.md"],
        requiredReads: ["intake-and-system.md", "visual-and-publication.md"],
        scenario: "Form and adjust a complete proposal from confirmed context and actual evidence before document confirmation.",
        behavioral: "external",
        externalTest: "test/skill-e2e-design-consultation.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 1 — Context and optional research"],
            mustPrecedeStop: ["## Step 1 — Context and optional research"],
            mustMoveToSection: [
                "## Context and Existing System",
                "## Complete Proposal",
            ],
            gateAfterStop: "## Step 3 — Completion and handoff",
        },
    },
    "design-shotgun": {
        skill: "design-shotgun",
        expectedSections: ["exploration.md", "feedback-and-approval.md"],
        requiredReads: ["exploration.md", "feedback-and-approval.md"],
        scenario: "Carry actual source-image analysis and confirmed changes into complete initial and regenerated briefs.",
        behavioral: "external",
        externalTest: "test/skill-e2e-design-shotgun.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0: Check design capabilities", "## Step 1 — Select the input and confirm the briefs"],
            mustPrecedeStop: ["## Step 0: Check design capabilities", "## Step 1 — Select the input and confirm the briefs"],
            mustMoveToSection: [
                "## Exact Input and Context",
                "## Visual Selection and Approval",
            ],
            gateAfterStop: "## Step 3 — Completion and handoff",
        },
    },
    "design-html": {
        skill: "design-html",
        expectedSections: ["source-and-generation.md", "pretext-patterns.md", "preview-and-finalize.md"],
        requiredReads: ["source-and-generation.md", "pretext-patterns.md", "preview-and-finalize.md"],
        scenario: "Generate one exact selected source without claiming preview or delivery; separate paid tests check those later stages.",
        behavioral: "external",
        externalTest: "test/skill-e2e-design-html.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Select and understand the source"],
            mustPrecedeStop: ["## Step 0 — Select and understand the source"],
            mustMoveToSection: [
                "## Source analysis and output choice",
                "## Pretext 0.0.8 patterns",
                "## Render, refine and save",
            ],
            gateAfterStop: "## Step 3 — Save and choose delivery",
        },
    },
    "design-review": {
        skill: "design-review",
        expectedSections: ["intake-and-browser.md", "audit-and-fix.md", "report-and-followup.md"],
        requiredReads: ["intake-and-browser.md", "audit-and-fix.md", "report-and-followup.md"],
        scenario: "Read only an explicitly selected finalized reference at running-page intake, or continue without a prototype comparison.",
        behavioral: "external",
        externalTest: "test/skill-e2e-design-review.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Freeze scope, mode, and evidence identity"],
            mustPrecedeStop: ["## Step 0 — Freeze scope, mode, and evidence identity"],
            mustMoveToSection: [
                "## Running-page intake and browser setup",
                "## Ordered audit and fix loop",
                "## Report and existing TODO follow-up",
            ],
            gateAfterStop: "## Completion",
        },
    },
    qa: {
        skill: "qa",
        expectedSections: [
            "intake.md",
            "execute-and-evidence.md",
            "repair-and-regression.md",
            "report-and-todos.md",
        ],
        requiredReads: [
            "intake.md",
            "execute-and-evidence.md",
            "repair-and-regression.md",
            "report-and-todos.md",
        ],
        scenario: "Execute one exact behavior, repair only reproduced failure, and finalize evidence and downstream pointers.",
        behavioral: "external",
        externalTest: "test/skill-e2e-qa.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Setup"],
            mustPrecedeStop: ["## Setup"],
            mustMoveToSection: [
                "## Prepare the target",
                "## Execute the selected boundaries",
                "## Triage and repair",
                "## Final QA, report and TODOs",
            ],
            gateAfterStop: "## Completion",
        },
    },
    "qa-only": {
        skill: "qa-only",
        expectedSections: ["intake.md", "execute-and-report.md"],
        requiredReads: ["intake.md", "execute-and-report.md"],
        scenario: "Execute one exact behavior without changing checkout state and finalize report-only evidence.",
        behavioral: "external",
        externalTest: "test/skill-e2e-qa.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Prepare the target and its inputs"],
            mustPrecedeStop: ["## Step 0 — Prepare the target and its inputs"],
            mustMoveToSection: [
                "## Report-only intake and checkout baseline",
                "## Six-phase report-only inspection",
            ],
            gateAfterStop: "## Completion",
        },
    },
    "plan-review": {
        skill: "plan-review",
        expectedSections: ["review-sections.md"],
        requiredReads: ["review-sections.md"],
        scenario: "Review the formal Plan through premise challenge, scope selection, and the eleven review sections.",
        behavioral: "plan",
        staticInvariants: {
            mustStayInSkeleton: ["## Phase 1: System Audit", "### Premise Challenge"],
            mustPrecedeStop: ["### Premise Challenge"],
            mustMoveToSection: ["## Phase 4: Review Sections"],
            gateAfterStop: "## EXIT PLAN MODE GATE (BLOCKING)",
        },
    },
    "plan-design-review": {
        skill: "plan-design-review",
        expectedSections: ["review-sections.md"],
        requiredReads: ["review-sections.md"],
        scenario: "Review the selected plan's UI scope through all seven technical design passes.",
        behavioral: "external",
        externalTest: "test/skill-e2e-plan-design-review.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Phase 1: Context and Scope", "### UI Scope Gate"],
            mustPrecedeStop: ["### UI Scope Gate"],
            mustMoveToSection: ["## Phase 4: Technical Design Review"],
            gateAfterStop: "## Section self-check",
        },
    },
    "plan-eng-review": {
        skill: "plan-eng-review",
        expectedSections: ["review-sections.md"],
        requiredReads: ["review-sections.md"],
        scenario: "Review the formal Plan after scope challenge through architecture, code quality, tests and performance.",
        behavioral: "plan",
        staticInvariants: {
            mustStayInSkeleton: ["## Entry", "## Step 0: Scope Challenge"],
            mustPrecedeStop: ["## Step 0: Scope Challenge"],
            mustMoveToSection: ["## Review Sections"],
            gateAfterStop: "## EXIT PLAN MODE GATE (BLOCKING)",
        },
    },
    ship: {
        skill: "ship",
        expectedSections: [
            "tests.md",
            "test-coverage.md",
            "plan-completion.md",
            "pre-merge-review.md",
            "design-review-lite.md",
            "adversarial.md",
            "changelog.md",
            "todos.md",
            "pr-body.md",
        ],
        nestedSections: {"pre-merge-review.md": ["design-review-lite.md"]},
        requiredReads: ["tests.md", "test-coverage.md"],
        scenario: "Ship a version-changing fixture through the test-coverage audit.",
        behavioral: "external",
        externalTest: "test/skill-e2e-ship-section-loading.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 1: Pre-flight", "## Step 3: Merge the base branch (BEFORE tests)"],
            mustPrecedeStop: ["## Step 3: Merge the base branch (BEFORE tests)"],
            mustMoveToSection: [
                "## Step 4: Test Framework Bootstrap",
                "## Step 7: Test Coverage Audit",
                "## Step 8: Plan Completion Audit",
                "## Step 9: Pre-Landing Review",
                "## Step 10: Design Review Lite (frontend diffs only)",
                "## Step 11: Adversarial review (always-on)",
                "## Step 13: CHANGELOG (auto-generate)",
                "## Step 14: Maintain the shared backlog before commit",
                "## Step 19: Create PR/MR",
            ],
            gateAfterStop: "## Step 20: Persist ship metrics",
        },
    },
});
