// gen-preamble.ts — {{PREAMBLE}} 组装器:按 gstack scripts/resolvers/preamble.ts 同构,
// 从独立段文件导入、按 preamble-tier 分层组合成一段 preamble,构建期注入 SKILL.md。
// 段文件各自独立(gen-preamble-*.ts ← 和 gstack 的 generate-* 同构,量随体长)。

import { genPreambleEnv } from "./gen-preamble-env.ts";
import { genPreambleVoice } from "./gen-preamble-voice.ts";
import { genPreambleCompletionStatus } from "./gen-preamble-completion-status.ts";
import { genPreambleRouting } from "./gen-preamble-routing.ts";
import { genPreambleRoutingSetup } from "./gen-preamble-routing-setup.ts";
import { genPreambleContextRecovery } from "./gen-preamble-context-recovery.ts";
import { genPreambleProjectEnv } from "./gen-preamble-project-env.ts";
import { genPreambleTriage } from "./gen-preamble-triage.ts";

// TIER1 — 全员底座:slug + 行文风格 + 状态协议。
const TIER1 = [
  "<!-- preamble:env -->",
  genPreambleEnv(),
  genPreambleVoice(),
  genPreambleCompletionStatus(),
].join("\n");

// TIER2 — 管线成员再加:路由归属 + 首跑注入 + 中断恢复。
const TIER2 = [
  TIER1,
  genPreambleRouting(),
  genPreambleRoutingSetup(),
  genPreambleContextRecovery(),
].join("\n");

// TIER3 — 重型工序再加:本仓技术栈 + 测试分诊。
const TIER3 = [
  TIER2,
  genPreambleProjectEnv(),
  genPreambleTriage(),
].join("\n");

/**
 * 渲染 {{PREAMBLE}}:按层取分层文本,包上界标注释。
 * @param tier frontmatter 的 preamble-tier(1/2/3;越界向下取整到最近合法层)
 */
export function genPreamble(tier: number): string {
  const body = tier >= 3 ? TIER3 : tier >= 2 ? TIER2 : TIER1;
  return `<!-- PREAMBLE (tier ${tier}) -->\n${body}\n<!-- /PREAMBLE -->`;
}
