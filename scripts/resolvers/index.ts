/**
 * @fileoverview 登记 Skill 模板占位符及其动态构建函数
 */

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
import {genCompletionAudit, genShipPlanVerification} from "./gen-review-completion-audit.ts";
import {genReviewDashboard} from "./gen-review-dashboard.ts";
import {genExitPlanModeGate} from "./gen-exit-plan-mode-gate.ts";
import {genPlanFileReviewReport} from "./gen-plan-file-review-report.ts";
import {genReviewCrossDedup} from "./gen-review-cross-dedup.ts";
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
import {genMakeAiSpeakLikeAHuman} from "./preamble/gen-make-ai-speak-like-a-human.ts";

// 构建时的简洁模式：default 生成完整前言，terse 生成简洁前言
export type ExplainLevel = "default" | "terse";

/**
 * 模板占位符动态构建时使用的上下文
 */
export interface BuildContext {
    // 当前 Skill 目录名
    skillName: string;
    // 前言等级，模板没有声明时为空
    tier: number | null;
    // 各宿主通用的 ParaX 运行时目录写法
    runtimeRootVar: string;
    // ParaX 命令目录表达式
    binDir: string;
    // 构建时的简洁模式
    explainLevel: ExplainLevel;
    // 构建目标的模型类别
    model?: string;
    // 构建目标宿主名称
    hostName?: string;
}

// 单个模板占位符的动态构建函数
type Resolver = (ctx: BuildContext, arg?: string) => string;

