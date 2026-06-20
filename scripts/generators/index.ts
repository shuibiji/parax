/**
 * @fileoverview RESOLVERS 注册表:{{占位符名}} → 生成函数。
 * 注入引擎(build-skills)用正则扫模板自发现占位符,按本表解析;表里没有的名字 = 构建报错。
 * 每个 resolver 收构建上下文,返回替换文本。今天没有 resolver 需要逐 skill 门控
 * (同类守卫住在 repo-check 的名册门禁里),真有消费方那天再加门控形态。
 */

import { genPreamble } from "./gen-preamble.ts";
import { genAskUserFormat } from "./gen-ask-user-format.ts";
import { genCodegraphProbe } from "./gen-codegraph-probe.ts";
import { genQuestionFormat } from "./gen-question-format.ts";
import { genDynamicDimensions } from "./gen-dynamic-dimensions.ts";
import { genDocSections } from "./gen-plan-sections.ts";
import { genNextSteps } from "./gen-next-steps.ts";
import { genLocatePlan } from "./gen-locate-plan.ts";
import { genWebVerify } from "./gen-web-verify.ts";
import { genConfidenceCalibration } from "./gen-confidence.ts";
import { genDecisionsLog } from "./gen-decisions-log.ts";
import { genScopeDrift } from "./gen-scope-drift.ts";
import { genAntiShortcut } from "./gen-anti-shortcut.ts";
import { genAdversarialStep } from "./gen-adversarial-step.ts";
import { genOutsideVoice } from "./gen-outside-voice.ts";
import { genCodexDocReview } from "./gen-codex-doc-review.ts";
import { genPlanCompletionAudit } from "./gen-plan-completion-audit.ts";
import { genReviewDashboard } from "./gen-review-dashboard.ts";
import { genSpecReviewLoop } from "./gen-spec-review-loop.ts";
import { genCrossReviewDedup } from "./gen-cross-review-dedup.ts";
import { genParallelChecklists } from "./gen-parallel-checklists.ts";

/** 构建上下文:resolver 解析时可用的事实。字段只放当前用得上的。 */
export interface BuildContext {
  /** skill 目录名(报错定位用)。 */
  skillName: string;
  /** frontmatter 的 preamble-tier;未声明 = null(PREAMBLE resolver 会拒)。 */
  tier: number | null;
}

/** 一个占位符的解析函数。 */
export type Resolver = (ctx: BuildContext) => string;

/** PREAMBLE 的 tier 验证:接线门禁(repo-check)管"声明与 token 成对",
 *  这里管"声明的值本身合法"——非法值在构建期就死,不静默取整。 */
function resolvePreamble(ctx: BuildContext): string {
  if (ctx.tier === null || !Number.isInteger(ctx.tier) || ctx.tier < 1 || ctx.tier > 3) {
    throw new Error(`invalid preamble-tier ${ctx.tier} in skill "${ctx.skillName}" (must be 1-3)`);
  }
  return genPreamble(ctx.tier);
}

export const RESOLVERS: Record<string, Resolver> = {
  PREAMBLE: resolvePreamble,

  ASK_USER_FORMAT: () => genAskUserFormat(),
  PRIOR_LEARNINGS: () =>
    "_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> <query>` (query = this skill's domain). Note \"Learning applied\" when one informs a step.",
  OUTSIDE_VOICE: (ctx) => genOutsideVoice(ctx.skillName),
  NEXT_STEPS: (ctx) => genNextSteps(ctx),
  LOCATE_PLAN: () => genLocatePlan(),
  WEB_VERIFY: (ctx) => genWebVerify(ctx),
  CAPTURE_LEARNINGS: () =>
    "_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.",

  CODEGRAPH_PROBE: () => genCodegraphProbe(),
  QUESTION_FORMAT: () => genQuestionFormat(),
  DYNAMIC_DIMENSIONS: () => genDynamicDimensions(),
  PLAN_SECTIONS: () => genDocSections(),
  CONFIDENCE_CALIBRATION: () => genConfidenceCalibration(),
  CODE_LOG: () => genDecisionsLog(),
  SCOPE_DRIFT: () => genScopeDrift(),
  ANTI_SHORTCUT: () => genAntiShortcut(),
  ADVERSARIAL_STEP: () => genAdversarialStep(),
  CODEX_DOC_REVIEW: () => genCodexDocReview(),
  PLAN_COMPLETION_AUDIT: () => genPlanCompletionAudit(),
  REVIEW_DASHBOARD: () => genReviewDashboard(),
  SPEC_REVIEW_LOOP: () => genSpecReviewLoop(),
  CROSS_REVIEW_DEDUP: () => genCrossReviewDedup(),
  PARALLEL_CHECKLISTS: () => genParallelChecklists(),
};
