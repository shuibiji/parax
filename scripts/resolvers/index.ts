/**
 * @fileoverview 登记 Skill 模板占位符及其动态构建函数
 */

import {genPreamble} from "./gen-preamble.ts";
import {genBaseBranchDetect} from "./gen-base-branch-detect.ts";
import {genCodegraphProbe} from "./gen-codegraph-probe.ts";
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
import {genSection, genSectionIndex} from "./gen-sections.ts";
import {genCoAuthorTrailer} from "./gen-co-author-trailer.ts";
import {genTasksSectionAggregate, genTasksSectionEmit} from "./gen-tasks-section.ts";
import {genAutoplanVoiceRules} from "./gen-autoplan-voice-rules.ts";
import {genPlanCaseAdversarialReview} from "./gen-plan-case-adversarial-review.ts";
import {
    genPlanFalsificationGate,
    genPlanGateUnavailable,
} from "./gen-plan-falsification-gate.ts";
import {genShipSubagentProtocol} from "./gen-ship-subagent-protocol.ts";
import {genImplementationParallelismAdvisory} from "./gen-implementation-parallelism-advisory.ts";
import {genPlanSelectionPolicy} from "./gen-plan-selection-policy.ts";
import {genPlanDesignReview} from "./gen-plan-design-review.ts";
import {genTodosPolicy} from "./gen-todos-policy.ts";
import {genDesignRuntime} from "./gen-design-runtime.ts";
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
    // 前言层级或未声明时的空值
    tier: number | null;
    // 宿主中立的 ParaX 运行时根表达式
    runtimeRootVar: string;
    // ParaX 命令目录表达式
    binDir: string;
    // 构建目标模型家族
    model?: string;
    // 构建目标宿主名称
    hostName?: string;
}

// 单个模板占位符的动态构建函数
export type Resolver = (ctx: BuildContext, arg?: string) => string;

