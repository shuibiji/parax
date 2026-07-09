/**
 * @fileoverview RESOLVERS 注册表:{{占位符名}} → 生成函数。
 * 注入引擎(build-skills)用正则扫模板自发现占位符,按本表解析;表里没有的名字 = 构建报错。
 * 每个 resolver 收构建上下文,返回替换文本。要按 skill 出不同内容的,
 * 传 ctx.skillName 进生成器里分支(OUTSIDE_VOICE、ANTI_SHORTCUT 都是这么做的);
 * "整段对某些 skill 直接不出"的门控形态今天没有消费方,真有那天再加。
 */

import {genPreamble} from "./gen-preamble.ts";
import {genBaseBranchDetect} from "./gen-base-branch-detect.ts";
import {genCodegraphProbe} from "./gen-codegraph-probe.ts";
import {genPlanQuestionFormat} from "./gen-plan-question-format.ts";
import {genPlanSections} from "./gen-plan-sections.ts";
import {genLocatePlan} from "./gen-locate-plan.ts";
import {genBenefitsFrom} from "./gen-benefits-from.ts";
import {genWebVerify} from "./gen-web-verify.ts";
import {genConfidenceCalibration} from "./gen-confidence-calibration.ts";
import {genParaxReviewLog} from "./gen-parax-review-log.ts";
import {genReviewScopeDrift} from "./gen-review-scope-drift.ts";
import {genAntiShortcut} from "./gen-anti-shortcut.ts";
import {genReviewAdversarialStep} from "./gen-review-adversarial-step.ts";
import {genOutsideVoice} from "./gen-outside-voice.ts";
import {genReviewCompletionAudit} from "./gen-review-completion-audit.ts";
import {genReviewDashboard} from "./gen-review-dashboard.ts";
import {genExitPlanModeGate} from "./gen-exit-plan-mode-gate.ts";
import {genPlanFileReviewReport} from "./gen-plan-file-review-report.ts";
import {genReviewCrossDedup} from "./gen-review-cross-dedup.ts";
import {genChecklistSelection, genReviewParallelChecklists} from "./gen-review-parallel-checklists.ts";
import {genTestFailureTriage} from "./gen-test-failure-triage.ts";
import {genPriorLearnings} from "./gen-prior-learnings.ts";
import {genCaptureLearnings} from "./gen-capture-learnings.ts";

/** 构建上下文:resolver 解析时可用的事实。字段只放当前用得上的。 */
export interface BuildContext {
    /** skill 目录名(报错定位用)。 */
    skillName: string;
    /** frontmatter 的 preamble-tier;未声明 = null(PREAMBLE resolver 会拒)。 */
    tier: number | null;
    /** ${CLAUDE_PLUGIN_ROOT} 的值,避免硬编码;供生成器注入到 bash 块中。 */
    pluginRootVar: string;
    /** bin/ 目录的绝对路径前缀,等价于 ${CLAUDE_PLUGIN_ROOT}/bin/。 */
    binDir: string;
    /** 模型 family(来自 --model CLI 参数,构建入口未传时默认 'claude');undefined 仅出现在直调 renderTemplate 的场景 → 不注入模型补丁段。 */
    model?: string;
}

/** 一个占位符的解析函数。 */
export type Resolver = (ctx: BuildContext) => string;

