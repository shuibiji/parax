/**
 * @fileoverview 按固定顺序拼出一级、二级公共前言
 */

import type {ExplainLevel} from "./index.ts";
import {genPreambleBash} from "./preamble/gen-preamble-bash.ts";
import {genPlanMode} from "./preamble/gen-plan-mode.ts";
import {genSlugSetup} from "./preamble/gen-slug-setup.ts";
import {genUpgradeCheck} from "./preamble/gen-upgrade-check.ts";
import {genExplainPrompt} from "./preamble/gen-explain-prompt.ts";
import {genFirstRunGuidance} from "./preamble/gen-first-run-guidance.ts";
import {genRoutingInjection} from "./preamble/gen-routing-injection.ts";
import {genAskUserFormat} from "./preamble/gen-ask-user-format.ts";
import {genModelOverlay} from "./preamble/gen-model-overlay.ts";
import {genVoiceDirective} from "./preamble/gen-voice-directive.ts";
import {genAiIsADumbass} from "./preamble/gen-ai-is-a-dumbass.ts";
import {genMakeAiSpeakLikeAHuman} from "./preamble/gen-make-ai-speak-like-a-human.ts";
import {genContextRecovery} from "./preamble/gen-context-recovery.ts";
import {genWritingStyle} from "./preamble/gen-writing-style.ts";
import {genCompleteness} from "./preamble/gen-completeness.ts";
import {genConfusionProtocol} from "./preamble/gen-confusion-protocol.ts";
import {genContextHealth} from "./preamble/gen-context-health.ts";
import {genQuestionTuning} from "./preamble/gen-question-tuning.ts";
import {genSearchBeforeBuilding} from "./preamble/gen-search-before-building.ts";
import {genCompletionStatus} from "./preamble/gen-completion-status.ts";

/**
 * 生成指定等级的完整前言：等级是 2 用二级，否则用一级，空段丢掉
 * @param tier 前言等级
 * @param runtimeRootVar ParaX 运行时目录表达式
 * @param binDir ParaX 命令目录表达式
 * @param skillName 当前 Skill 名称
 * @param explainLevel 构建时的简洁模式
 * @param model 构建的模型类别
 * @param hostName 目标宿主名称
 * @returns 带等级标记的完整前言
 */
export function genPreamble(
    tier: number,
    runtimeRootVar: string,
    binDir: string,
    skillName: string,
    explainLevel: ExplainLevel,
    model?: string,
    hostName?: string,
): string {
    const tier2 = tier === 2;
    const sections = [
        genPreambleBash(runtimeRootVar, binDir, hostName),
        genPlanMode(tier),
        genSlugSetup(),
        genUpgradeCheck(runtimeRootVar),
        genExplainPrompt(binDir),
        genFirstRunGuidance(),
        genRoutingInjection(binDir, hostName),
        ...(tier2 ? [genAskUserFormat()] : []),
        genModelOverlay(model),
        genVoiceDirective(tier),
        genAiIsADumbass(),
        genMakeAiSpeakLikeAHuman(),
        ...(tier2 ? [
            genContextRecovery(runtimeRootVar),
            genWritingStyle(explainLevel),
            genCompleteness(explainLevel, model),
            genConfusionProtocol(explainLevel),
            genContextHealth(explainLevel),
            genQuestionTuning(skillName, runtimeRootVar, binDir, hostName),
            genSearchBeforeBuilding(runtimeRootVar),
        ] : []),
        genCompletionStatus(),
    ];
    return `<!-- PREAMBLE (tier ${tier}) -->\n${sections.filter(Boolean).join("\n")}\n\n<!-- /PREAMBLE -->`;
}
