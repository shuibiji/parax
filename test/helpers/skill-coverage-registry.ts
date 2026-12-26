/**
 * @fileoverview 登记每个 Skill 的覆盖方式和分段执行守卫
 */

/**
 * 单个 Skill 的覆盖声明
 */
export interface SkillCoverage {
    /**
     * Skill 目录名
     */
    skill: string;
    /**
     * 被覆盖的运行模式
     */
    mode: "pipeline" | "standalone" | "n/a";
    /**
     * 覆盖方式
     */
    kind: "static" | "plan" | "prompt" | "external";
    /**
     * 选择该覆盖方式的理由
     */
    reason: string;
    /**
     * 外部测试文件的仓库相对路径
     */
    externalTest?: string;
    /**
     * 付费测试运行档位
     *
     * 静态覆盖不填，其他覆盖方式必须指定 gate 或 periodic
     */
    tier?: "gate" | "periodic";
}

/**
 * 登记全部 Skill 的覆盖方式
 */
export const SKILL_COVERAGE: SkillCoverage[] = [
    // 流水线各步骤的运行模式
    {
        skill: "plan", mode: "pipeline", kind: "prompt",
        reason: "the complete workflow stays in one generated Skill; focused tests verify its ordered decisions and publication contract",
        tier: "gate",
    },
    {
        skill: "plan", mode: "standalone", kind: "static",
        reason: "the same complete workflow handles direct invocation without a separate business branch",
    },
    {
        skill: "autoplan", mode: "pipeline", kind: "plan",
        reason: "orchestrates Plan Review, conditional Design Review, Case Review, then Engineering Review; only a real run proves order and CASE output",
        tier: "gate",
    },
    {
        skill: "autoplan", mode: "standalone", kind: "plan",
        reason: "the standalone branch is substantive and requires a real execution test",
        tier: "gate",
    },
    {
        skill: "plan-case-review", mode: "pipeline", kind: "plan",
        reason: "consumes plan.md and emits Gherkin scenarios, which also proves BDD rule consumption",
        tier: "gate",
    },
    {
        skill: "plan-case-review", mode: "standalone", kind: "external",
        reason: "standalone outside reviews repair the CASE and validate the independent artifact",
        externalTest: "test/skill-e2e-plan-case-outside-review.test.ts", tier: "periodic",
    },
    {
        skill: "case-review", mode: "standalone", kind: "external",
        reason: "reads the selected Plan and CASE, reports a reversed outcome, and checks that both files remain unchanged",
        externalTest: "test/skill-e2e-case-review.test.ts", tier: "gate",
    },
    {
        skill: "implement", mode: "pipeline", kind: "external",
        reason: "must locate and consume the plan and CASE, cross the real review gate, change source, and pass tests",
        externalTest: "test/skill-e2e-pipeline-gates.test.ts",
        tier: "periodic",
    },
    {
        skill: "implement", mode: "standalone", kind: "plan",
        reason: "the standalone branch is substantive; it must report no plan and still apply checklists",
        tier: "gate",
    },
    {
        skill: "review", mode: "pipeline", kind: "external",
        reason: "with a plan and CASE it must verify scenarios, find scope drift, and identify pipeline mode",
        externalTest: "test/skill-e2e-pipeline-gates.test.ts",
        tier: "gate",
    },
    {
        skill: "review", mode: "standalone", kind: "external",
        reason: "a planted credential leak proves checklist consumption without claiming plan coverage",
        externalTest: "test/skill-e2e-main-workflows.test.ts",
        tier: "periodic",
    },
    {
        skill: "ship", mode: "pipeline", kind: "external",
        reason: "/ship selects pipeline mode, runs the Step 8 audit and records the selected Plan basename in the review ledger",
        externalTest: "test/skill-e2e-ship-complete.test.ts",
        tier: "periodic",
    },
    {
        skill: "ship", mode: "standalone", kind: "external",
        reason: "/ship selects standalone mode, skips Step 8 and records plan: \"none\" in the review ledger",
        externalTest: "test/skill-e2e-ship-complete.test.ts",
        tier: "periodic",
    },

    // 计划阶段评审
    {
        skill: "plan-review", mode: "pipeline", kind: "plan",
        reason: "one carved section; a plan fixture verifies that the Skill reads its own section",
        tier: "gate",
    },
    {
        skill: "plan-design-review", mode: "pipeline", kind: "external",
        reason: "one carved section; the real-agent test verifies AskUserQuestion is called when routing is missing instead of guessing",
        externalTest: "test/skill-e2e-auq-invocation.test.ts",
        tier: "gate",
    },
    {
        skill: "plan-eng-review", mode: "pipeline", kind: "plan",
        reason: "one carved section with the same plan-fixture coverage",
        tier: "gate",
    },

    {
        skill: "design-consultation", mode: "standalone", kind: "external",
        reason: "The agent must form a coherent root-mode proposal from actual research and independent suggestions, recheck adjustments, and wait for final document confirmation.",
        externalTest: "test/skill-e2e-design-consultation.test.ts",
        tier: "periodic",
    },
    {
        skill: "design-shotgun", mode: "standalone", kind: "external",
        reason: "The agent must consume actual screenshot content in complete initial and regenerated briefs; a separate lane verifies one real image-backend call.",
        externalTest: "test/skill-e2e-design-shotgun.test.ts",
        tier: "periodic",
    },
    {
        skill: "design-html", mode: "standalone", kind: "external",
        reason: "Separate model stages verify exact-source generation, real four-width Browser preview, and production finalized write/read; they do not prove one uninterrupted complete run.",
        externalTest: "test/skill-e2e-design-html.test.ts",
        tier: "periodic",
    },
    {
        skill: "design-review", mode: "standalone", kind: "external",
        reason: "The external tests verify selected and unselected reference intake only; Browser audit, independent source check, and report publication remain unverified by this file.",
        externalTest: "test/skill-e2e-design-review.test.ts",
        tier: "periodic",
    },

    {
        skill: "qa", mode: "pipeline", kind: "external",
        reason: "Exact Plan/CASE execution must map every scenario to real boundaries, then reproduce and repair failures without inventing PASS.",
        externalTest: "test/skill-e2e-qa.test.ts",
        tier: "periodic",
    },
    {
        skill: "qa", mode: "standalone", kind: "external",
        reason: "No-Plan QA must select real non-browser boundaries when applicable and permit repair only after executable failure evidence.",
        externalTest: "test/skill-e2e-qa.test.ts",
        tier: "periodic",
    },
    {
        skill: "qa-only", mode: "pipeline", kind: "external",
        reason: "Exact Plan/CASE report-only execution must finalize complete evidence while the checkout state remains unchanged.",
        externalTest: "test/skill-e2e-qa.test.ts",
        tier: "periodic",
    },
    {
        skill: "qa-only", mode: "standalone", kind: "external",
        reason: "No-Plan backend-only execution must create no Browser calls and preserve checkout, refs, config, index, tracked, and untracked state.",
        externalTest: "test/skill-e2e-qa.test.ts",
        tier: "periodic",
    },

    // 由消费方验证的规则集
    {
        skill: "checklists", mode: "n/a", kind: "static",
        reason: "shared rules consumed by review and implement; the planted review scenario proves application",
    },
    {
        skill: "bdd", mode: "n/a", kind: "static",
        reason: "scenario-writing rules consumed by plan-case-review and verified through Gherkin output",
    },
    {
        skill: "tdd", mode: "n/a", kind: "static",
        reason: "test-first rules consumed by implement and verified through execution order",
    },

    // 通过 Hook 验证的守卫
    {
        skill: "careful", mode: "n/a", kind: "static",
        reason: "destructive command interception is verified more precisely through Hook tests",
    },
    {
        skill: "freeze", mode: "n/a", kind: "static",
        reason: "directory write boundaries are verified through Hook tests",
    },
    {
        skill: "unfreeze", mode: "n/a", kind: "static",
        reason: "state removal is verified through the same Hook boundary",
    },

    // 上下文接力的免费和付费覆盖
    {
        skill: "context-save", mode: "n/a", kind: "external",
        reason: "free tests execute production Bash while agent tests write a canonical checkpoint",
        externalTest: "test/skill-e2e-context-checkpoint.test.ts",
        tier: "gate",
    },
    {
        skill: "context-restore", mode: "n/a", kind: "external",
        reason: "free tests verify branch recovery while agent tests restore a checkpoint from another workspace",
        externalTest: "test/skill-e2e-context-checkpoint.test.ts",
        tier: "gate",
    },

    // CLI 行为和代理消费覆盖
    {
        skill: "learn", mode: "n/a", kind: "external",
        reason: "CLI tests cover learning query and validation while agent tests consume stored evidence",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "gate",
    },
    {
        skill: "browse", mode: "n/a", kind: "static",
        reason: "the generated instructions, command reference and first status check are covered by the free browse contract tests",
    },
    {
        skill: "config", mode: "n/a", kind: "external",
        reason: "the host must present the current values and sources before asking and save only a completed choice",
        externalTest: "test/skill-e2e-config.test.ts", tier: "gate",
    },
    {
        skill: "upgrade", mode: "n/a", kind: "external",
        reason: "CLI tests cover upgrade state while agent tests prove disabled checks avoid network and installs",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "gate",
    },
    {
        skill: "codex", mode: "n/a", kind: "external",
        reason: "CLI tests cover adapter parsing while agent tests stop after a controlled preflight authentication failure",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "periodic",
    },
];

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

/**
 * 从分段守卫登记表推导所有分段 Skill
 */
export const CARVED_SKILLS: readonly string[] = Object.freeze(Object.keys(CARVE_GUARDS));
