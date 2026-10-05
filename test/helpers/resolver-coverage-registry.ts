/**
 * @fileoverview 登记每个解析器生成器的覆盖证据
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
     * 记录与上游的比对状态
     *
     * `compared` 表示已完成比对，`parax-unique` 表示上游没有对应机制，
     * `unknown` 表示尚未比对
     */
    upstream: "compared" | "parax-unique" | "unknown";
    /**
     * 记录提供间接守卫的装配器路径
     *
     * 对账同时验证装配器导入了生成器，并由守卫文件调用装配器导出
     */
    via?: string;
}

export const RESOLVER_COVERAGE: ResolverCoverage[] = [
    {
        file: "scripts/resolvers/gen-anti-shortcut.ts", exports: ["genAntiShortcut"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-anti-shortcut.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-autoplan-voice-rules.ts", exports: ["genAutoplanVoiceRules"],
        guards: ["test/codex-agent-generation.test.ts", "test/gen-autoplan-voice-rules.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-base-branch-detect.ts", exports: ["genBaseBranchDetect"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-base-branch-detect.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-browser-capability-probe.ts",
        exports: ["genBrowserCapabilityProbe"],
        guards: ["test/browser-capability-policy.test.ts", "test/gen-browser-capability-probe.test.ts"],
        upstream: "parax-unique",
    },
    {
        file: "scripts/resolvers/gen-benefits-from.ts", exports: ["genBenefitsFrom"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-benefits-from.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-capture-decisions.ts", exports: ["genCaptureDecisions"],
        guards: ["test/plan-design-review-contract.test.ts", "test/gen-capture-decisions.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-capture-learnings.ts", exports: ["genCaptureLearnings"], guards: ["test/learnings-wiring.test.ts", "test/gen-capture-learnings.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-co-author-trailer.ts", exports: ["genCoAuthorTrailer"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-co-author-trailer.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-codegraph-probe.ts", exports: ["genCodegraphProbe"], guards: ["test/codegraph-advisory-contract.test.ts", "test/gen-codegraph-probe.test.ts"], upstream: "parax-unique"},
    {file: "scripts/resolvers/gen-confidence-calibration.ts", exports: ["genConfidenceCalibration"], guards: ["test/review-noise-floor.test.ts", "test/gen-confidence-calibration.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-counter-evidence.ts", exports: ["genCounterEvidence"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-counter-evidence.test.ts"],
        upstream: "parax-unique",
    },
    {
        file: "scripts/resolvers/gen-design-runtime.ts", exports: ["genDesignRuntime", "genDesignSetup", "genDesignShotgunLoop", "genDesignOutsideVoices", "genUXPrinciples"],
        guards: ["test/design-shotgun-consumption.test.ts", "test/plan-design-review-build.test.ts", "test/gen-design-runtime.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-design-system-policy.ts", exports: ["genDesignSystemPolicy"],
        guards: ["test/design-system-consumption.test.ts", "test/gen-design-system-policy.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-design-html-policy.ts", exports: ["genDesignHtmlPolicy"],
        guards: ["test/design-html-consumption.test.ts", "test/gen-design-html-policy.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-design-review-policy.ts", exports: ["genDesignReviewPolicy"],
        guards: ["test/gen-design-review-policy.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-design-review-lite.ts", exports: ["genDesignReviewLite"],
        guards: ["test/design-review-ledger.test.ts", "test/gen-design-review-lite.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-exit-plan-mode-gate.ts", exports: ["genExitPlanModeGate"], guards: ["test/exit-plan-mode-gate.test.ts", "test/gen-exit-plan-mode-gate.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-implementation-parallelism-advisory.ts",
        exports: ["genImplementationParallelismAdvisory"],
        guards: ["test/codex-agent-generation.test.ts", "test/gen-implementation-parallelism-advisory.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-outside-voice.ts", exports: ["genOutsideVoice"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-outside-voice.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-parax-review-log.ts", exports: ["genParaxReviewLog"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-parax-review-log.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-case-adversarial-review.ts",
        exports: ["genPlanCaseAdversarialReview"],
        guards: ["test/plan-case-voice-rules.test.ts", "test/gen-plan-case-adversarial-review.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-independent-review.ts",
        exports: ["genPlanIndependentReview"],
        guards: ["test/plan-common-mechanisms.test.ts", "test/codex-agent-generation.test.ts", "test/gen-plan-independent-review.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-planning-voice-protocol.ts",
        exports: ["genPlanningVoicePreflight", "genPlanningVoicePass"],
        guards: ["test/autoplan-dual-voice-checks.test.ts", "test/plan-case-voice-rules.test.ts", "test/gen-planning-voice-protocol.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-file-review-report.ts", exports: ["genPlanFileReviewReport"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-plan-file-review-report.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-question-format.ts", exports: ["genPlanQuestionFormat"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-plan-question-format.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-selection-policy.ts", exports: ["genPlanSelectionPolicy"],
        guards: ["test/plan-discovery.test.ts", "test/plan-selection-prose.test.ts", "test/gen-plan-selection-policy.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-sections.ts", exports: ["genPlanSections"],
        guards: ["test/resolver-sections-contract.test.ts", "test/gen-plan-sections.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-preamble.ts", exports: ["genPreamble"], guards: ["test/preamble-assembly.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-prior-decisions.ts", exports: ["genPriorDecisions"],
        guards: ["test/plan-design-review-contract.test.ts", "test/gen-prior-decisions.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-prior-learnings.ts", exports: ["genPriorLearnings"], guards: ["test/learnings-wiring.test.ts", "test/gen-prior-learnings.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-qa-methodology.ts", exports: ["genQaMethodology"],
        guards: ["test/qa-skill-contract.test.ts", "test/gen-qa-methodology.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-review-adversarial-step.ts", exports: ["genReviewAdversarialStep"], guards: ["test/adversarial-step-resolver.test.ts", "test/gen-review-adversarial-step.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-completion-audit.ts", exports: ["genShipPlanVerification", "genCompletionAudit"], guards: ["test/completion-audit-gaps.test.ts", "test/gen-review-completion-audit.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-cross-dedup.ts", exports: ["genReviewCrossDedup"], guards: ["test/cross-dedup-contract.test.ts", "test/prose-guards-negative.test.ts", "test/gen-review-cross-dedup.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-dashboard.ts", exports: ["genReviewDashboard"], guards: ["test/clearance-cases-gate.test.ts", "test/gen-review-dashboard.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-parallel-checklists.ts", exports: ["genChecklistSelection", "genReviewParallelChecklists"], guards: ["test/quality-score-formula.test.ts", "test/ship-version-step.test.ts", "test/codex-agent-generation.test.ts", "test/gen-review-parallel-checklists.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-scope-drift.ts", exports: ["genReviewScopeDrift"], guards: ["test/scope-drift-contract.test.ts", "test/gen-review-scope-drift.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-review-suppressions.ts", exports: ["genReviewSuppressions"], guards: ["test/review-noise-floor.test.ts", "test/gen-review-suppressions.test.ts"], upstream: "compared"},
    {file: "scripts/resolvers/gen-sections.ts", exports: ["genSection", "genSectionIndex"], guards: ["test/sections-resolver.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-ship-subagent-protocol.ts", exports: ["genShipSubagentProtocol"],
        guards: ["test/codex-agent-generation.test.ts", "test/gen-ship-subagent-protocol.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-tasks-section.ts",
        exports: ["genPhaseTasksPublish", "genTasksSectionAggregate", "genTasksSectionEmit"],
        guards: ["test/tasks-section.test.ts"],
        upstream: "compared",
    },
    {file: "scripts/resolvers/gen-test-failure-triage.ts", exports: ["genTestFailureTriage"], guards: ["test/test-failure-triage.test.ts", "test/gen-test-failure-triage.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/gen-todos-policy.ts",
        exports: ["genTodosPolicy", "genTodosFormat", "validateTodosSkillAccess"],
        guards: ["test/todos-policy.test.ts", "test/todos-format-generation.test.ts", "test/todos-skill-matrix.test.ts", "test/gen-todos-policy.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-ai-is-a-dumbass.ts", exports: ["genAiIsADumbass"],
        guards: ["test/parax-ethos-contract.test.ts", "test/gen-ai-is-a-dumbass.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "parax-unique",
    },
    {
        file: "scripts/resolvers/preamble/gen-make-ai-speak-like-a-human.ts",
        exports: ["genMakeAiSpeakLikeAHuman"],
        guards: ["test/parax-ethos-contract.test.ts", "test/artifact-language-contract.test.ts", "test/gen-make-ai-speak-like-a-human.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "parax-unique",
    },
    {
        file: "scripts/resolvers/preamble/gen-tool-selection.ts", exports: ["genToolSelection"],
        guards: ["test/preamble-assembly.test.ts", "test/gen-tool-selection.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "parax-unique",
    },
    {file: "scripts/resolvers/preamble/gen-ask-user-format.ts", exports: ["genAskUserFormat"], guards: ["test/resolver-ask-user-format.test.ts", "test/auq-format-checks.test.ts", "test/gen-ask-user-format.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/preamble/gen-completeness.ts", exports: ["genCompleteness"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-completeness.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-completion-status.ts", exports: ["genCompletionStatus"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-completion-status.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-confusion-protocol.ts", exports: ["genConfusionProtocol"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-confusion-protocol.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-context-health.ts", exports: ["genContextHealth"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-context-health.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-context-recovery.ts",
        exports: ["genContextRecovery", "isContextRecoverable"],
        guards: ["test/context-recovery-wiring.test.ts", "test/gen-context-recovery.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-explain-prompt.ts", exports: ["genExplainPrompt"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-explain-prompt.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "parax-unique",
    },
    {
        file: "scripts/resolvers/preamble/gen-first-run-guidance.ts", exports: ["genFirstRunGuidance"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-first-run-guidance.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-model-overlay.ts", exports: ["genModelOverlay"],
        guards: ["test/preamble-assembly.test.ts", "test/preamble-sections-contract.test.ts", "test/gen-model-overlay.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-plan-mode.ts", exports: ["genPlanMode"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-plan-mode.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-preamble-bash.ts", exports: ["genPreambleBash"],
        guards: ["test/preamble-assembly.test.ts", "test/gen-preamble-bash.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {file: "scripts/resolvers/preamble/gen-question-tuning.ts", exports: ["genQuestionTuning"], guards: ["test/resolver-question-tuning.test.ts"], upstream: "compared"},
    {
        file: "scripts/resolvers/preamble/gen-routing-injection.ts", exports: ["genRoutingInjection"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-routing-injection.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-search-before-building.ts", exports: ["genSearchBeforeBuilding"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-search-before-building.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-slug-setup.ts", exports: ["genSlugSetup"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-slug-setup.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-upgrade-check.ts", exports: ["genUpgradeCheck"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-upgrade-check.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-voice-directive.ts", exports: ["genVoiceDirective"],
        guards: ["test/preamble-sections-contract.test.ts", "test/gen-voice-directive.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/preamble/gen-writing-style.ts", exports: ["genWritingStyle"],
        guards: ["test/preamble-assembly.test.ts", "test/preamble-sections-contract.test.ts", "test/gen-writing-style.test.ts"],
        via: "scripts/resolvers/gen-preamble.ts",
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-direction.ts", exports: ["genPlanDirection"],
        guards: ["test/gen-plan-direction.test.ts"],
        upstream: "compared",
    },
    {
        file: "scripts/resolvers/gen-plan-review-requirement-clarification.ts", exports: ["genPlanReviewRequirementClarification"],
        guards: ["test/gen-plan-review-requirement-clarification.test.ts"],
        upstream: "compared",
    },
];