// Skill 模板占位符注册表
export const RESOLVERS: Record<string, Resolver> = {
    // 通用前置检查与环境配置
    PREAMBLE: resolvePreamble,

    /**
     * 在模板渲染阶段生成自然表达规则
     * @returns 供未加载完整前言的 Skills 消费的通用规则
     */
    MAKE_AI_SPEAK_LIKE_A_HUMAN: () => genMakeAiSpeakLikeAHuman(),

    /**
     * 在模板渲染阶段生成平台与基线分支探测内容
     * @param ctx 构建上下文
     * @returns 供引用 BASE_BRANCH_DETECT 的 Skill 消费的正文
     */
    BASE_BRANCH_DETECT: (ctx) => genBaseBranchDetect(ctx.skillName),

    /**
     * 在模板渲染阶段生成历史经验检索内容
     * @param ctx 构建上下文
     * @returns 供引用 PRIOR_LEARNINGS 的 Skill 消费的正文
     */
    PRIOR_LEARNINGS: (ctx) => genPriorLearnings(ctx.hostName ?? "claude"),
    /**
     * 在模板渲染阶段生成项目决定读取内容
     * @returns 供 Plan、Plan Review 和 Plan Design Review 消费的历史决定规则
     */
    PRIOR_DECISIONS: () => genPriorDecisions(),
    /**
     * 在模板渲染阶段生成外部复核派发内容
     * @param ctx 构建上下文
     * @returns 供引用 OUTSIDE_VOICE 的 Skill 消费的正文
     */
    OUTSIDE_VOICE: (ctx) => genOutsideVoice(ctx),
    /**
     * 在模板渲染阶段生成 Autoplan 跨模型复核规则
     * @param ctx 构建上下文
     * @param arg 占位符参数
     * @returns 供 Autoplan 消费的正文
     */
    AUTOPLAN_VOICE_RULES: (ctx, arg) => genAutoplanVoiceRules(ctx, arg),
    /**
     * 在模板渲染阶段生成 Plan Case Review 独立复核内容
     * @param ctx 构建上下文
     * @returns 供 Plan Case Review 消费的正文
     */
    PLAN_CASE_ADVERSARIAL_REVIEW: (ctx) => genPlanCaseAdversarialReview(ctx),
    /**
     * 在模板渲染阶段生成 Plan 单次独立复核规则
     * @param ctx 构建上下文
     * @returns 供 Plan 消费的正文
     */
    PLAN_INDEPENDENT_REVIEW: (ctx) => genPlanIndependentReview(ctx),
    /**
     * 在模板渲染阶段生成 Plan Direction 产物和规格复核内容
     * @param ctx 构建上下文
     * @returns 供 Plan Review 消费的范围方向规则
     */
    PLAN_DIRECTION: (ctx) => genPlanDirection(ctx),
    /**
     * 在模板渲染阶段生成 Plan Review 按需复用 Plan 需求梳理阶段的规则
     * @returns 供 Plan Review 消费的受限子流程
     */
    PLAN_REVIEW_REQUIREMENT_CLARIFICATION: () => genPlanReviewRequirementClarification(),
    /**
     * 在模板渲染阶段生成 Ship 独立审计派发与等待协议
     * @param ctx 构建上下文
     * @param arg 占位符参数
     * @returns 供 Ship 消费的正文
     */
    SHIP_SUBAGENT_PROTOCOL: (ctx, arg) => genShipSubagentProtocol(ctx, arg),
    /**
     * 在模板渲染阶段生成 Plan Engineering Review 并行工作区建议
     * @param ctx 构建上下文
     * @returns 供 Plan Engineering Review 消费的正文
     */
    IMPLEMENTATION_PARALLELISM_ADVISORY: (ctx) =>
        genImplementationParallelismAdvisory(ctx),
    /**
     * 在模板渲染阶段生成项目级计划选择规则
     * @param _ctx 未使用的构建上下文
     * @param arg 占位符参数
     * @returns 供引用 PLAN_SELECTION_POLICY 的 Skill 消费的正文
     */
    PLAN_SELECTION_POLICY: (_ctx, arg) => genPlanSelectionPolicy(arg),
    /**
     * 在模板渲染阶段生成缺少前置产物时的继续方式
     * @returns 供引用 BENEFITS_FROM 的 Skill 消费的正文
     */
    BENEFITS_FROM: () => genBenefitsFrom(),
    /**
     * 在模板渲染阶段生成方案反证与外部证据检查内容
     * @param ctx 构建上下文
     * @returns 供引用 COUNTER_EVIDENCE 的 Skill 消费的正文
     */
    COUNTER_EVIDENCE: (ctx) => genCounterEvidence(ctx),
    /**
     * 在模板渲染阶段生成可复用经验捕获内容
     * @param ctx 构建上下文
     * @returns 供引用 CAPTURE_LEARNINGS 的 Skill 消费的正文
     */
    CAPTURE_LEARNINGS: (ctx) => genCaptureLearnings(ctx.skillName),
    /**
     * 在模板渲染阶段生成项目决定记录内容
     * @param ctx 构建上下文
     * @returns 供 Plan、Plan Review 和 Plan Design Review 消费的长期决定规则
     */
    CAPTURE_DECISIONS: (ctx) => genCaptureDecisions(ctx.skillName),

    /**
     * 在模板渲染阶段生成 Plan 诊断问题格式
     * @returns 供 Plan 消费的正文
     */
    PLAN_QUESTION_FORMAT: () => genPlanQuestionFormat(),
    /**
     * 在模板渲染阶段生成 Plan 正文章节模板
     * @returns 供 Plan 消费的正文
     */
    PLAN_SECTIONS: () => genPlanSections(),
    /**
     * 在模板渲染阶段生成置信度分级规则
     * @returns 供引用 CONFIDENCE_CALIBRATION 的 Skill 消费的正文
     */
    CONFIDENCE_CALIBRATION: () => genConfidenceCalibration(),
    /**
     * 在模板渲染阶段生成评审台账写入规则
     * @param ctx 构建上下文
     * @returns 供评审系列 Skill 消费的正文
     */
    PARAX_REVIEW_LOG: (ctx) => genParaxReviewLog(ctx.skillName),
    /**
     * 在模板渲染阶段生成评审范围漂移检查内容
     * @returns 供 Review 和 Ship 消费的正文
     */
    REVIEW_SCOPE_DRIFT: () => genReviewScopeDrift(),
    /**
     * 在模板渲染阶段生成无效评审发现抑制规则
     * @returns 供 Review 和 Ship 消费的正文
     */
    REVIEW_SUPPRESSIONS: () => genReviewSuppressions(),
    /**
     * 在模板渲染阶段生成常见实现捷径提醒
     * @param ctx 构建上下文
     * @returns 供引用 ANTI_SHORTCUT 的 Skill 消费的正文
     */
    ANTI_SHORTCUT: (ctx) => genAntiShortcut(ctx.skillName),
    /**
     * 在模板渲染阶段生成代码评审对抗步骤
     * @returns 供 Review 和 Ship 消费的正文
     */
    REVIEW_ADVERSARIAL_STEP: () => genReviewAdversarialStep(),
    /**
     * 在模板渲染阶段生成 Review 完成度审计内容
     * @returns 供 Review 消费的正文
     */
    REVIEW_COMPLETION_AUDIT: () => genCompletionAudit("review"),
    /**
     * 在模板渲染阶段生成 Ship 完成度审计内容
     * @returns 供 Ship 消费的正文
     */
    SHIP_COMPLETION_AUDIT: () => genCompletionAudit("ship"),
    /**
     * 在模板渲染阶段生成 Ship 计划验证内容
     * @returns 供 Ship 消费的正文
     */
    SHIP_PLAN_VERIFICATION: () => genShipPlanVerification(),
    /**
     * 在模板渲染阶段生成评审记录汇总表
     * @param ctx 构建上下文
     * @returns 供计划评审 Skill 和 Ship 消费的正文
     */
    REVIEW_DASHBOARD: (ctx) => genReviewDashboard(ctx.skillName),
    /**
     * 在模板渲染阶段生成测试失败分流内容
     * @returns 供引用 TEST_FAILURE_TRIAGE 的 Skill 消费的正文
     */
    TEST_FAILURE_TRIAGE: () => genTestFailureTriage(),
    /**
     * 在模板渲染阶段生成跨评审发现去重规则
     * @returns 供 Review 和 Ship 消费的正文
     */
    REVIEW_CROSS_DEDUP: () => genReviewCrossDedup(),
    /**
     * 在模板渲染阶段生成并行清单审查内容
     * @param ctx 构建上下文
     * @returns 供 Review 和 Ship 消费的正文
     */
    REVIEW_PARALLEL_CHECKLISTS: (ctx) =>
        genReviewParallelChecklists(ctx.skillName, ctx.hostName ?? "claude"),
    /**
     * 在模板渲染阶段生成实现与评审清单选择内容
     * @returns 供 Checklists 消费的正文
     */
    CHECKLIST_SELECTION: () => genChecklistSelection(),
    /**
     * 在模板渲染阶段生成 Exit Plan Mode 前置门禁
     * @param ctx 构建上下文
     * @returns 供计划评审 Skill 和 Codex 消费的正文
     */
    EXIT_PLAN_MODE_GATE: (ctx) => genExitPlanModeGate(ctx.skillName),
    /**
     * 在模板渲染阶段生成计划文件评审报告内容
     * @param ctx 构建上下文
     * @returns 供计划评审 Skill 和 Codex 消费的正文
     */
    PLAN_FILE_REVIEW_REPORT: (ctx) => genPlanFileReviewReport(ctx.skillName),
    /**
     * 在模板渲染阶段按宿主生成按需分段
     * @param ctx 构建上下文
     * @param arg 分段名称
     * @returns 供引用 SECTION 的 Skill 消费的正文
     */
    SECTION: (ctx, arg) => genSection(ctx, arg),
    /**
     * 在模板渲染阶段按宿主生成分段索引
     * @param ctx 构建上下文
     * @param arg 分段索引参数
     * @returns 供引用 SECTION_INDEX 的 Skill 消费的正文
     */
    SECTION_INDEX: (ctx, arg) => genSectionIndex(ctx, arg),
    // 设计系列 Skill 共用的交互规则、图片流程与可选独立建议
    UX_PRINCIPLES: genUXPrinciples,
    DESIGN_SETUP: genDesignSetup,
    DESIGN_SHOTGUN_LOOP: genDesignShotgunLoop,
    DESIGN_OUTSIDE_VOICES: genDesignOutsideVoices,
    /**
     * 在模板渲染阶段生成共用设计运行流程
     * @param ctx 构建上下文
     * @param arg 占位符参数
     * @returns 供设计系列 Skill 消费的正文
     */
    DESIGN_RUNTIME: (ctx, arg) => genDesignRuntime(ctx, arg),
    /**
     * 在模板渲染阶段生成设计系统产物规则
     * @param _ctx 未使用的构建上下文
     * @param arg 占位符参数
     * @returns 供设计系列 Skill 和 Review 消费的正文
     */
    DESIGN_SYSTEM_POLICY: (_ctx, arg) => genDesignSystemPolicy(arg),
    /**
     * 在模板渲染阶段生成设计原型源文件和交付规则
     * @param ctx 构建上下文
     * @returns 供 Design HTML 消费的正文
     */
    DESIGN_HTML_POLICY: (ctx) => genDesignHtmlPolicy(ctx.hostName ?? "claude"),
    /**
     * 在模板渲染阶段生成运行页面设计评审规则
     * @param ctx 构建上下文
     * @returns 供 Design Review 消费的正文
     */
    DESIGN_REVIEW_POLICY: (ctx) => genDesignReviewPolicy(ctx.hostName ?? "claude"),
    /**
     * 在模板渲染阶段生成 Ship 静态前端检查规则
     * @param ctx 构建上下文
     * @returns 供 Ship 消费的正文
     */
    DESIGN_REVIEW_LITE: (ctx) => genDesignReviewLite(ctx.hostName ?? "claude"),
    /**
     * 在模板渲染阶段生成 QA 范围执行和问题处理规则
     * @param _ctx 未使用的构建上下文
     * @param arg 占位符参数
     * @returns 供 QA 系列 Skill 和 Ship 消费的正文
     */
    QA_METHODOLOGY: (_ctx, arg) => genQaMethodology(arg),
    /**
     * 在模板渲染阶段生成单阶段任务记录内容
     * @param _ctx 未使用的构建上下文
     * @param arg 占位符参数
     * @returns 供评审系列 Skill 消费的正文
     */
    TASKS_SECTION_EMIT: (_ctx, arg) => genTasksSectionEmit(arg),
    /**
     * 在模板渲染阶段生成阶段任务产物发布内容
     * @param _ctx 未使用的构建上下文
     * @param arg 占位符参数
     * @returns 供评审系列 Skill 在计划发布后消费的正文
     */
    PHASE_TASKS_PUBLISH: (_ctx, arg) => genPhaseTasksPublish(arg),
    /**
     * 在模板渲染阶段生成 Autoplan 跨阶段任务汇总内容
     * @returns 供 Autoplan 消费的正文
     */
    TASKS_SECTION_AGGREGATE: () => genTasksSectionAggregate(),
    /**
     * 在模板渲染阶段生成项目待办读写和发布维护规则
     * @param _ctx 未使用的构建上下文
     * @param arg 占位符参数
     * @returns 供引用 TODOS_POLICY 的 Skill 消费的正文
     */
    TODOS_POLICY: (_ctx, arg) => genTodosPolicy(arg),
    /**
     * 在模板渲染阶段生成提交合著者签名行
     * @param ctx 构建上下文
     * @returns 供引用 CO_AUTHOR_TRAILER 的 Skill 消费的正文
     */
    CO_AUTHOR_TRAILER: (ctx) => genCoAuthorTrailer(ctx),
};

/**
 * 验证前言阶段并生成 PREAMBLE 占位符
 *
 * 由 design-review plan-case-review ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun plan-design-review
 * design-html implement 和 learn Skills 消费
 * @param ctx 构建上下文
 * @returns 当前 Skill 的完整前言
 */
function resolvePreamble(ctx: BuildContext): string {
    if (ctx.tier === null || !Number.isInteger(ctx.tier) || ctx.tier < 1 || ctx.tier > 2) {
        throw new Error(`invalid preamble-tier ${ctx.tier} in skill "${ctx.skillName}" (must be 1-2)`);
    }
    return genPreamble(ctx.tier, ctx.runtimeRootVar, ctx.binDir, ctx.skillName, ctx.explainLevel, ctx.model, ctx.hostName);
}