// Skill 模板占位符注册表
export const RESOLVERS: Record<string, Resolver> = {
    // 通用前置检查与环境配置
    PREAMBLE: resolvePreamble,

    // 平台与基线分支探测
    BASE_BRANCH_DETECT: (ctx) => genBaseBranchDetect(ctx.skillName),

    // 历史经验检索
    PRIOR_LEARNINGS: () => genPriorLearnings(),
    // 外部复核派发
    OUTSIDE_VOICE: (ctx) => genOutsideVoice(ctx),
    // Autoplan 跨模型复核规则
    AUTOPLAN_VOICE_RULES: (ctx, arg) => genAutoplanVoiceRules(ctx, arg),
    // Plan Case 独立复核
    PLAN_CASE_ADVERSARIAL_REVIEW: (ctx) => genPlanCaseAdversarialReview(ctx),
    // Plan 反证检查
    PLAN_FALSIFICATION_GATE: (ctx) => genPlanFalsificationGate(ctx),
    // Plan 反证检查不可用时的处理
    PLAN_GATE_UNAVAILABLE: (ctx) => genPlanGateUnavailable(ctx),
    // Ship 独立审计派发与等待协议
    SHIP_SUBAGENT_PROTOCOL: (ctx, arg) => genShipSubagentProtocol(ctx, arg),
    // Plan Engineering Review 并行工作区建议
    IMPLEMENTATION_PARALLELISM_ADVISORY: (ctx) =>
        genImplementationParallelismAdvisory(ctx),
    // 项目级计划选择规则
    PLAN_SELECTION_POLICY: (_ctx, arg) => genPlanSelectionPolicy(arg),
    // 缺少前置产物时的继续方式
    BENEFITS_FROM: () => genBenefitsFrom(),
    // 方案反证与外部证据检查
    COUNTER_EVIDENCE: (ctx) => genCounterEvidence(ctx),
    // 可复用经验捕获
    CAPTURE_LEARNINGS: (ctx) => genCaptureLearnings(ctx.skillName),

    // Codegraph 可用性和新鲜度探测
    CODEGRAPH_PROBE: () => genCodegraphProbe(),
    // Plan 诊断问题格式
    PLAN_QUESTION_FORMAT: () => genPlanQuestionFormat(),
    // Plan 正文章节模板
    PLAN_SECTIONS: () => genPlanSections(),
    // 置信度分级规则
    CONFIDENCE_CALIBRATION: () => genConfidenceCalibration(),
    // 评审台账写入规则
    PARAX_REVIEW_LOG: (ctx) => genParaxReviewLog(ctx.skillName),
    // 评审范围漂移检查
    REVIEW_SCOPE_DRIFT: () => genReviewScopeDrift(),
    // 无效评审发现抑制规则
    REVIEW_SUPPRESSIONS: () => genReviewSuppressions(),
    // 常见实现捷径提醒
    ANTI_SHORTCUT: (ctx) => genAntiShortcut(ctx.skillName),
    // 代码评审对抗步骤
    REVIEW_ADVERSARIAL_STEP: () => genReviewAdversarialStep(),
    // Review 完成度审计
    REVIEW_COMPLETION_AUDIT: () => genCompletionAudit("review"),
    // Ship 完成度审计
    SHIP_COMPLETION_AUDIT: () => genCompletionAudit("ship"),
    // Ship 计划验证
    SHIP_PLAN_VERIFICATION: () => genShipPlanVerification(),
    // 评审记录汇总表
    REVIEW_DASHBOARD: (ctx) => genReviewDashboard(ctx.skillName),
    // 测试失败分流
    TEST_FAILURE_TRIAGE: () => genTestFailureTriage(),
    // 跨评审发现去重
    REVIEW_CROSS_DEDUP: () => genReviewCrossDedup(),
    // 并行清单审查
    REVIEW_PARALLEL_CHECKLISTS: (ctx) =>
        genReviewParallelChecklists(ctx.skillName, ctx.hostName ?? "claude"),
    // 实现与评审清单选择
    CHECKLIST_SELECTION: () => genChecklistSelection(),
    // Exit Plan Mode 前置门禁
    EXIT_PLAN_MODE_GATE: () => genExitPlanModeGate(),
    // 计划文件评审报告
    PLAN_FILE_REVIEW_REPORT: () => genPlanFileReviewReport(),
    // 宿主感知的按需分段
    SECTION: (ctx, arg) => genSection(ctx, arg),
    // 宿主感知的分段索引
    SECTION_INDEX: (ctx, arg) => genSectionIndex(ctx, arg),
    // Plan Design Review 图片和运行模式规则
    PLAN_DESIGN_REVIEW: (ctx, arg) => genPlanDesignReview(ctx, arg),
    // 共用设计运行流程
    DESIGN_RUNTIME: (ctx, arg) => genDesignRuntime(ctx, arg),
    // 设计系统产物规则
    DESIGN_SYSTEM_POLICY: (_ctx, arg) => genDesignSystemPolicy(arg),
    // 设计原型源文件和交付规则
    DESIGN_HTML_POLICY: () => genDesignHtmlPolicy(),
    // 运行页面设计评审规则
    DESIGN_REVIEW_POLICY: () => genDesignReviewPolicy(),
    // Ship 静态前端检查规则
    DESIGN_REVIEW_LITE: () => genDesignReviewLite(),
    // QA 范围执行和问题处理规则
    QA_METHODOLOGY: (_ctx, arg) => genQaMethodology(arg),
    // 单阶段任务记录
    TASKS_SECTION_EMIT: (_ctx, arg) => genTasksSectionEmit(arg),
    // Autoplan 跨阶段任务汇总
    TASKS_SECTION_AGGREGATE: () => genTasksSectionAggregate(),
    // 项目待办读写和发布维护规则
    TODOS_POLICY: (_ctx, arg) => genTodosPolicy(arg),
    // 提交合著者签名行
    CO_AUTHOR_TRAILER: (ctx) => genCoAuthorTrailer(ctx),
};

/**
 * 验证前言阶段并生成 PREAMBLE 占位符
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review parax-upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @param ctx 构建上下文
 * @returns 当前 Skill 的完整前言
 */
function resolvePreamble(ctx: BuildContext): string {
    if (ctx.tier === null || !Number.isInteger(ctx.tier) || ctx.tier < 1 || ctx.tier > 2) {
        throw new Error(`invalid preamble-tier ${ctx.tier} in skill "${ctx.skillName}" (must be 1-2)`);
    }
    return genPreamble(ctx.tier, ctx.runtimeRootVar, ctx.binDir, ctx.skillName, ctx.model, ctx.hostName);
}
