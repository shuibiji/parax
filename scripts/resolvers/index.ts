/**
 * @fileoverview 登记 Skill 模板占位符及其动态构建函数
 */

import {genBrowserCapabilityProbe} from "./gen-browser-capability-probe.ts";
import {genPreamble} from "./gen-preamble.ts";
import {genBaseBranchDetect} from "./gen-base-branch-detect.ts";
import {genPlanQuestionFormat} from "./gen-plan-question-format.ts";
import {genPlanSections} from "./gen-plan-sections.ts";
import {genBenefitsFrom} from "./gen-benefits-from.ts";
import {genCounterEvidence} from "./gen-counter-evidence.ts";
import {genConfidenceCalibration} from "./gen-confidence-calibration.ts";
import {genParaxReviewLog} from "./gen-parax-review-log.ts";
import {genReviewScopeDrift} from "./gen-review-scope-drift.ts";
import {genReviewSuppressions} from "./gen-review-suppressions.ts";
import {genAntiShortcut} from "./gen-anti-shortcut.ts";
import {genReviewAdversarialStep} from "./gen-review-adversarial-step.ts";
import {genOutsideVoice} from "./gen-outside-voice.ts";
import {genCompletionAudit, genShipPlanVerification, SHIP_GATE} from "./gen-review-completion-audit.ts";
import {genReviewDashboard} from "./gen-review-dashboard.ts";
import {genExitPlanModeGate} from "./gen-exit-plan-mode-gate.ts";
import {genPlanFileReviewReport} from "./gen-plan-file-review-report.ts";
import {genChecklistSelection, genReviewParallelChecklists} from "./gen-review-parallel-checklists.ts";
import {genTestFailureTriage} from "./gen-test-failure-triage.ts";
import {genPriorLearnings} from "./gen-prior-learnings.ts";
import {genCaptureLearnings} from "./gen-capture-learnings.ts";
import {genPriorDecisions} from "./gen-prior-decisions.ts";
import {genCaptureDecisions} from "./gen-capture-decisions.ts";
import {genSection, genSectionIndex} from "./gen-sections.ts";
import {genCoAuthorTrailer} from "./gen-co-author-trailer.ts";
import {
    genPhaseTasksPublish,
    genTasksSectionAggregate,
    genTasksSectionEmit,
} from "./gen-tasks-section.ts";
import {genAutoplanVoiceRules} from "./gen-autoplan-voice-rules.ts";
import {genPlanCaseAdversarialReview} from "./gen-plan-case-adversarial-review.ts";
import {genPlanIndependentReview} from "./gen-plan-independent-review.ts";
import {genPlanDirection} from "./gen-plan-direction.ts";
import {genPlanReviewRequirementClarification} from "./gen-plan-review-requirement-clarification.ts";
import {genShipSubagentProtocol} from "./gen-ship-subagent-protocol.ts";
import {genImplementationParallelismAdvisory} from "./gen-implementation-parallelism-advisory.ts";
import {genPlanSelectionPolicy} from "./gen-plan-selection-policy.ts";
import {genTodosPolicy} from "./gen-todos-policy.ts";
import {
    genDesignCapability,
    genDesignRuntime,
    genDesignSetup,
    genDesignShotgunLoop,
    genDesignOutsideVoices,
    genUXPrinciples,
} from "./gen-design-runtime.ts";
import {genDesignSystemPolicy} from "./gen-design-system-policy.ts";
import {genDesignHtmlPolicy} from "./gen-design-html-policy.ts";
import {genDesignReviewPolicy} from "./gen-design-review-policy.ts";
import {genQaMethodology} from "./gen-qa-methodology.ts";
import {genDesignReviewLite} from "./gen-design-review-lite.ts";

/**
 * 模板占位符动态构建时使用的上下文
 */
export interface BuildContext {
    // 当前 Skill 目录名
    skillName: string;
    // 调用方传入的前言等级，null 表示没有等级
    tier: number | null;
    // 各宿主通用的 ParaX 运行时目录写法
    runtimeRootVar: string;
    // ParaX 命令目录前缀，末尾带斜杠
    binDir: string;
    // 构建目标的模型类别
    model?: string;
    // 构建目标宿主名称
    hostName?: string;
}

// 单个模板占位符的动态构建函数
type Resolver = (ctx: BuildContext, arg?: string) => string;

