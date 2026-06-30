---
name: freeze
description: |
  Directory write-freeze. Sets a directory boundary; every later Write/Edit
  outside it is hard-denied until /unfreeze. Fail-closed. Always active once set.
  Use when asked to "freeze dir", "lock dir", "restrict writes", 冻结目录.
allowed-tools:
  - Bash
  - Read
  - Write
triggers:
  - freeze dir / lock dir
  - restrict writes
  - 冻结目录 / 只允许改
preamble-tier: 1
hooks:
  PreToolUse:
    - matcher: "Write|Edit"
      hooks:
        - type: command
          command: "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-hooks.ts freeze"
metadata:
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
## Preamble (run first)

```bash
# 插件自检
if [ ! -d "${CLAUDE_PLUGIN_ROOT}/bin" ]; then
  echo "ERROR: parax plugin not installed. ${CLAUDE_PLUGIN_ROOT}/bin not found."
fi

# 项目 slug(跨 session 稳定键)
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
echo "SLUG: $SLUG"

# per-project 存储根:routing-declined / deferred.md / plan 文件等都落在此,
# 后续步骤用裸 touch/重定向写入,先建好父目录,避免首次运行(目录尚不存在)写入即崩
mkdir -p ~/.parax/projects/"$SLUG"

# 路由注入状态
HAS_ROUTING="no"
if [ -f CLAUDE.md ] && grep -q "## Skill routing" CLAUDE.md 2>/dev/null; then
  HAS_ROUTING="yes"
fi
ROUTING_DECLINED="false"
if [ -f "$HOME/.parax/projects/$SLUG/routing-declined" ]; then
  ROUTING_DECLINED="true"
fi
echo "HAS_ROUTING: $HAS_ROUTING"
echo "ROUTING_DECLINED: $ROUTING_DECLINED"
_EXPLAIN_LEVEL=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get explain_level 2>/dev/null || echo "default")
if [ "$_EXPLAIN_LEVEL" != "default" ] && [ "$_EXPLAIN_LEVEL" != "terse" ]; then _EXPLAIN_LEVEL="default"; fi
echo "EXPLAIN_LEVEL: $_EXPLAIN_LEVEL"

# 项目 git 根目录:子代理派发时必须传这个——否则子代理 cwd 可能是
# 插件仓库而非目标项目,plan 里相对路径引用的代码文件就无法解析
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
# stderr 已在 rev-parse 里吞掉,但某些 git 版本仍可能漏:fatal 信息无伤大雅
echo "REPO_ROOT: $REPO_ROOT"

# session 标记(用于统计并发会话数)
mkdir -p ~/.parax/sessions
touch ~/.parax/sessions/"$PPID"
```
Preamble bash has verified the plugin and set `$SLUG` (project slug).
Use `$SLUG` for all per-project store paths: `~/.parax/projects/$SLUG/`.
## Voice

Direct, concrete, builder-to-builder. Name the file, function, command, and user-visible impact. No filler.

No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced, multifaceted. Never corporate or academic. Short paragraphs. End with what to do.

The user has context you do not. Cross-model agreement is a recommendation, not a decision. The user decides.
## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.
## Search Before Building

**Core rule: every claim needs evidence.** Whether the user says it or you propose
it — answer: what's the source? Has anyone done this? Has anyone pointed out a
problem with it?

**Three-layer verification:**

1. **Layer 1 (Established convention)** — official docs exist: cite directly.
2. **Layer 2 (Emerging practice)** — no stable consensus: cite source, mark "for reference".
3. **Layer 3 (First principles)** — docs absent: reason from first principles, mark as
   "first-principles inference".

**Valid evidence:**

| Type | Required content |
|------|-----------------|
| Source code | file path + line number + code snippet |
| Official docs | URL + direct quote |
| Official issue | URL + issue number + key reply |

No assumptions, no conclusions before asking. One question at a time.

<!-- /PREAMBLE -->

Lock file edits to a specific directory. Any Write or Edit operation targeting a
file outside the allowed path will be **blocked** (hard denial — user cannot override,
unlike /careful which asks).

Note: Bash writes (echo >, cp, sed -i) bypass this guard — it only covers the
Write/Edit tools. Stated honestly, not hidden.

## When to invoke this skill

Blocks Write and Edit outside the allowed path. Use when debugging to prevent
accidentally changing unrelated code, or when you want to scope changes to one module.
Use when asked to "freeze dir", "restrict edits to a directory", "lock dir",
"冻结目录", or "只允许改".

## Setup

Ask the user which directory to restrict edits to:

- Question: "Which directory should I restrict edits to? Write/Edit outside this path will be blocked."
- Text input — the user types a path.

Once the user provides a directory path:

1. Resolve it to an absolute path — STOP if the path is invalid (an empty result here
   would otherwise be written as `/` and freeze the entire tree):
```bash
FREEZE_DIR=$(cd "<user-provided-path>" 2>/dev/null && pwd)
if [ -z "$FREEZE_DIR" ]; then
  echo "Path not found — freeze NOT set. Check the directory and re-run." >&2
  exit 1
fi
echo "$FREEZE_DIR"
```

2. Ensure trailing slash and save:
```bash
FREEZE_DIR="${FREEZE_DIR%/}/"
mkdir -p ~/.parax
echo "$FREEZE_DIR" > ~/.parax/freeze-dir.txt
echo "Freeze boundary set: $FREEZE_DIR"
```

Tell the user: "Write/Edit is now restricted to `<path>/`. To lift it, run `/unfreeze`."

## How it works

The hook (declared in this skill's frontmatter `hooks` field) fires on every Write/Edit:
`PreToolUse(Write|Edit)` → `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-hooks.ts freeze` →
`bin/parax-hooks.ts checkFreeze()`.

The hook reads the freeze boundary from `~/.parax/freeze-dir.txt`, then
checks whether the target file_path starts with that directory. If not → DENY. The
boundary persists until `/unfreeze` deletes the state file.

Enforcement rules (checkFreeze, bin/parax-hooks.ts):
- no state file → PASS (no freeze active)
- corrupt / "/" / relative boundary → DENY (fail-closed)
- state file itself → PASS (must be writable to update/lift)
- target inside boundary → PASS
- target outside boundary → DENY (user cannot override)

## Notes

- Freeze applies to Write and Edit tools only — Read, Bash, Glob, Grep are unaffected
- Containment is path-relative (resolve + relative), so `/src` never matches `/src-old`
- Bash writes (echo >, cp, sed -i) are NOT caught — this is an edit guard, not a security boundary
- To deactivate, run `/unfreeze`
