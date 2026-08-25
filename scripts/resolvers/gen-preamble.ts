/**
 * @fileoverview 把开场白的各个段拼起来。每段的内容住在自己的文件里,这里只负责拼。
 *
 * 开场白是每个 skill 开头那一大段公共内容。它不是一整块,而是十几个小段各写各的
 * 文件(preamble/ 目录下),这个文件按顺序把它们叫一遍、拼成一串。
 *
 * 分两档,skill 在自己的 frontmatter 里写 preamble-tier 声明要哪档:
 * - 第 1 档 = 底座:项目身份、计划模式规矩、写作口径、收尾协议、查证纪律、
 *   首跑引导、升级提示。learn 和 parax-upgrade 就要这档。
 * - 第 2 档 = 底座 + 交互协议:提问格式、提问调优、路由注入、完备度/困惑/详略
 *   这些约定。管线里那 18 个 skill 要这档。
 *
 * 有个顺序讲究:第 2 档里模型补丁必须排在提问格式**之后**。提问的节奏规则要
 * 先入为主,补丁是从属偏好;顺序反了模型会把补丁当成默认节奏,评审提问就退化了。
 * 所以第 2 档先叫第 1 档时把补丁位空着,等提问格式贴完再单独插一次。
 *
 * 不做第 3 档。想得到的候选内容要么已经在底座里(查证纪律),要么这插件根本不管
 * (仓库协作模式——这里假设单人仓库,测试分诊也是同一个假设),再分只会分出个空档。
 *
 * 模板里写 {{PREAMBLE}},构建时换成这个函数的返回值。tier 的合法性由注册表那边
 * 的 PREAMBLE 解析函数把关,这里只负责按档选段。
 *
 * 消费方(20 个,其余 8 个 skill 不带开场白):
 * - plan
 * - plan-review
 * - plan-design-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - ship
 * - codex
 * - codegraph
 * - plan-tune
 * - qa
 * - qa-only
 * - design-consultation
 * - design-html
 * - design-review
 * - design-shotgun
 * - learn
 * - parax-upgrade
 */

import { genPreambleBash } from "./preamble/gen-preamble-bash.ts";
import { genSlugSetup } from "./preamble/gen-slug-setup.ts";
import { genSearchBeforeBuilding } from "./preamble/gen-search-before-building.ts";
import { genVoiceDirective } from "./preamble/gen-voice-directive.ts";
import { genCompletionStatus } from "./preamble/gen-completion-status.ts";
import { genRoutingInjection } from "./preamble/gen-routing-injection.ts";

import { genAskUserFormat } from "./preamble/gen-ask-user-format.ts";
import { genCompleteness } from "./preamble/gen-completeness.ts";
import { genConfusionProtocol } from "./preamble/gen-confusion-protocol.ts";
import { genFirstRunGuidance } from "./preamble/gen-first-run-guidance.ts";
import { genUpgradeCheck } from "./preamble/gen-upgrade-check.ts";
import { genContextHealth } from "./preamble/gen-context-health.ts";
import { genContextRecovery } from "./preamble/gen-context-recovery.ts";
import { genWritingStyle } from "./preamble/gen-writing-style.ts";
import { genQuestionTuning } from "./preamble/gen-question-tuning.ts";
import { genPlanMode } from "./preamble/gen-plan-mode.ts";
import { genModelOverlay } from "./preamble/gen-model-overlay.ts";
import { genExplainPrompt } from "./preamble/gen-explain-prompt.ts";

/** 组装 TIER1(全员底座)。bootstrap 和 voice 是通用桩,与 tier 无关;其余段保留 tier 参数供将来按层分输出。 */
function tier1(_tier: number, runtimeRootVar: string, binDir: string, model?: string): string {
  return [
    genPreambleBash(runtimeRootVar, binDir),
    genPlanMode(),
    genSlugSetup(),
    genModelOverlay(model),
    genVoiceDirective(_tier),
    genCompletionStatus(_tier),
    genSearchBeforeBuilding(),
    genFirstRunGuidance(),
    genUpgradeCheck(runtimeRootVar),
    genExplainPrompt(binDir),
    // 跟 tier2 同样过滤空段。今天只有模型补丁会返回空串(未传 --model 时),
    // 实测不产生空洞;但两档写法不一致本身是个坑 —— 将来哪段返回空串,
    // tier1 会留个多余换行而 tier2 不会。上游 preamble.ts:122 两档都过滤。
  ].filter(Boolean).join("\n");
}

/**
 * 组装 TIER2(TIER1 + 管线成员段)。
 * 模型补丁必须排在 AskUserQuestion Format 之后:AUQ 的提问节奏规则要先入为主,
 * 补丁是从属偏好;顺序反了模型会把补丁当默认节奏,评审提问节奏退化。
 * 因此这里给 tier1 传 undefined 抑制其补丁位,在 AUQ 段之后单独注入。
 */
function tier2(tier: number, runtimeRootVar: string, binDir: string, skillName: string, model?: string, hostName?: string): string {
  return [
    tier1(tier, runtimeRootVar, binDir, undefined),
    genAskUserFormat(),
    genModelOverlay(model),
    genRoutingInjection(tier, binDir),
    genCompleteness(),
    genConfusionProtocol(),
    genWritingStyle(),
    genContextRecovery(skillName, runtimeRootVar),
    genContextHealth(),
    genQuestionTuning(skillName, binDir, hostName),
  ].filter(Boolean).join("\n");
}

/**
 * 渲染 {{PREAMBLE}}:按 frontmatter preamble-tier 选层,每个段函数接收 tier,
 * 将来某段需按 tier 分输出时不必改组装器,缝在现成。
 * @param tier 1/2(合法性由注册表的 PREAMBLE resolver 把关,这里只选层)
 * @param runtimeRootVar PARAX_ROOT 的值(来自 BuildContext),传入 bash 段避免硬编码
 * @param skillName skill 目录名,烘进 TIER2 提问日志调用的 skill 字段
 */
export function genPreamble(tier: number, runtimeRootVar: string, binDir: string, skillName: string, model?: string, hostName?: string): string {
  const body = tier === 2 ? tier2(tier, runtimeRootVar, binDir, skillName, model, hostName) : tier1(tier, runtimeRootVar, binDir, model);
  return `<!-- PREAMBLE (tier ${tier}) -->\n${body}\n\n<!-- /PREAMBLE -->`;
}
