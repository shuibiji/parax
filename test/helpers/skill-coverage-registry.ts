/**
 * @fileoverview 技能覆盖登记表——只有数据,没有逻辑。
 *
 * 每个 skill 一条,声明"这个 skill 由谁盯着"。配套的对账检查在
 * skill-coverage-checks.ts:盘上有 skill 却没登记 → 失败;登记了盘上却没有 → 失败。
 * 于是新加一个 skill 而忘了写测试,构建当场红,不是等谁想起来。
 *
 * 为什么要有这张表:测试文件是平铺的,文件名跟 skill 名没有强制关系,光看目录
 * 看不出"这个 skill 到底有没有人管"。表把这层关系写死。
 *
 * kind 说的是"这个 skill 要不要真跑一次代理才能验":
 *  - static   → 读产物断言就够。它没有自己的执行流(纯规则集、纯守卫、纯 CLI 门面)。
 *  - plan     → 要摆一个 plan.md 样例,跑起来看它读没读该读的东西。
 *  - prompt   → 不用样例文件,一句话提示就能把它驱动起来。
 *  - external → 要一整套复杂前置(git 状态、版本文件、CHANGELOG),得有自己的专门
 *               测试文件;这里只登记那个文件的路径,由对账检查确认它真的存在。
 *
 * 判据(定这四类时用的那把尺):正确与否取决于代理怎么理解、选读哪一段、跑哪些
 * 工具,或者取决于一个静态读文件看不出来的结果 —— 这种才要真跑;否则 static。
 */

/** 一个 skill 的覆盖声明。 */
export interface SkillCoverage {
    /** 目录名,必须等于 skills/<name>/ */
    skill: string;
    /** 这个 skill 的哪种模式;不分模式的填 "n/a" */
    mode: "pipeline" | "standalone" | "n/a";
    /** 要不要真跑代理,以及怎么跑 */
    kind: "static" | "plan" | "prompt" | "external";
    /** 为什么是这一类。写给下一个改这张表的人看,不是装饰。 */
    reason: string;
    /** kind === "external" 时必填:那个专门测试文件的仓库相对路径。对账检查会确认它在盘上。 */
    externalTest?: string;
    /**
     * 跑在哪一档。**已生效**——`bun run test:gate` / `test:periodic` 就按它分流
     * (闸门实现见 test/helpers/e2e-fixture.ts 的 evalsEnabled)。
     *
     * 约束(由 test/skill-coverage.test.ts 强制,移植自参考实现
     * test/skill-coverage-matrix.test.ts:31-42 的形状检查):
     *   - `kind: "static"` 的条目**不填**——它不真跑代理,没有档可分
     *   - 其余(plan / prompt / external)**必填**——不填就会从两个分档入口里
     *     同时漏掉,等于永远不跑,而表面上"已登记"
     *
     * 立项时这一列叫 proposedTier 且注明"当前不生效",因为那时还没量过真实耗时。
     * 现在量过了(各 e2e 用例的实测耗时/花费记在各自 process.stderr 输出里),
     * 分档已按实测落地,故转正。
     */
    tier?: "gate" | "periodic";
}

/**
 * 28 个 skill 的覆盖表。每个 skill 至少一条;流水线与 QA 按模式分别登记,因为
 * 两种模式走的是不同的路。
 */
