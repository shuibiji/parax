// gen-preamble.ts — {{PREAMBLE}} 的分层内容(TIER1⊂TIER2⊂TIER3,按 frontmatter preamble-tier 选层)。
// 内容住 generators、构建器只管组装(对齐 gstack scripts/resolvers/preamble/ 的分界;
// 它按段拆 23 个文件是配它的体量,SF 十行文本一个文件即可——将来真长出独立段再按段拆,平铺缝现成)。

// TIER1 — 全员底座:slug 解析 + 行文风格 + 完成状态协议。
const TIER1 = [
  "<!-- preamble:env -->",
  "Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts \"$(git remote get-url origin 2>/dev/null || pwd)\")` and reuse it for every per-project store path (learnings + requirement folders under projects/{slug}/).",
  "Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.",
].join("\n");

// TIER2 — 管线成员加:路由 + 首跑路由注入 + 中断恢复栈。
const TIER2 = [
  TIER1,
  "Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).",
  "Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.",
  "Context recovery: on resume, run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` for position, then read the requirement folder's artifact chain (design.md / autoplan.md / tasks.jsonl) for content. AskUserQuestion = decision brief.",
].join("\n");

// TIER3 — 重型工序再加:本仓技术栈 + 测试失败分诊。
const TIER3 = [
  TIER2,
  "Project env: TypeScript + Bun (bun test). Search before building; on test failure, triage in-branch vs pre-existing before stopping.",
].join("\n");

/**
 * 渲染 {{PREAMBLE}}:按层取分层文本,包上界标注释。
 * @param tier frontmatter 的 preamble-tier(1/2/3;越界向下取整到最近合法层)
 */
export function genPreamble(tier: number): string {
  const body = tier >= 3 ? TIER3 : tier >= 2 ? TIER2 : TIER1;
  return `<!-- PREAMBLE (tier ${tier}) -->\n${body}\n<!-- /PREAMBLE -->`;
}
