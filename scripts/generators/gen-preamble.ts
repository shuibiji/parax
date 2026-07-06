/**
 * @fileoverview {{PREAMBLE}} 组装器。
 * 从独立段文件导入、逐个调用、按 preamble-tier 分层门控。内容住段文件,此处只组装。
 */

import { genPreambleBash } from "./preamble/gen-preamble-bash.ts";
import { genSlugSetup } from "./preamble/gen-slug-setup.ts";
import { genSearchBeforeBuilding } from "./preamble/gen-search-before-building.ts";
import { genVoiceDirective } from "./preamble/gen-voice-directive.ts";
import { genCompletionStatus } from "./preamble/gen-completion-status.ts";
import { genPipelineRouting } from "./preamble/gen-pipeline-routing.ts";
import { genRoutingInjection } from "./preamble/gen-routing-injection.ts";

import { genAskUserFormat } from "./preamble/gen-ask-user-format.ts";
import { genCompleteness } from "./preamble/gen-completeness.ts";
import { genConfusionProtocol } from "./preamble/gen-confusion-protocol.ts";
import { genFirstRunGuidance } from "./preamble/gen-first-run-guidance.ts";
import { genUpgradeCheck } from "./preamble/gen-upgrade-check.ts";
import { genContextHealth } from "./preamble/gen-context-health.ts";
import { genWritingStyle } from "./preamble/gen-writing-style.ts";
import { genQuestionTuning } from "./preamble/gen-question-tuning.ts";
import { genPlanMode } from "./preamble/gen-plan-mode.ts";
import { genModelOverlay } from "./preamble/gen-model-overlay.ts";
import { genExplainPrompt } from "./preamble/gen-explain-prompt.ts";

/** 组装 TIER1(全员底座)。bootstrap 和 voice 是通用桩,与 tier 无关;其余段保留 tier 参数供将来按层分输出。 */
function tier1(_tier: number, pluginRootVar: string, binDir: string, model?: string): string {
  return [
    genPreambleBash(pluginRootVar, binDir),
    genPlanMode(),
    genSlugSetup(),
    genModelOverlay(model),
    genVoiceDirective(_tier),
    genCompletionStatus(_tier),
    genSearchBeforeBuilding(),
    genFirstRunGuidance(),
    genUpgradeCheck(binDir),
    genExplainPrompt(binDir),
  ].join("\n");
}

/**
 * 组装 TIER2(TIER1 + 管线成员段)。
 * 模型补丁必须排在 AskUserQuestion Format 之后:AUQ 的提问节奏规则要先入为主,
 * 补丁是从属偏好;顺序反了模型会把补丁当默认节奏,评审提问节奏退化。
 * 因此这里给 tier1 传 undefined 抑制其补丁位,在 AUQ 段之后单独注入。
 */
function tier2(tier: number, pluginRootVar: string, binDir: string, skillName: string, model?: string): string {
  return [
    tier1(tier, pluginRootVar, binDir, undefined),
    genAskUserFormat(),
    genModelOverlay(model),
    genPipelineRouting(tier),
    genRoutingInjection(tier, binDir),
    genCompleteness(),
    genConfusionProtocol(),
    genWritingStyle(),
    genContextHealth(),
    genQuestionTuning(skillName, binDir),
  ].join("\n");
}

/**
 * 渲染 {{PREAMBLE}}:按 frontmatter preamble-tier 选层,每个段函数接收 tier,
 * 将来某段需按 tier 分输出时不必改组装器,缝在现成。
 * @param tier 1/2(合法性由注册表的 PREAMBLE resolver 把关,这里只选层)
 * @param pluginRootVar CLAUDE_PLUGIN_ROOT 的值(来自 BuildContext),传入 bash 段避免硬编码
 * @param skillName skill 目录名,烘进 TIER2 提问日志调用的 skill 字段
 */
export function genPreamble(tier: number, pluginRootVar: string, binDir: string, skillName: string, model?: string): string {
  const body = tier === 2 ? tier2(tier, pluginRootVar, binDir, skillName, model) : tier1(tier, pluginRootVar, binDir, model);
  return `<!-- PREAMBLE (tier ${tier}) -->\n${body}\n\n<!-- /PREAMBLE -->`;
}
