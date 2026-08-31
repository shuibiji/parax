/**
 * @fileoverview 按层组装各个 Skill 共用的前言内容
 */

import {genPreambleBash} from "./preamble/gen-preamble-bash.ts";
import {genSlugSetup} from "./preamble/gen-slug-setup.ts";
import {genSearchBeforeBuilding} from "./preamble/gen-search-before-building.ts";
import {genVoiceDirective} from "./preamble/gen-voice-directive.ts";
import {genCompletionStatus} from "./preamble/gen-completion-status.ts";
import {genRoutingInjection} from "./preamble/gen-routing-injection.ts";
import {genAskUserFormat} from "./preamble/gen-ask-user-format.ts";
import {genCompleteness} from "./preamble/gen-completeness.ts";
import {genConfusionProtocol} from "./preamble/gen-confusion-protocol.ts";
import {genFirstRunGuidance} from "./preamble/gen-first-run-guidance.ts";
import {genUpgradeCheck} from "./preamble/gen-upgrade-check.ts";
import {genContextHealth} from "./preamble/gen-context-health.ts";
import {genContextRecovery} from "./preamble/gen-context-recovery.ts";
import {genWritingStyle} from "./preamble/gen-writing-style.ts";
import {genQuestionTuning} from "./preamble/gen-question-tuning.ts";
import {genPlanMode} from "./preamble/gen-plan-mode.ts";
import {genModelOverlay} from "./preamble/gen-model-overlay.ts";
import {genExplainPrompt} from "./preamble/gen-explain-prompt.ts";
import {genAiIsADumbass} from "./preamble/gen-ai-is-a-dumbass.ts";
import {genMakeAiSpeakLikeAHuman} from "./preamble/gen-make-ai-speak-like-a-human.ts";
import {genToolSelection} from "./preamble/gen-tool-selection.ts";

/**
 * 组装所有前言 Skill 共用的第一层内容
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @param tier 当前前言层级
 * @param runtimeRootVar ParaX 运行时根目录表达式
 * @param binDir ParaX 命令目录表达式
 * @param model 目标模型名称
 * @param hostName 目标宿主名称
 * @returns 第一层前言内容
 */
function tier1(
    tier: number,
    runtimeRootVar: string,
    binDir: string,
    model?: string,
    hostName?: string,
): string {
    return [
        genPreambleBash(runtimeRootVar, binDir, hostName),
        genPlanMode(tier),
        genSlugSetup(),
        genModelOverlay(model),
        genVoiceDirective(tier),
        genAiIsADumbass(),
        genMakeAiSpeakLikeAHuman(),
        genToolSelection(),
        genCompletionStatus(tier),
        genSearchBeforeBuilding(runtimeRootVar),
        genFirstRunGuidance(),
        genUpgradeCheck(runtimeRootVar),
        genExplainPrompt(binDir),
    ].filter(Boolean).join("\n");
}

/**
 * 组装交互流程使用的第二层前言内容
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review plan-eng-review design-shotgun codegraph plan-design-review design-html 和 implement Skills 消费
 * @param tier 当前前言层级
 * @param runtimeRootVar ParaX 运行时根目录表达式
 * @param binDir ParaX 命令目录表达式
 * @param skillName 当前 Skill 名称
 * @param model 目标模型名称
 * @param hostName 目标宿主名称
 * @returns 第二层前言内容
 */
function tier2(
    tier: number,
    runtimeRootVar: string,
    binDir: string,
    skillName: string,
    model?: string,
    hostName?: string,
): string {
    return [
        tier1(tier, runtimeRootVar, binDir, undefined, hostName),
        genAskUserFormat(),
        genModelOverlay(model),
        genRoutingInjection(tier, binDir, hostName),
        genCompleteness(),
        genConfusionProtocol(),
        genWritingStyle(),
        genContextRecovery(skillName, runtimeRootVar),
        genContextHealth(),
        genQuestionTuning(skillName, runtimeRootVar, binDir, hostName),
    ].filter(Boolean).join("\n");
}

/**
 * 生成指定层级的完整前言
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @param tier 前言层级
 * @param runtimeRootVar ParaX 运行时根目录表达式
 * @param binDir ParaX 命令目录表达式
 * @param skillName 当前 Skill 名称
 * @param model 目标模型名称
 * @param hostName 目标宿主名称
 * @returns 带边界标记的完整前言
 */
export function genPreamble(
    tier: number,
    runtimeRootVar: string,
    binDir: string,
    skillName: string,
    model?: string,
    hostName?: string,
): string {
    const body = tier === 2
        ? tier2(tier, runtimeRootVar, binDir, skillName, model, hostName)
        : tier1(tier, runtimeRootVar, binDir, model, hostName);
    return `<!-- PREAMBLE (tier ${tier}) -->\n${body}\n\n<!-- /PREAMBLE -->`;
}
