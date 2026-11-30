/**
 * @fileoverview 按固定顺序拼出一级、二级公共前言
 */

import {genPreambleBash} from "./preamble/gen-preamble-bash.ts";
import {genPlanMode} from "./preamble/gen-plan-mode.ts";
import {genUpgradeCheck} from "./preamble/gen-upgrade-check.ts";
import {genRoutingInjection} from "./preamble/gen-routing-injection.ts";
import {genAskUserFormat} from "./preamble/gen-ask-user-format.ts";
import {genModelOverlay} from "./preamble/gen-model-overlay.ts";
import {genVoiceDirective} from "./preamble/gen-voice-directive.ts";
import {genContextRecovery} from "./preamble/gen-context-recovery.ts";
import {genCompleteness} from "./preamble/gen-completeness.ts";
import {genConfusionProtocol} from "./preamble/gen-confusion-protocol.ts";
import {genContextHealth} from "./preamble/gen-context-health.ts";
import {genSearchBeforeBuilding} from "./preamble/gen-search-before-building.ts";
import {genCompletionStatus} from "./preamble/gen-completion-status.ts";

/**
 * 生成指定等级的完整前言：等级是 2 用二级，否则用一级，空段丢掉
 * @param tier 前言等级
 * @param runtimeRootVar ParaX 运行时目录表达式
 * @param binDir ParaX 命令目录表达式
 * @param skillName 当前入口名称
 * @param model 构建的模型类别
 * @param hostName 目标宿主名称
 * @returns 完整前言
 */
export function genPreamble(
    tier: number,
    runtimeRootVar: string,
    binDir: string,
    skillName: string,
    model?: string,
    hostName?: string,
): string {
    const selectedTier = tier === 2 ? 2 : 1;
    const sections = [
        genPreambleBash(runtimeRootVar, binDir, hostName, selectedTier),
        genPlanMode(selectedTier, hostName),
        genUpgradeCheck(runtimeRootVar),
        genRoutingInjection(binDir, hostName, selectedTier),
        ...(selectedTier === 2 ? [genAskUserFormat(hostName)] : []),
        genModelOverlay(model),
        genVoiceDirective(selectedTier),
        ...(selectedTier === 2 ? [
            genContextRecovery(runtimeRootVar, skillName),
            genCompleteness(),
            genConfusionProtocol(),
            genContextHealth(skillName),
            genSearchBeforeBuilding(runtimeRootVar),
        ] : []),
        genCompletionStatus(selectedTier, skillName),
    ];
    return sections.filter(Boolean).join("\n\n");
}
