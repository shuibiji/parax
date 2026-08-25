/**
 * @fileoverview 占位符总表:{{占位符名}} 对应哪个生成函数。
 *
 * skill 模板里写 {{PREAMBLE}} 这种占位符,构建时得知道换成什么。构建器
 * (gen-skill-docs.ts)拿正则把模板里所有占位符扫出来,然后按这张表去找对应的
 * 生成函数。**表里没有的名字直接构建报错**,不会静默留在产物里。
 *
 * 每个生成函数拿到一份构建上下文(当前 skill 名、tier、路径前缀、模型),
 * 返回一段文本换上去。要按 skill 出不同内容的,就把 ctx.skillName 传进生成器
 * 里自己分支——OUTSIDE_VOICE、ANTI_SHORTCUT、COUNTER_EVIDENCE 都是这么干的。
 *
 * "整段不出"有两种做法:模板里干脆不写那个占位符(最常见);或者生成函数自己
 * 按 skill 名返回空串——COUNTER_EVIDENCE 就是这么干的,不在它名单里的 skill
 * 拿到空串。注册表这一层没有额外的门控开关,也不需要。
 *
 * 消费方:scripts/gen-skill-docs.ts —— 构建时来这里查表。不注入任何 skill,
 * 是纯代码模块。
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
import {genTasksSectionEmit, genTasksSectionAggregate} from "./gen-tasks-section.ts";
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

/** 构建上下文:resolver 解析时可用的事实。字段只放当前用得上的。 */
export interface BuildContext {
    /** skill 目录名(报错定位用)。 */
    skillName: string;
    /** frontmatter 的 preamble-tier;未声明 = null(PREAMBLE resolver 会拒)。 */
    tier: number | null;
    /** ${PARAX_ROOT} 的宿主中立运行时根表达式，供生成器注入 bash 块。 */
    runtimeRootVar: string;
    /** bin/ 目录的路径前缀，等价于 ${PARAX_ROOT}/bin/。 */
    binDir: string;
    /** 模型 family(来自 --model CLI 参数,构建入口未传时默认 'claude');undefined 仅出现在直调 renderTemplate 的场景 → 不注入模型补丁段。 */
    model?: string;
    /** 目标宿主名(host-config 的 name);undefined 按 claude 处理。SECTION 类宿主感知生成器用。 */
    hostName?: string;
}

/** 一个占位符的解析函数。arg 是 {{NAME:arg}} 形态的冒号参数,无参形态为 undefined。 */
export type Resolver = (ctx: BuildContext, arg?: string) => string;

