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
 * 28 个 skill 的覆盖表。每个 skill 至少一条;流水线与 QA 按模式分别登记,因为
 * 两种模式走的是不同的路。
 */
export const SKILL_COVERAGE: SkillCoverage[] = [
    // 流水线各步骤的运行模式
    {
        skill: "plan", mode: "pipeline", kind: "prompt",
        reason: "one carved section; a short request drives it and the test verifies that section is read",
        tier: "gate",
    },
    {
        skill: "plan", mode: "standalone", kind: "static",
        reason: "the standalone branch is minimal; retain a structural floor until its behavior needs direct coverage",
    },
    {
        skill: "autoplan", mode: "pipeline", kind: "plan",
        reason: "orchestrates two planning reviews and plan-case; only a real run proves order and CASE output",
        tier: "gate",
    },
    {
        skill: "autoplan", mode: "standalone", kind: "plan",
        reason: "the standalone branch is substantive and requires a real execution test",
        tier: "gate",
    },
    {
        skill: "plan-case", mode: "pipeline", kind: "plan",
        reason: "consumes plan.md and emits Gherkin scenarios, which also proves BDD rule consumption",
        tier: "gate",
    },
    {
        skill: "plan-case", mode: "standalone", kind: "static",
        reason: "the standalone branch is thin; retain the same structural floor as plan",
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
        reason: "section loading covers the opening while release execution verifies version, changelog, commits, and gates",
        externalTest: "test/skill-e2e-ship-release-steps.test.ts",
        tier: "periodic",
    },
    {
        skill: "ship", mode: "standalone", kind: "external",
        reason: "release execution also covers no-plan mode by skipping plan steps and writing plan none",
        externalTest: "test/skill-e2e-ship-release-steps.test.ts",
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
        reason: "The agent must consume an exact approved consultation and publish only the authorized root or Plan Design artifact.",
        externalTest: "test/skill-e2e-design-consultation.test.ts",
        tier: "periodic",
    },
    {
        skill: "design-shotgun", mode: "standalone", kind: "external",
        reason: "The agent must preserve exact input identity through image generation, board feedback, approval, Taste, and optional Plan writeback.",
        externalTest: "test/skill-e2e-design-shotgun.test.ts",
        tier: "periodic",
    },
    {
        skill: "design-html", mode: "standalone", kind: "external",
        reason: "The agent must turn one exact source into a real four-width browser-verified finalized artifact without editing application code.",
        externalTest: "test/skill-e2e-design-html.test.ts",
        tier: "periodic",
    },
    {
        skill: "design-review", mode: "standalone", kind: "external",
        reason: "The agent must inspect a running page, register browser evidence, and publish an exact audit and ledger pointer.",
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
        reason: "Exact Plan/CASE report-only execution must finalize complete evidence while the checkout fingerprint remains unchanged.",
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
        reason: "scenario-writing rules consumed by plan-case and verified through Gherkin output",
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
        skill: "plan-tune", mode: "n/a", kind: "external",
        reason: "CLI tests cover question statistics while agent tests execute the read-only stats path",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "gate",
    },
    {
        skill: "parax-upgrade", mode: "n/a", kind: "external",
        reason: "CLI tests cover upgrade state while agent tests prove disabled checks avoid network and installs",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "gate",
    },
    {
        skill: "codex", mode: "n/a", kind: "external",
        reason: "CLI tests cover adapter parsing while agent tests stop after a controlled unauthenticated probe",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "periodic",
    },
    {
        skill: "codegraph", mode: "n/a", kind: "external",
        reason: "CLI tests cover local index probing while agent tests report controlled unavailability",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "gate",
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
 * 分段 skill 的单一登记表。manifest 只登记文件和人读触发语，不表达执行顺序；
 * 这里登记会改变行为的少量锚点，做法与 gstack 的 carve guard 相同。
 */
export const CARVE_GUARDS: Readonly<Record<string, CarveGuard>> = Object.freeze({
    "design-consultation": {
        skill: "design-consultation",
        expectedSections: ["intake-and-system.md", "visual-and-publication.md"],
        requiredReads: ["intake-and-system.md", "visual-and-publication.md"],
        scenario: "Publish one explicitly approved Design System from exact project and preference evidence.",
        behavioral: "external",
        externalTest: "test/skill-e2e-design-consultation.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Select configured artifact or Plan mode"],
            mustPrecedeStop: ["## Step 0 — Select configured artifact or Plan mode"],
            mustMoveToSection: [
                "## Product intake and system evidence",
                "## Optional visual comparison and publication",
            ],
            gateAfterStop: "## Step 5 — Publish after final approval",
        },
    },
    "design-shotgun": {
        skill: "design-shotgun",
        expectedSections: ["exploration.md", "feedback-and-approval.md"],
        requiredReads: ["exploration.md", "feedback-and-approval.md"],
        scenario: "Explore exact approved directions, then record one approved result and its Taste evidence.",
        behavioral: "external",
        externalTest: "test/skill-e2e-design-shotgun.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Select and freeze the input"],
            mustPrecedeStop: ["## Step 0 — Select and freeze the input"],
            mustMoveToSection: [
                "## Exact input and direction exploration",
                "## Feedback, approval, taste, and optional Plan writeback",
            ],
            gateAfterStop: "## Next Steps",
        },
    },
    "design-html": {
        skill: "design-html",
        expectedSections: ["source-and-generation.md", "preview-and-finalize.md"],
        requiredReads: ["source-and-generation.md", "preview-and-finalize.md"],
        scenario: "Generate one exact standalone prototype, verify four browser widths, and finalize the run.",
        behavioral: "external",
        externalTest: "test/skill-e2e-design-html.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Select exact source and output"],
            mustPrecedeStop: ["## Step 0 — Select exact source and output"],
            mustMoveToSection: [
                "## Exact source and generation constraints",
                "## Preview, interaction, and finalization proof",
            ],
            gateAfterStop: "## Step 3 — Finalize the exact run",
        },
    },
    "design-review": {
        skill: "design-review",
        expectedSections: ["intake-and-browser.md", "audit-and-fix.md", "report-and-followup.md"],
        requiredReads: ["intake-and-browser.md", "audit-and-fix.md", "report-and-followup.md"],
        scenario: "Audit an exact running page, register browser evidence, and publish the report and ledger pointer.",
        behavioral: "external",
        externalTest: "test/skill-e2e-design-review.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Freeze scope, mode, and evidence identity"],
            mustPrecedeStop: ["## Step 0 — Freeze scope, mode, and evidence identity"],
            mustMoveToSection: [
                "## Running-page intake and browser setup",
                "## Confirmed issue and fix loop",
                "## Report, proposals, TODO decisions, and ledger handoff",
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
            mustStayInSkeleton: ["## Step 0 — Freeze exact input and run identity"],
            mustPrecedeStop: ["## Step 0 — Freeze exact input and run identity"],
            mustMoveToSection: [
                "## Exact intake and run identity",
                "## Execute every selected boundary",
                "## Repair only reproduced failures",
                "## Final report and dispositions",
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
            mustStayInSkeleton: ["## Step 0 — Freeze exact input and immutable checkout"],
            mustPrecedeStop: ["## Step 0 — Freeze exact input and immutable checkout"],
            mustMoveToSection: [
                "## Report-only intake and checkout baseline",
                "## Execute, guard, and finalize",
            ],
            gateAfterStop: "## Completion",
        },
    },
    plan: {
        skill: "plan",
        expectedSections: ["plan-writing.md"],
        requiredReads: ["plan-writing.md"],
        scenario: "Plan a small, reversible repository change and write the resulting plan file.",
        behavioral: "prompt",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Pre-flight (every run)", "## Step 4 — Gate Outcome"],
            mustPrecedeStop: ["## Step 4 — Gate Outcome"],
            mustMoveToSection: ["## Step 5 — Draft Plan"],
            gateAfterStop: "## Section self-check (before you finish)",
        },
    },
    "plan-review": {
        skill: "plan-review",
        expectedSections: ["review-sections.md"],
        requiredReads: ["review-sections.md"],
        scenario: "Review the supplied plan through the premise gate and all seven dimensions.",
        behavioral: "plan",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Pre-flight (every run)", "## Step 1 — Premise Gate"],
            mustPrecedeStop: ["## Step 1 — Premise Gate"],
            mustMoveToSection: ["## Step 2 — Seven-dimension Audit"],
            gateAfterStop: "## EXIT PLAN MODE GATE (BLOCKING)",
        },
    },
    "plan-design-review": {
        skill: "plan-design-review",
        expectedSections: ["review-sections.md"],
        requiredReads: ["review-sections.md"],
        scenario: "Review the selected plan's UI scope through all seven technical design passes.",
        behavioral: "external",
        externalTest: "test/skill-e2e-main-workflows.test.ts",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Select and freeze the plan", "## Step 1 — UI scope gate"],
            mustPrecedeStop: ["## Step 1 — UI scope gate"],
            mustMoveToSection: ["## Seven Technical Design Review Passes"],
            gateAfterStop: "## Section self-check (before you finish)",
        },
    },
    "plan-eng-review": {
        skill: "plan-eng-review",
        expectedSections: ["review-sections.md"],
        requiredReads: ["review-sections.md"],
        scenario: "Review the supplied plan after the scope gate through all six engineering dimensions.",
        behavioral: "plan",
        staticInvariants: {
            mustStayInSkeleton: ["## Step 0 — Pre-flight (every run)", "## Step 0.5 — Counter-evidence (falsification) — a SCOPE GATE"],
            mustPrecedeStop: ["## Step 0.5 — Counter-evidence (falsification) — a SCOPE GATE"],
            mustMoveToSection: ["## Step 1 — Technical Review of the Plan"],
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
