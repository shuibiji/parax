---
name: careful
description: |
  Safety guard. Before every Bash command, inspect for destructive patterns
  (rm -rf, DROP TABLE, force push, git reset --hard, kubectl/docker delete) and
  ask the user to confirm (soft, may proceed). Always active once installed.
  Use when asked to "be careful", "safety mode", "prod mode", 小心一点.
allowed-tools:
  - Bash
triggers:
  - be careful
  - safety mode / prod mode
  - 小心一点 / 安全模式
preamble-tier: 1
hooks:
  PreToolUse:
    - matcher: "Bash"
      hooks:
        - type: command
          command: "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-hooks.ts careful"
          statusMessage: "Checking for destructive commands..."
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

Warns before destructive bash commands. User can override each warning — this is a
soft guard (unlike /freeze which hard-denies). Always active once installed.

## When to invoke this skill

Warns before rm -rf, DROP TABLE, force-push, git reset --hard, kubectl delete,
docker rm -f, and similar destructive operations. Use when touching production,
debugging, or working in a shared environment. Use when asked to "be careful",
"safety mode", "prod mode", or "小心一点".

The hook is registered in this skill's frontmatter `hooks` field:
`PreToolUse(Bash)` → `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-hooks.ts careful`.
It fires on every Bash command automatically — no need to keep the skill loaded.

## What's protected

| Pattern | Risk |
|---------|------|
| `rm -rf` / `rm -r` / `rm --recursive` (non-whitelist targets) | Recursive delete |
| `DROP TABLE` / `DROP DATABASE` / `TRUNCATE` | Data loss |
| `git push --force` / `-f` (excluding `--force-with-lease`) | History rewrite |
| `git reset --hard` | Uncommitted work loss |
| `git checkout .` / `git restore .` | Uncommitted work loss |
| `kubectl delete` | Production impact |
| `docker rm -f` / `docker system prune` / `docker rmi -f` | Container/image loss |

## Safe exceptions

These are allowed without warning:
- `rm -rf node_modules` / `.next` / `dist` / `build` / `.turbo` / `coverage` / `__pycache__` / `.cache` / `target`

## How it works

The hook script (`bin/parax-hooks.ts careful`) reads the Bash command from
the hook JSON payload, then calls `checkCareful()` in `bin/parax-hooks.ts`:

- no command / empty → `{}` (PASS, silent)
- matched destructive pattern → `{ permissionDecision: "ask", message: "..." }` (warn, user can proceed)
- build-artifact whitelist match → `{}` (PASS, no warning)
- unparseable command → `{}` (PASS, fail-open — never block normal work)

The enforcement logic is pure — all checks live in `bin/parax-hooks.ts`. The hook script
is a thin wrapper that handles JSON I/O and delegates to the shared library.

## Notes

- `--force-with-lease` is intentionally NOT flagged (safe git pattern).
- Commands containing `..` or shell operators (`&&`/`||`/`;`) with rm → conservative: warn.
- To disable: remove the `PreToolUse` entry from the `hooks` field in this skill's frontmatter.