export const RESOLVERS: Record<string, Resolver> = {
    /** 开场白:通用前置检查 + 环境配置,按 preamble-tier 组装。 */
    PREAMBLE: resolvePreamble,

    /** 平台与基线分支探测:PR/MR 目标 → 默认分支 → git 推断 → main 兜底;codex 有专属变体。 */
    BASE_BRANCH_DETECT: (ctx) => genBaseBranchDetect(ctx.skillName),

    /** 从经验库检索相关历史记录,注入到技能上下文中。 */
    PRIOR_LEARNINGS: () => genPriorLearnings(),
    /** 外部第二意见的派发逻辑和 prompt 组装。 */
    OUTSIDE_VOICE: (ctx) => genOutsideVoice(ctx),
    /** autoplan 的跨模型规则:Claude 跑双声,Codex 明确降级为单宿主评审。 */
    AUTOPLAN_VOICE_RULES: (ctx, arg) => genAutoplanVoiceRules(ctx, arg),
    /** plan-case 的独立复核:Claude 走共享题面的外部声音,Codex 明确降级为单宿主检查。 */
    PLAN_CASE_ADVERSARIAL_REVIEW: (ctx) => genPlanCaseAdversarialReview(ctx),
    /** plan 的反证检查:按宿主选择跨模型检查或明确标记的单宿主降级。 */
    PLAN_FALSIFICATION_GATE: (ctx) => genPlanFalsificationGate(ctx),
    PLAN_GATE_UNAVAILABLE: (ctx) => genPlanGateUnavailable(ctx),
    /** ship 的独立审计派发与结果等待协议。 */
    SHIP_SUBAGENT_PROTOCOL: (ctx, arg) => genShipSubagentProtocol(ctx, arg),
    /** plan-eng-review 只产出宿主支持的并行工作区建议。 */
    IMPLEMENTATION_PARALLELISM_ADVISORY: (ctx) =>
        genImplementationParallelismAdvisory(ctx),
    /** 项目级计划选择：先用明确的活跃路径，再安全兜底，不按最新文件猜测。 */
    PLAN_SELECTION_POLICY: (_ctx, arg) => genPlanSelectionPolicy(arg),
    /** 缺前置产物时的提议:当场跑 /plan 接着评审,或干净停下。 */
    BENEFITS_FROM: () => genBenefitsFrom(),
    /** 反证(证伪):拿外部证据质疑方案/用例/选型;与 preamble 的 search-before-building(证据)成对。 */
    COUNTER_EVIDENCE: (ctx) => genCounterEvidence(ctx),
    /** 经验捕获:提醒 LLM 将可复用发现写入经验库;skill 来源名构建期烤死。 */
    CAPTURE_LEARNINGS: (ctx) => genCaptureLearnings(ctx.skillName),

    /** codegraph 探测:可用性/新鲜度/语言支持。 */
    CODEGRAPH_PROBE: () => genCodegraphProbe(),
    /** plan 阶段的诊断问题池(需求澄清角度)。 */
    PLAN_QUESTION_FORMAT: () => genPlanQuestionFormat(),
    /** plan.md 的 10 个章节写作模板(有就写、可省略,非准入 schema)。 */
    PLAN_SECTIONS: () => genPlanSections(),
    /** 置信度校准规则声明(高/中/低置信度的判据)。 */
    CONFIDENCE_CALIBRATION: () => genConfidenceCalibration(),
    /** 台账写入指令:宿主评审自己那条记录的字段与替换说明。 */
    PARAX_REVIEW_LOG: (ctx) => genParaxReviewLog(ctx.skillName),
    /** 评审时检查 diff 是否超出计划范围的漂移检测。 */
    REVIEW_SCOPE_DRIFT: () => genReviewScopeDrift(),
    /** 噪音抑制条:哪些不算发现;排在任何一遍审查之前,晚于发现产出就等于没有。 */
    REVIEW_SUPPRESSIONS: () => genReviewSuppressions(),
    /** 反走捷径提醒:列出常见偷懒模式及其后果。 */
    ANTI_SHORTCUT: (ctx) => genAntiShortcut(ctx.skillName),
    /** 代码评审的对抗性步骤:独立 agent 审视 diff。 */
    REVIEW_ADVERSARIAL_STEP: () => genReviewAdversarialStep(),
    /** 实现完成度审计(评审版):计划条目 vs 实际交付,缺口进裁决闸。 */
    REVIEW_COMPLETION_AUDIT: () => genCompletionAudit("review"),
    /** 实现完成度审计(发布版):同一份抽取/验证/核对/输出,闸换成发布前的逐条确认。 */
    SHIP_COMPLETION_AUDIT: () => genCompletionAudit("ship"),
    SHIP_PLAN_VERIFICATION: () => genShipPlanVerification(),
    /** 评审仪表盘:评审记录状态的汇总展示模板;落盘段仅 review 宿主。 */
    REVIEW_DASHBOARD: (ctx) => genReviewDashboard(ctx.skillName),
    /** 测试失败分流:区分代码 bug 还是测试本身问题。 */
    TEST_FAILURE_TRIAGE: () => genTestFailureTriage(),
    /** 跨评审发现的去重:指纹匹配跳过已处理项。 */
    REVIEW_CROSS_DEDUP: () => genReviewCrossDedup(),
    /** 并行清单审查的派发逻辑和质量门。 */
    REVIEW_PARALLEL_CHECKLISTS: (ctx) =>
        genReviewParallelChecklists(ctx.skillName, ctx.hostName ?? "claude"),
    /** 维度选择规则表:写码/评审两侧同源渲染,选择逻辑不再各自手写。 */
    CHECKLIST_SELECTION: () => genChecklistSelection(),
    /** ExitPlanMode 前自检门禁:确认报告/可选 CASE 顺序合法、报告内容与台账齐全。 */
    EXIT_PLAN_MODE_GATE: () => genExitPlanModeGate(),
    /** 计划文件评审报告:从台账重画汇总表,经共享写入器替换并保留终章 CASE。 */
    PLAN_FILE_REVIEW_REPORT: () => genPlanFileReviewReport(),
    /** 分段指针:claude 出"STOP 先读分段文件"指针,其他宿主内联分段内容。 */
    SECTION: (ctx, arg) => genSection(ctx, arg),
    /** 分段索引表:claude 出"情况→分段"表(数据来自 sections/manifest.json),其他宿主空串。 */
    SECTION_INDEX: (ctx, arg) => genSectionIndex(ctx, arg),
    /** plan-design-review 的宿主图片生成、daemon 和 standalone/Autoplan 分叉。 */
    PLAN_DESIGN_REVIEW: (ctx, arg) => genPlanDesignReview(ctx, arg),
    /** Shared approved image run, inspection, board, feedback, and taste flow. */
    DESIGN_RUNTIME: (ctx, arg) => genDesignRuntime(ctx, arg),
    /** Shared root/Plan DESIGN.md parsing, conflict, proposal, and approved-write policy. */
    DESIGN_SYSTEM_POLICY: (_ctx, arg) => genDesignSystemPolicy(arg),
    /** Exact prototype source, offline Pretext, browser preview, and finalized handoff. */
    DESIGN_HTML_POLICY: () => genDesignHtmlPolicy(),
    /** Running-page browser audit, fix proof, report, and follow-up policy. */
    DESIGN_REVIEW_POLICY: () => genDesignReviewPolicy(),
    /** Static frontend Ship pass kept distinct from a full running-page review. */
    DESIGN_REVIEW_LITE: () => genDesignReviewLite(),
    /** Shared QA scope, execution, repair, and bounded Ship fragments. */
    QA_METHODOLOGY: (_ctx, arg) => genQaMethodology(arg),
    /** 单个评审阶段发任务:markdown 清单写入 plan 正文 + 每阶段 JSONL 落盘(阶段名走白名单)。 */
    TASKS_SECTION_EMIT: (_ctx, arg) => genTasksSectionEmit(arg),
    /** autoplan 跨阶段汇总 JSONL:metadata 选最新 run、精确去重并统一任务编号。 */
    TASKS_SECTION_AGGREGATE: () => genTasksSectionAggregate(),
    /** Shared project backlog read, approved-write, review, failure, and Ship maintenance policy. */
    TODOS_POLICY: (_ctx, arg) => genTodosPolicy(arg),
    /** 提交合著者签名行:按目标宿主署对应模型名。 */
    CO_AUTHOR_TRAILER: (ctx) => genCoAuthorTrailer(ctx),
};

/** PREAMBLE 的 tier 验证:接线门禁(skill-check)管"声明与 token 成对",
 *  这里管"声明的值本身合法"——非法值在构建期就死,不静默取整。
 *  function 声明有变量提升,上方注册表引用它是合法的。 */
function resolvePreamble(ctx: BuildContext): string {
    if (ctx.tier === null || !Number.isInteger(ctx.tier) || ctx.tier < 1 || ctx.tier > 2) {
        throw new Error(`invalid preamble-tier ${ctx.tier} in skill "${ctx.skillName}" (must be 1-2)`);
    }
    return genPreamble(ctx.tier, ctx.runtimeRootVar, ctx.binDir, ctx.skillName, ctx.model, ctx.hostName);
}