export const RESOLVERS: Record<string, Resolver> = {
    /** 开场白:通用前置检查 + 环境配置,按 preamble-tier 组装。 */
    PREAMBLE: resolvePreamble,

    /** 平台与基线分支探测:PR/MR 目标 → 默认分支 → git 推断 → main 兜底;codex 有专属变体。 */
    BASE_BRANCH_DETECT: (ctx) => genBaseBranchDetect(ctx.skillName),

    /** 从经验库检索相关历史记录,注入到技能上下文中。 */
    PRIOR_LEARNINGS: () => genPriorLearnings(),
    /** 外部第二意见的派发逻辑和 prompt 组装。 */
    OUTSIDE_VOICE: (ctx) => genOutsideVoice(ctx.skillName),
    /** 当前分支上的 plan 定位逻辑(ls -t 取最新);零计划分支按 skill 分流。 */
    LOCATE_PLAN: (ctx) => genLocatePlan(ctx.skillName),
    /** 缺前置产物时的提议:当场跑 /plan 接着评审,或干净停下。 */
    BENEFITS_FROM: () => genBenefitsFrom(),
    /** 联网验证的调用规范和结果解读。 */
    WEB_VERIFY: (ctx) => genWebVerify(ctx),
    /** 经验捕获:提醒 LLM 将可复用发现写入经验库;skill 来源名构建期烤死。 */
    CAPTURE_LEARNINGS: (ctx) => genCaptureLearnings(ctx.skillName),

    /** codegraph 探测:可用性/新鲜度/语言支持。 */
    CODEGRAPH_PROBE: () => genCodegraphProbe(),
    /** plan 阶段的诊断问题池(需求澄清角度)。 */
    PLAN_QUESTION_FORMAT: () => genPlanQuestionFormat(),
    /** plan.md 必需的 10 个章节模板。 */
    PLAN_SECTIONS: () => genPlanSections(),
    /** 置信度校准规则声明(高/中/低置信度的判据)。 */
    CONFIDENCE_CALIBRATION: () => genConfidenceCalibration(),
    /** 评审记录写入:记录类型/状态/发现的规范。 */
    PARAX_REVIEW_LOG: () => genParaxReviewLog(),
    /** 评审时检查 diff 是否超出计划范围的漂移检测。 */
    REVIEW_SCOPE_DRIFT: () => genReviewScopeDrift(),
    /** 反走捷径提醒:列出常见偷懒模式及其后果。 */
    ANTI_SHORTCUT: (ctx) => genAntiShortcut(ctx.skillName),
    /** 代码评审的对抗性步骤:独立 agent 审视 diff。 */
    REVIEW_ADVERSARIAL_STEP: () => genReviewAdversarialStep(),
    /** 实现完成度审计:计划条目 vs 实际交付。 */
    REVIEW_COMPLETION_AUDIT: () => genReviewCompletionAudit(),
    /** 评审仪表盘:评审记录状态的汇总展示模板;落盘段仅 review 宿主。 */
    REVIEW_DASHBOARD: (ctx) => genReviewDashboard(ctx.skillName),
    /** 测试失败分流:区分代码 bug 还是测试本身问题。 */
    TEST_FAILURE_TRIAGE: () => genTestFailureTriage(),
    /** 跨评审发现的去重:指纹匹配跳过已处理项。 */
    REVIEW_CROSS_DEDUP: () => genReviewCrossDedup(),
    /** 并行清单审查的派发逻辑和质量门。 */
    REVIEW_PARALLEL_CHECKLISTS: () => genReviewParallelChecklists(),
    /** 维度选择规则表:写码/评审两侧同源渲染,选择逻辑不再各自手写。 */
    CHECKLIST_SELECTION: () => genChecklistSelection(),
    /** ExitPlanMode 前自检门禁:确认 PARAX REVIEW REPORT 已写入、台账已落盘;末行状态与台账两条按 skill 出变体。 */
    EXIT_PLAN_MODE_GATE: (ctx) => genExitPlanModeGate(ctx.skillName),
    /** 计划文件评审报告:从台账重画汇总表,删整节→追加末尾。 */
    PLAN_FILE_REVIEW_REPORT: () => genPlanFileReviewReport(),
};

/** PREAMBLE 的 tier 验证:接线门禁(skill-check)管"声明与 token 成对",
 *  这里管"声明的值本身合法"——非法值在构建期就死,不静默取整。
 *  function 声明有变量提升,上方注册表引用它是合法的。 */
function resolvePreamble(ctx: BuildContext): string {
    if (ctx.tier === null || !Number.isInteger(ctx.tier) || ctx.tier < 1 || ctx.tier > 2) {
        throw new Error(`invalid preamble-tier ${ctx.tier} in skill "${ctx.skillName}" (must be 1-2)`);
    }
    return genPreamble(ctx.tier, ctx.pluginRootVar, ctx.binDir, ctx.skillName, ctx.model);
}