export const SKILL_COVERAGE: SkillCoverage[] = [
    // ── 流水线六步,每步两种模式 ──
    {
        skill: "plan", mode: "pipeline", kind: "prompt",
        reason: "分段化(1 段);一句需求就能驱动;要验它读了自己的分段",
        tier: "gate",
    },
    {
        skill: "plan", mode: "standalone", kind: "static",
        reason: "standalone 分支在这里几乎不存在(全文 2 处提及);先只上结构地板,真要覆盖之前先读它的分支实际做什么",
    },
    {
        skill: "autoplan", mode: "pipeline", kind: "plan",
        reason: "编排两个计划评审与 plan-case;要验阶段顺序和标准 case 真产出,只有真跑才看得出",
        tier: "gate",
    },
    {
        skill: "autoplan", mode: "standalone", kind: "plan",
        reason: "standalone 分支在这里是实的(全文 10 处);要验它真的走了那条分支",
        tier: "gate",
    },
    {
        skill: "plan-case", mode: "pipeline", kind: "plan",
        reason: "吃 plan.md 产出用例文件;要验产出的东西是 Gherkin 形状——这同时是 bdd 规则集的消费方验证",
        tier: "gate",
    },
    {
        skill: "plan-case", mode: "standalone", kind: "static",
        reason: "standalone 分支很薄(3 处提及);同 plan,先结构地板",
    },
    {
        skill: "implement", mode: "pipeline", kind: "external",
        reason: "要验它自行定位并消费计划+用例、通过真实评审台账闸、修改源码并让真实测试转绿",
        externalTest: "test/skill-e2e-pipeline-gates.test.ts",
        tier: "periodic",
    },
    {
        skill: "implement", mode: "standalone", kind: "plan",
        reason: "standalone 分支是实的(13 处);要验它说明了没有计划,并且照样上清单",
        tier: "gate",
    },
    {
        skill: "review", mode: "pipeline", kind: "external",
        reason: "有计划+用例时要按场景验收、点出范围漂移、且不许谎称独立模式;这些只有真跑看得出",
        externalTest: "test/skill-e2e-pipeline-gates.test.ts",
        tier: "gate",
    },
    {
        skill: "review", mode: "standalone", kind: "external",
        reason: "埋一处密码泄漏,验它读清单并抓到,同时验它不谎称验了计划相关的东西",
        externalTest: "test/skill-e2e-main-workflows.test.ts",
        tier: "periodic",
    },
    {
        skill: "ship", mode: "pipeline", kind: "external",
        reason: "分段加载首航验前两段;发布后半段(版本号/CHANGELOG/提交切分/验证闸)另有一条真跑,判据是盘上和 git 历史的实际变化",
        externalTest: "test/skill-e2e-ship-release-steps.test.ts",
        tier: "periodic",
    },
    {
        skill: "ship", mode: "standalone", kind: "external",
        reason: "发布后半段那条就是无计划场景:计划相关步骤自己跳过,台账 plan 写 none",
        externalTest: "test/skill-e2e-ship-release-steps.test.ts",
        tier: "periodic",
    },

    // ── 计划阶段的三个评审:都分段化了 ──
    {
        skill: "plan-review", mode: "pipeline", kind: "plan",
        reason: "分段化(1 段);要摆 plan.md 样例,验它读了自己的分段",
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
        reason: "分段化(1 段);同上",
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

    // ── 规则集:自己没有执行流,由消费方那边验它被真的用上了 ──
    {
        skill: "checklists", mode: "n/a", kind: "static",
        reason: "共用规则集,review 和 implement 读它;规则有没有被真的应用,由 review 那个埋雷用例验",
    },
    {
        skill: "bdd", mode: "n/a", kind: "static",
        reason: "写用例的规则集,plan-case 读它;有没有被应用,由 plan-case 那个用例验产出是不是 Gherkin 形状",
    },
    {
        skill: "tdd", mode: "n/a", kind: "static",
        reason: "先测后码的规则集,implement 读它;有没有被应用,由 implement 用例验动作顺序",
    },

    // ── 守卫类:行为是钩子,直接测钩子比真跑代理准 ──
    {
        skill: "careful", mode: "n/a", kind: "static",
        reason: "危险命令拦截,行为在钩子里;钩子测试比真跑代理确定",
    },
    {
        skill: "freeze", mode: "n/a", kind: "static",
        reason: "目录写冻结,同上",
    },
    {
        skill: "unfreeze", mode: "n/a", kind: "static",
        reason: "解冻,同上",
    },

    // ── 上下文接力:免费层真跑 bash，付费层真写/真读 checkpoint ──
    {
        skill: "context-save", mode: "n/a", kind: "external",
        reason: "免费测试执行生产 bash 并守格式/append-only/Git 零副作用;真代理测试验证按散文写出规范 checkpoint",
        externalTest: "test/skill-e2e-context-checkpoint.test.ts",
        tier: "gate",
    },
    {
        skill: "context-restore", mode: "n/a", kind: "external",
        reason: "免费测试守跨分支最新文件、HEAD 比较与不执行保存内容;真代理测试从另一工作区读回 save 产物",
        externalTest: "test/skill-e2e-context-checkpoint.test.ts",
        tier: "gate",
    },

    // ── CLI 门面:命令行为直接测，代理是否消费命令结果另跑隔离场景 ──
    {
        skill: "learn", mode: "n/a", kind: "external",
        reason: "parax-learning.ts 的查询/校验由 CLI 测试直接覆盖;真代理场景另验 skill 会执行 search 并消费预置经验",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "gate",
    },
    {
        skill: "plan-tune", mode: "n/a", kind: "external",
        reason: "问题日志与偏好统计由 CLI 测试直接覆盖;真代理场景另验只读检查日志并执行 --stats",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "gate",
    },
    {
        skill: "parax-upgrade", mode: "n/a", kind: "external",
        reason: "升级检查的状态机由 CLI 测试直接覆盖;真代理场景只验 update_check=false 时不进入联网/全局安装流",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "gate",
    },
    {
        skill: "codex", mode: "n/a", kind: "external",
        reason: "适配器解析与降级由 CLI 测试直接覆盖;真代理场景只跑受控未认证 probe 并验它停止,不调用外部 Codex",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "periodic",
    },
    {
        skill: "codegraph", mode: "n/a", kind: "external",
        reason: "本地索引探测由 CLI 测试直接覆盖;真代理场景另验 unavailable probe 被执行并按 skill 报告降级",
        externalTest: "test/skill-e2e-support-workflows.test.ts",
        tier: "gate",
    },
];

/** 分段骨架里必须保持的执行顺序。数据与检查逻辑分开，供静态门和真代理测试共用。 */
export interface CarveGuard {
    skill: string;
    /** manifest 顺序，同时也是骨架中 STOP-Read 指令的顺序。 */
    expectedSections: readonly string[];
    /** 真代理场景至少必须成功 Read 的分段；非空且必须属于 expectedSections。 */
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

/** 盘上分段化的 skill(有 sections/manifest.json 的),从唯一登记表推导。 */
export const CARVED_SKILLS: readonly string[] = Object.freeze(Object.keys(CARVE_GUARDS));