// Skill 模板占位符注册表
export const RESOLVERS: Record<string, Resolver> = {
    PREAMBLE: resolvePreamble,
    BROWSE_CAPABILITY_GATE: (ctx) => genBrowserCapabilityProbe("browse", ctx.hostName ?? "claude"),
    BASE_BRANCH_DETECT: (ctx) => genBaseBranchDetect(ctx.skillName),
    PRIOR_LEARNINGS: genPriorLearnings,
    PRIOR_DECISIONS: genPriorDecisions,
    REVIEW_HOST: (ctx) => ctx.hostName ?? "claude",
    OUTSIDE_VOICE: genOutsideVoice,
    AUTOPLAN_VOICE_RULES: genAutoplanVoiceRules,
    PLAN_CASE_ADVERSARIAL_REVIEW: genPlanCaseAdversarialReview,
    PLAN_INDEPENDENT_REVIEW: genPlanIndependentReview,
    PLAN_DIRECTION: genPlanDirection,
    PLAN_REVIEW_REQUIREMENT_CLARIFICATION: (ctx) => genPlanReviewRequirementClarification(ctx.hostName),
    SHIP_SUBAGENT_PROTOCOL: genShipSubagentProtocol,
    IMPLEMENTATION_PARALLELISM_ADVISORY: genImplementationParallelismAdvisory,
    PLAN_SELECTION_POLICY: (_ctx, arg) => genPlanSelectionPolicy(arg),
    BENEFITS_FROM: (ctx) => genBenefitsFrom(ctx.hostName),
    COUNTER_EVIDENCE: genCounterEvidence,
    CAPTURE_LEARNINGS: (ctx) => genCaptureLearnings(ctx.skillName),
    CAPTURE_DECISIONS: (ctx) => genCaptureDecisions(ctx.skillName),
    PLAN_QUESTION_FORMAT: genPlanQuestionFormat,
    PLAN_SECTIONS: genPlanSections,
    CONFIDENCE_CALIBRATION: genConfidenceCalibration,
    PARAX_REVIEW_LOG: (ctx) => genParaxReviewLog(ctx.skillName),
    REVIEW_SCOPE_DRIFT: genReviewScopeDrift,
    REVIEW_SUPPRESSIONS: genReviewSuppressions,
    ANTI_SHORTCUT: (ctx) => genAntiShortcut(ctx.skillName, ctx.hostName),
    REVIEW_ADVERSARIAL_STEP: (ctx) => genReviewAdversarialStep(ctx.hostName),
    REVIEW_COMPLETION_AUDIT: () => genCompletionAudit("review"),
    SHIP_COMPLETION_AUDIT: () => genCompletionAudit("ship").split("\n").map(line => line ? `> ${line}` : ">").join("\n"),
    SHIP_COMPLETION_GATE: () => SHIP_GATE,
    SHIP_PLAN_VERIFICATION: genShipPlanVerification,
    REVIEW_DASHBOARD: (ctx) => genReviewDashboard(ctx.skillName),
    TEST_FAILURE_TRIAGE: genTestFailureTriage,
    REVIEW_PARALLEL_CHECKLISTS: (ctx) => genReviewParallelChecklists(ctx.skillName, ctx.hostName),
    CHECKLIST_SELECTION: genChecklistSelection,
    EXIT_PLAN_MODE_GATE: (ctx) => genExitPlanModeGate(ctx.skillName, ctx.hostName),
    PLAN_FILE_REVIEW_REPORT: (ctx) => genPlanFileReviewReport(ctx.skillName),
    SECTION: genSection,
    SECTION_INDEX: genSectionIndex,
    UX_PRINCIPLES: genUXPrinciples,
    DESIGN_CAPABILITY: genDesignCapability,
    DESIGN_SETUP: genDesignSetup,
    DESIGN_SHOTGUN_LOOP: genDesignShotgunLoop,
    DESIGN_OUTSIDE_VOICES: genDesignOutsideVoices,
    DESIGN_RUNTIME: genDesignRuntime,
    DESIGN_SYSTEM_POLICY: (_ctx, arg) => genDesignSystemPolicy(arg),
    DESIGN_HTML_POLICY: (ctx, stage) => genDesignHtmlPolicy(ctx.hostName ?? "claude", stage),
    DESIGN_REVIEW_POLICY: (ctx) => genDesignReviewPolicy(ctx.hostName ?? "claude"),
    DESIGN_REVIEW_LITE: (ctx) => genDesignReviewLite(ctx.hostName ?? "claude"),
    QA_METHODOLOGY: (ctx, arg) => genQaMethodology(arg, ctx.hostName),
    TASKS_SECTION_EMIT: (_ctx, arg) => genTasksSectionEmit(arg),
    PHASE_TASKS_PUBLISH: (_ctx, arg) => genPhaseTasksPublish(arg),
    TASKS_SECTION_AGGREGATE: genTasksSectionAggregate,
    TODOS_POLICY: (_ctx, arg) => genTodosPolicy(arg),
    CO_AUTHOR_TRAILER: genCoAuthorTrailer,
};

/**
 * 按等级生成前言，browse 使用一级，其余带前言的入口使用二级
 * @param ctx 构建上下文
 * @returns 当前模板的前言文本
 */
function resolvePreamble(ctx: BuildContext): string {
    if (ctx.tier !== 1 && ctx.tier !== 2) {
        throw new Error(`invalid preamble-tier ${ctx.tier} in skill "${ctx.skillName}" (must be 1-2)`);
    }
    return genPreamble(ctx.tier, ctx.runtimeRootVar, ctx.binDir, ctx.skillName, ctx.model, ctx.hostName);
}
