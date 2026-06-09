#!/usr/bin/env bun
// build-skills.ts — I13 build(dev 工具,允许在 scripts/)。
// 解析每个 skills/<name>/SKILL.md.tmpl 的占位符 → 写出 SKILL.md。两级组合:
//   Level A: {{PREAMBLE}}(按 frontmatter preamble-tier 分层组合)+ 几个 body 占位符。
//   Level B: preamble 内的分层片段(此处集中定义,不在各 tmpl 重复)。
// 同时对账:routing 名册 vs 磁盘上的 skill 目录是否一致。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reconcileRouting } from "../lib/skill-routing.ts";

const SKILLS_DIR = join(import.meta.dir, "..", "skills");

// ── Level B: preamble 分层片段(单一定义,build 期注入)──────────────────
const TIER1 = [
  "<!-- preamble:env -->",
"Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts \"$(git remote get-url origin 2>/dev/null || pwd)\")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).",
  "Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.",
].join("\n");
const TIER2 = [
  TIER1,
  "Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).",
  "Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.",
  "Context recovery: on resume, read recent timeline + profile + design docs. AskUserQuestion = decision brief.",
].join("\n");
const TIER3 = [
  TIER2,
  "Project env: TypeScript + Bun (bun test). Search before building; on test failure, triage in-branch vs pre-existing before stopping.",
].join("\n");

function preamble(tier: number): string {
  const body = tier >= 3 ? TIER3 : tier >= 2 ? TIER2 : TIER1;
  return `<!-- PREAMBLE (tier ${tier}) -->\n${body}\n<!-- /PREAMBLE -->`;
}

// ── Level A: body 占位符 ────────────────────────────────────────────────
const BODY: Record<string, string> = {
  "{{PRIOR_LEARNINGS}}":
    "_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note \"Learning applied\" when one informs a step.",
  "{{OUTSIDE_VOICE}}":
    "_Outside voice (optional)_: dual-voice challenge — a Claude subagent (Agent tool) AND codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/skills/codex/scripts/run.ts <mode>` (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — present agent_text verbatim, never invoke the codex CLI directly). You merge their judgments per-dimension (agree=CONFIRMED / differ=DISAGREE→ask user / status≠ok=single voice, do not halt). Each runs once; never auto-applied.",
  "{{CAPTURE_LEARNINGS}}":
    "_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.",
};

/** 读 frontmatter 的 preamble-tier(粗解析)。 */
function readTier(tmpl: string): number {
  const m = tmpl.match(/^preamble-tier:\s*(\d)/m);
  return m ? Number(m[1]) : 1;
}

/** 解析一个 tmpl → SKILL.md 内容。 */
export function renderTemplate(tmpl: string): string {
  let out = tmpl.replace("{{PREAMBLE}}", preamble(readTier(tmpl)));
  for (const [token, text] of Object.entries(BODY)) {out = out.split(token).join(text);}
  return out;
}

function main(): void {
  const dirs = readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  // 名册对账
  const recon = reconcileRouting(dirs.map((d) => d.name));
  if (!recon.ok) {
    console.error(`SC-6 FAIL: missing=${recon.missing} extra=${recon.extra}`);
    process.exit(1);
  }
  let built = 0;
  for (const d of dirs) {
    const tmplPath = join(SKILLS_DIR, d.name, "SKILL.md.tmpl");
    const out = renderTemplate(readFileSync(tmplPath, "utf8"));
    if (out.includes("{{")) {
      console.error(`${d.name}: unresolved placeholder remains`);
      process.exit(1);
    }
    writeFileSync(join(SKILLS_DIR, d.name, "SKILL.md"), out, "utf8");
    built++;
  }
  console.log(`built ${built} SKILL.md (SC-6 reconcile ok)`);
}

if (import.meta.main) {main();}
