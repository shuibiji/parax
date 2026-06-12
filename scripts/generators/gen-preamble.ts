// gen-preamble.ts — {{PREAMBLE}} 组装器(对标 gstack scripts/resolvers/preamble.ts)。
// 从独立段文件导入、逐个调用、按 preamble-tier 分层门控。内容住段文件,此处只组装。

import { genPreambleEnv } from "./gen-preamble-env.ts";
import { genPreambleVoice } from "./gen-preamble-voice.ts";
import { genPreambleCompletionStatus } from "./gen-preamble-completion-status.ts";
import { genPreambleRouting } from "./gen-preamble-routing.ts";
import { genPreambleRoutingSetup } from "./gen-preamble-routing-setup.ts";
import { genPreambleContextRecovery } from "./gen-preamble-context-recovery.ts";
import { genPreambleProjectEnv } from "./gen-preamble-project-env.ts";
import { genPreambleTriage } from "./gen-preamble-triage.ts";

/** 组装 TIER1(全员底座)。 */
function tier1(tier: number): string {
  return [
    "<!-- preamble:env -->",
    genPreambleEnv(tier),
    genPreambleVoice(tier),
    genPreambleCompletionStatus(tier),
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
 * 将来某段需按 tier 分输出时缝在现成(与 gstack generateVoiceDirective(tier) 同构)。
 * @param tier 1/2/3;越界向下取整
 */
export function genPreamble(tier: number): string {
  const body = tier >= 3 ? tier3(tier) : tier >= 2 ? tier2(tier) : tier1(tier);
  return `<!-- PREAMBLE (tier ${tier}) -->\n${body}\n<!-- /PREAMBLE -->`;
}
