/**
 * @fileoverview 生成器覆盖登记表——只有数据,没有逻辑。
 *
 * 每个 `scripts/resolvers/gen-*.ts` 一条,声明"这个生成器由谁盯着"。
 * 配套对账在 `resolver-coverage-checks.ts`:盘上有生成器却没登记 → 失败;
 * 登记了盘上却没有 → 失败;登记的守卫文件不存在、或压根没提到这个生成器 → 失败。
 * 于是新加一个生成器而忘了写测试,构建当场红,不是等谁想起来。
 *
 * 形状照搬 `skill-coverage-registry.ts`(技能层已有的同一套),不另起一套。
 *
 * ## guards 为空的条目
 *
 * 这些是**显性欠账**,不是"已豁免"。对账强制它们必须写 `todo` ——
 * 不写就红。豁免名单一旦能空着理由存在,它就会变成垃圾桶。
 *
 * ## 这张表不承诺什么
 *
 * `guards` 非空只说明"有测试提到了这个生成器的导出名或 token",
 * **不说明那些断言够不够**。够不够要逐个读断言,那是另一层工作。
 * 这张表能可靠断言的只有一件事:**哪些生成器一个人都没盯**。
 */

// 单个生成器的覆盖声明
export interface ResolverCoverage {
    // 仓库相对路径必须等于盘上的文件
    file: string;
    // 生成器导出名用于确认守卫确实指向该生成器
    exports: string[];
    // 直接或间接守卫生成器的测试文件
    guards: string[];
    // 没有守卫时必须写明待补内容
    todo?: string;
    /**
     * 跟上游 gstack 的比对状态。
     *
     *  - `compared`     已逐条比过机制,结论记在 `.notes/resolver-gaps.md`
     *  - `parax-unique` 上游全库零命中,parax 独有业务 —— 没有比对对象,不是缺口
     *  - `unknown`      还没查过。**不许凭名字猜**(CLAUDE.md 5.2 ③)
     */
    upstream: "compared" | "parax-unique" | "unknown";
    /**
     * 经装配器间接守住时,填装配器的仓库相对路径。
     *
     * 有些生成器**没有任何测试直接调它** —— 开场白那 15 段就是:测试调的是装配器
     * `gen-preamble.ts` 的 `genPreamble()`,断言整串输出里含某句话,从不提
     * `genPlanMode` 这个名字。这不是装饰性登记,是真守卫,只是隔了一层。
     *
     * 对账不会因为填了这个字段就放行,它改查两件事(见 resolver-coverage-checks.ts):
     *   1. 装配器真的 import 了本生成器的导出 —— 否则这条路径根本不通
     *   2. 守卫文件真的提到了装配器的导出名 —— 否则它没在走这条路径
     */
    via?: string;
}

