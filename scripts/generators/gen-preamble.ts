/**
 * @fileoverview {{PREAMBLE}} 组装器。
 * 从独立段文件导入、逐个调用、按 preamble-tier 分层门控。内容住段文件,此处只组装。
 */

import { genPreambleSelfcheck } from "./preamble/gen-selfcheck.ts";
import { genSearchBeforeBuilding } from "./preamble/gen-search-before-building.ts";
import { genPreambleEnv } from "./preamble/gen-env.ts";
import { genPreambleVoice } from "./preamble/gen-voice.ts";
import { genPreambleCompletionStatus } from "./preamble/gen-completion-status.ts";
import { genPreambleRouting } from "./preamble/gen-routing.ts";
import { genPreambleRoutingSetup } from "./preamble/gen-routing-setup.ts";
import { genPreambleContextRecovery } from "./preamble/gen-context-recovery.ts";
import { genPreambleProjectEnv } from "./preamble/gen-project-env.ts";
import { genPreambleTriage } from "./preamble/gen-triage.ts";

/** 组装 TIER1(全员底座)。 */
function tier1(tier: number): string {
  return [
    "<!-- preamble:env -->",
    genPreambleSelfcheck(tier),
    genPreambleEnv(tier),
    genPreambleVoice(tier),
    genPreambleCompletionStatus(tier),
    genSearchBeforeBuilding(),
  ].join("\n");
}

/** 组装 TIER2(TIER1 + 管线成员段)。 */
function tier2(tier: number): string {
  return [
    tier1(tier),
    genPreambleRouting(tier),
    genPreambleRoutingSetup(tier),
    genPreambleContextRecovery(tier),
  ].join("\n");
}

/** 组装 TIER3(TIER2 + 重型工序段)。 */
function tier3(tier: number): string {
  return [
    tier2(tier),
    genPreambleProjectEnv(tier),
    genPreambleTriage(tier),
  ].join("\n");
}

/**
 * 渲染 {{PREAMBLE}}:按 frontmatter preamble-tier 选层,每个段函数接收 tier,
 * 将来某段需按 tier 分输出时不必改组装器,缝在现成。
 * @param tier 1/2/3(合法性由注册表的 PREAMBLE resolver 把关,这里只选层)
 */
export function genPreamble(tier: number): string {
  const body = tier === 3 ? tier3(tier) : tier === 2 ? tier2(tier) : tier1(tier);
  return `<!-- PREAMBLE (tier ${tier}) -->\n${body}\n<!-- /PREAMBLE -->`;
}