export const RESOLVER_COVERAGE: ResolverCoverage[] = [
    {
        file: "scripts/resolvers/gen-anti-shortcut.ts", exports: ["genAntiShortcut"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-autoplan-voice-rules.ts", exports: ["genAutoplanVoiceRules"],
        guards: ["test/codex-agent-generation.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-base-branch-detect.ts", exports: ["genBaseBranchDetect"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-browser-capability-probe.ts",
        exports: ["genBrowserCapabilityProbe"],
        guards: ["test/browser-capability-policy.test.ts"],
        upstream: "parax-unique",
    },
    {
        file: "scripts/resolvers/gen-benefits-from.ts", exports: ["genBenefitsFrom"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-capture-learnings.ts", exports: ["genCaptureLearnings"], guards: ["test/learnings-wiring.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-co-author-trailer.ts", exports: ["genCoAuthorTrailer"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-codegraph-probe.ts", exports: ["genCodegraphProbe"], guards: ["test/codegraph-advisory-contract.test.ts"], upstream: "parax-unique"},
    {file: "scripts/resolvers/gen-confidence-calibration.ts", exports: ["genConfidenceCalibration"], guards: ["test/review-noise-floor.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-counter-evidence.ts", exports: ["genCounterEvidence"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "parax-unique",
    },
    {
        file: "scripts/resolvers/gen-design-runtime.ts", exports: ["genDesignRuntime"],
        guards: ["test/design-shotgun-consumption.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-design-system-policy.ts", exports: ["genDesignSystemPolicy"],
        guards: ["test/design-system-consumption.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-design-html-policy.ts", exports: ["genDesignHtmlPolicy"],
        guards: ["test/design-html-consumption.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-design-review-policy.ts", exports: ["genDesignReviewPolicy"],
        guards: ["test/design-review-ledger.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-design-review-lite.ts", exports: ["genDesignReviewLite"],
        guards: ["test/design-review-ledger.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-exit-plan-mode-gate.ts", exports: ["genExitPlanModeGate"], guards: ["test/exit-plan-mode-gate.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-implementation-parallelism-advisory.ts",
        exports: ["genImplementationParallelismAdvisory"],
        guards: ["test/codex-agent-generation.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-outside-voice.ts", exports: ["genOutsideVoice"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-parax-review-log.ts", exports: ["genParaxReviewLog"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-case-adversarial-review.ts",
        exports: ["genPlanCaseAdversarialReview"],
        guards: ["test/plan-case-voice-rules.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-design-review.ts",
        exports: ["genPlanDesignReview"],
        guards: ["test/plan-design-review-build.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-falsification-gate.ts",
        exports: ["genPlanFalsificationGate", "genPlanGateUnavailable"],
        guards: ["test/codex-agent-generation.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-planning-voice-protocol.ts",
        exports: ["genPlanningVoicePreflight", "genPlanningVoicePass"],
        guards: ["test/autoplan-dual-voice-checks.test.ts", "test/plan-case-voice-rules.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-file-review-report.ts", exports: ["genPlanFileReviewReport"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-question-format.ts", exports: ["genPlanQuestionFormat"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-selection-policy.ts", exports: ["genPlanSelectionPolicy"],
        guards: ["test/plan-discovery.test.ts", "test/plan-selection-prose.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-sections.ts", exports: ["genPlanSections"],
        guards: ["test/resolver-sections-contract.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-preamble.ts", exports: ["genPreamble"], guards: ["test/preamble-assembly.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-prior-learnings.ts", exports: ["genPriorLearnings"], guards: ["test/learnings-wiring.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-qa-methodology.ts", exports: ["genQaMethodology"],
        guards: ["test/qa-skill-contract.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-review-adversarial-step.ts", exports: ["genReviewAdversarialStep"], guards: ["test/adversarial-step-resolver.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-completion-audit.ts", exports: ["genShipPlanVerification", "genCompletionAudit"], guards: ["test/completion-audit-gaps.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-cross-dedup.ts", exports: ["genReviewCrossDedup"], guards: ["test/cross-dedup-contract.test.ts", "test/prose-guards-negative.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-dashboard.ts", exports: ["genReviewDashboard"], guards: ["test/clearance-cases-gate.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-parallel-checklists.ts", exports: ["genChecklistSelection", "genReviewParallelChecklists"], guards: ["test/quality-score-formula.test.ts", "test/ship-version-step.test.ts", "test/codex-agent-generation.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-scope-drift.ts", exports: ["genReviewScopeDrift"], guards: ["test/scope-drift-contract.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-suppressions.ts", exports: ["genReviewSuppressions"], guards: ["test/review-noise-floor.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-sections.ts", exports: ["genSection", "genSectionIndex"], guards: ["test/sections-resolver.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-ship-subagent-protocol.ts", exports: ["genShipSubagentProtocol"],
        guards: ["test/codex-agent-generation.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-tasks-section.ts", exports: ["genTasksSectionEmit", "genTasksSectionAggregate"], guards: ["test/tasks-section.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-test-failure-triage.ts", exports: ["genTestFailureTriage"], guards: ["test/test-failure-triage.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-todos-policy.ts",
        exports: ["genTodosPolicy", "genTodosFormat", "validateTodosSkillAccess"],
        guards: [
            "test/todos-policy.test.ts",
            "test/todos-format-generation.test.ts",
            "test/todos-skill-matrix.test.ts",
        ],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-ai-posture.ts", exports: ["genAiPosture"],
        guards: ["test/parax-ethos-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "parax-unique",
    },
    {
        file: "scripts/resolvers/preamble/gen-artifact-language.ts", exports: ["genArtifactLanguage"],
        guards: ["test/artifact-language-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "parax-unique",
    },
    {file: "scripts/resolvers/preamble/gen-ask-user-format.ts", exports: ["genAskUserFormat"], guards: ["test/resolver-ask-user-format.test.ts", "test/auq-format-checks.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/preamble/gen-completeness.ts", exports: ["genCompleteness"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-completion-status.ts", exports: ["genCompletionStatus"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-confusion-protocol.ts", exports: ["genConfusionProtocol"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-context-health.ts", exports: ["genContextHealth"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-context-recovery.ts",
        exports: ["genContextRecovery", "isContextRecoverable"],
        guards: ["test/context-recovery-wiring.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-explain-prompt.ts", exports: ["genExplainPrompt"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "parax-unique",
    },
    {
        file: "scripts/resolvers/preamble/gen-first-run-guidance.ts", exports: ["genFirstRunGuidance"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-model-overlay.ts", exports: ["genModelOverlay"],
        guards: ["test/preamble-assembly.test.ts", "test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-plan-mode.ts", exports: ["genPlanMode"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-preamble-bash.ts", exports: ["genPreambleBash"],
        guards: ["test/preamble-assembly.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {file: "scripts/resolvers/preamble/gen-question-tuning.ts", exports: ["genQuestionTuning"], guards: ["test/resolver-question-tuning.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/preamble/gen-routing-injection.ts", exports: ["genRoutingInjection"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-search-before-building.ts", exports: ["genSearchBeforeBuilding"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-slug-setup.ts", exports: ["genSlugSetup"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-upgrade-check.ts", exports: ["genUpgradeCheck"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-voice-directive.ts", exports: ["genVoiceDirective"],
        guards: ["test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-writing-style.ts", exports: ["genWritingStyle"],
        guards: ["test/preamble-assembly.test.ts", "test/preamble-sections-contract.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
];
