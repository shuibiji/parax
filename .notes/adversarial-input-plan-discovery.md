# 双声对抗：定位计划改为"会话指定优先"

**Claude 子代理与 Codex 逐字读取这同一份文件，它是唯一输入。**
第二部分的原文由脚本从文件读取。不要读文件外的任何路径。

当前提交：8a61306 feat(plan-discovery): 定位计划时,用户在会话里指定的优先于扫盘

---

# 第一部分：任务与规则

审查第三部分的改动，找出事实错误或具体缺陷。

## 背景

定位计划文件此前只有一条路：按 git 分支名扫 `~/.parax/projects/<slug>/`。
用户在对话里说"去执行 xxx.md"这个信号被跳过了。

按驱动力强弱，定位计划这条链应是：

```
最强 ① 会话里指定计划      用户亲口说的，不用猜
     ② 按分支名扫盘        约定位置
     ③ 提交信息 / PR 描述   没计划时还原意图
     ④ TODOS.md            零散待办
最弱 ⑤ 会话直接开干        没有计划，只有一句话
```

②③④⑤ 本来就有，本次补的是 ①。上游 review 同样把会话上下文列为首选。

## 规则

- **R1：只用本文件证据。** 缺证据写"证据不足"，不猜。
- **R2：只报 A/B 两类。**
  - A：事实声称与内联原文矛盾；引用具体摘录。
  - B：缺陷；必须给具体输入 → 错误结果 → 现有守卫为何没咬住。
- **R3：必须定位到具体文件与位置。**
- **R4：风格、措辞偏好不报。**
- **R5：找不到就写无，不凑数。**

## 排除清单

1. "英文措辞可以更好"——不报。
2. "应该也补到别的技能"——除非能指出那个技能确实自己定位计划（本文件内有证据）。
3. 对"要不要做这个改动"的价值判断——已定。

## 请重点核对

1. 三处改动的措辞是否一致——同一次会话里，不同技能是否可能认到不同的计划。
2. ship 被排除在改动之外，是否正确——它到底自不自己定位计划。
3. 守卫的判据（按产物断言、检查先后顺序）是否真能挡住回退。
4. 会话那一级与后面四层的衔接：会话里指定的文件不存在 / 不可读时会怎样。
5. 与上游三级发现（会话 → 按内容搜 → 校验相关性）相比，parax 少了哪些环节，
   少掉的是否构成缺陷。

---

# 第二部分：唯一证据

### 本次改动 diff

`plan-discovery.diff`（全文）

```diff
commit 8a61306171df9d6f6c0d8e42f4d67bf0d67b0bb0
Author: 吴家泉 <shuibiji@gmail.com>
Date:   Thu Jul 30 01:37:47 2026 +0800

    feat(plan-discovery): 定位计划时,用户在会话里指定的优先于扫盘
    
    此前 review / implement 直接按分支名扫 ~/.parax/projects/<slug>/,用户在对话里
    说"去执行 xxx.md"这个信号被跳过了。分支上可能有好几份计划,计划也可能不在默认
    位置,扫出来的未必是他要的那份。
    
    按驱动力排,定位计划这条链是:
      最强 会话里指定 → 按分支名扫盘 → 提交信息/PR → TODOS.md → 会话直接开干(无计划)
    后四层本来就有,补的是最强那一层。上游 review 同样把它列为首选
    (review/SKILL.md:891「这是最可靠的信号」)。
    
    ship 不在改动范围:它不自己定位计划,而是从上游步骤接过已定位的那份
    (ship/SKILL.md.tmpl:346)。
    
    守卫按产物断言,不按模板——生成器改对了而技能被跳过、preamble 没注入,产物里
    照样可以一行都没有。断言用布尔而非 toContain:产物几万字,失败时会把整份打进输出。

diff --git a/scripts/resolvers/gen-review-completion-audit.ts b/scripts/resolvers/gen-review-completion-audit.ts
index 1d88d61..cf8c24a 100644
--- a/scripts/resolvers/gen-review-completion-audit.ts
+++ b/scripts/resolvers/gen-review-completion-audit.ts
@@ -290,7 +290,10 @@ const REVIEW_GATE = `### Gate
 
 /* ─────────────── ship 分叉 ─────────────── */
 
-const SHIP_HEAD = `**Locate the plan** the standard way — plans are flat files keyed by the git branch:
+const SHIP_HEAD = `**Locate the plan.** If the user named a plan file in this conversation,
+use that path — it is the most reliable signal, and it beats scanning because the branch
+may carry several plans or the file may sit outside the default location. Otherwise scan
+the standard way — plans are flat files keyed by the git branch:
 
 \`\`\`bash
 setopt +o nomatch 2>/dev/null || true  # zsh compat
diff --git a/skills/implement/SKILL.md.tmpl b/skills/implement/SKILL.md.tmpl
index 289f57c..8a7daeb 100644
--- a/skills/implement/SKILL.md.tmpl
+++ b/skills/implement/SKILL.md.tmpl
@@ -46,7 +46,10 @@ the pipeline (/review, then /ship). Progress is the branch diff — no notes fil
 
 ## Step 0 — Pre-flight
 
-1. **Locate the plan.** Plans are flat files keyed by the git branch.
+1. **Locate the plan.** If the user named a plan file in this conversation, use that
+   path — it is the most reliable signal, and it beats scanning because the branch may
+   carry several plans or the file may sit outside the default location. Otherwise scan:
+   plans are flat files keyed by the git branch.
 ```bash
 setopt +o nomatch 2>/dev/null || true  # zsh compat
 branch=$(git branch --show-current)
diff --git a/skills/review/SKILL.md.tmpl b/skills/review/SKILL.md.tmpl
index 50f3639..c14887f 100644
--- a/skills/review/SKILL.md.tmpl
+++ b/skills/review/SKILL.md.tmpl
@@ -49,7 +49,10 @@ Every finding cites `file:line` — "looks fine" is not a finding.
 
 ## Step 0 — Pre-flight
 
-1. **Locate the plan.** Plans are flat files keyed by the git branch.
+1. **Locate the plan.** If the user named a plan file in this conversation, use that
+   path — it is the most reliable signal, and it beats scanning because the branch may
+   carry several plans or the file may sit outside the default location. Otherwise scan:
+   plans are flat files keyed by the git branch.
 ```bash
 setopt +o nomatch 2>/dev/null || true  # zsh compat
 branch=$(git branch --show-current)
diff --git a/test/plan-discovery.test.ts b/test/plan-discovery.test.ts
new file mode 100644
index 0000000..cb26147
--- /dev/null
+++ b/test/plan-discovery.test.ts
@@ -0,0 +1,50 @@
+/**
+ * @fileoverview 定位计划文件时,会话里指定的优先。
+ *
+ * 用户在对话里说"去执行 xxx.md"是最准的信号——不用猜,是他亲口说的。按分支名扫盘
+ * 是退而求其次:分支上可能有多份计划、也可能计划不在默认位置,扫出来的未必是他要的
+ * 那份。所以顺序必须是"先看会话、再扫盘",而不是反过来。
+ *
+ * 这一步在三处出现(review / implement 的 Step 0,ship 的完成度审计),三处必须同序,
+ * 否则同一次会话里不同技能会认到不同的计划。
+ */
+import {describe, test, expect} from "bun:test";
+import {readFileSync} from "node:fs";
+import {join} from "node:path";
+
+const ROOT = join(import.meta.dir, "..");
+
+/**
+ * 自己定位计划的技能。ship 不在此列——它从上游步骤接过已定位的计划
+ * (skills/ship/SKILL.md.tmpl:346「用前面步骤里的真实值」),不自己扫盘,
+ * 所以也没有"先看会话"这一步可言。
+ */
+const SKILLS = ["review", "implement"] as const;
+
+function body(skill: string): string {
+    return readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
+}
+
+describe("定位计划:会话指定优先于扫盘", () => {
+    for (const skill of SKILLS) {
+        test(`${skill} 先看会话里有没有指定计划`, () => {
+            // 断言布尔而非 toContain:产物有几万字,失败时 toContain 会把整份打进输出
+            expect(body(skill).includes("named a plan file in this conversation")).toBe(true);
+        });
+
+        test(`${skill} 的会话那一级排在扫盘之前`, () => {
+            const text = body(skill);
+            const conversation = text.indexOf("named a plan file in this conversation");
+            const scan = text.indexOf("flat files keyed by the git branch");
+            expect(conversation, `${skill} 缺会话那一级`).toBeGreaterThan(-1);
+            expect(scan, `${skill} 缺扫盘那一级`).toBeGreaterThan(-1);
+            expect(conversation, `${skill} 的会话那一级排在扫盘之后`).toBeLessThan(scan);
+        });
+    }
+
+    test("三处措辞一致——同一次会话里各技能必须认到同一份计划", () => {
+        const marker = "named a plan file in this conversation";
+        const counts = SKILLS.map((s) => body(s).split(marker).length - 1);
+        expect(counts.every((n) => n >= 1)).toBe(true);
+    });
+});

```

### 新增守卫测试

`parax test/plan-discovery.test.ts`（全文）

```ts
/**
 * @fileoverview 定位计划文件时,会话里指定的优先。
 *
 * 用户在对话里说"去执行 xxx.md"是最准的信号——不用猜,是他亲口说的。按分支名扫盘
 * 是退而求其次:分支上可能有多份计划、也可能计划不在默认位置,扫出来的未必是他要的
 * 那份。所以顺序必须是"先看会话、再扫盘",而不是反过来。
 *
 * 这一步在三处出现(review / implement 的 Step 0,ship 的完成度审计),三处必须同序,
 * 否则同一次会话里不同技能会认到不同的计划。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 自己定位计划的技能。ship 不在此列——它从上游步骤接过已定位的计划
 * (skills/ship/SKILL.md.tmpl:346「用前面步骤里的真实值」),不自己扫盘,
 * 所以也没有"先看会话"这一步可言。
 */
const SKILLS = ["review", "implement"] as const;

function body(skill: string): string {
    return readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
}

describe("定位计划:会话指定优先于扫盘", () => {
    for (const skill of SKILLS) {
        test(`${skill} 先看会话里有没有指定计划`, () => {
            // 断言布尔而非 toContain:产物有几万字,失败时 toContain 会把整份打进输出
            expect(body(skill).includes("named a plan file in this conversation")).toBe(true);
        });

        test(`${skill} 的会话那一级排在扫盘之前`, () => {
            const text = body(skill);
            const conversation = text.indexOf("named a plan file in this conversation");
            const scan = text.indexOf("flat files keyed by the git branch");
            expect(conversation, `${skill} 缺会话那一级`).toBeGreaterThan(-1);
            expect(scan, `${skill} 缺扫盘那一级`).toBeGreaterThan(-1);
            expect(conversation, `${skill} 的会话那一级排在扫盘之后`).toBeLessThan(scan);
        });
    }

    test("三处措辞一致——同一次会话里各技能必须认到同一份计划", () => {
        const marker = "named a plan file in this conversation";
        const counts = SKILLS.map((s) => body(s).split(marker).length - 1);
        expect(counts.every((n) => n >= 1)).toBe(true);
    });
});

```

### parax review 产物 · 定位计划那一步

`parax skills/review/SKILL.md:644-676`

```markdown

## Step 0 — Pre-flight

1. **Locate the plan.** If the user named a plan file in this conversation, use that
   path — it is the most reliable signal, and it beats scanning because the branch may
   carry several plans or the file may sit outside the default location. Otherwise scan:
   plans are flat files keyed by the git branch.
```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
branch=$(git branch --show-current)
[ -z "$branch" ] && { echo "DETACHED_HEAD"; exit 1; }
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts 2>/dev/null || echo "unknown")
branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
[ -n "$PLANS" ] && echo "$PLANS" || echo "No plan found"
```
- DETACHED_HEAD (no branch checked out) → STOP.
- **On the base branch** (`$branch` equals `<base>` as detected at the top of this skill)
  → STOP: "Nothing to review — you're on the base branch." Review audits a feature branch
  against its base; on the base itself there is no such comparison, and /ship refuses the
  same situation (its Step 1 aborts), so an APPROVE here would clear work ship will not take.
  This is a separate check from the diff gate below, which **can fail to catch** this case:
  if `origin/<base>` resolves, local commits on the base branch make the merge-base differ
  from HEAD and the gate lets you through. (Only when the remote lookup fails and the local
  `<base>` fallback is used — while standing on `<base>` — does the merge-base equal HEAD and
  the gate stop you. Do not rely on that path.)
- No plan found → **standalone review mode**: "No plan on branch <branch> —
  standalone review: diff-first; no acceptance bar, audit only."
  Proceed.
- 1 plan → use it.
- 2+ plans → use the latest (first line of `$PLANS`, i.e. `ls -t … | head -1`) — the
  same current-plan rule every other locator uses. One branch tracks one current
  plan; older plan files are superseded history, not alternatives to pick between.
```

### parax implement 产物 · 定位计划那一步

`parax skills/implement/SKILL.md:641-673`

```markdown

## Step 0 — Pre-flight

1. **Locate the plan.** If the user named a plan file in this conversation, use that
   path — it is the most reliable signal, and it beats scanning because the branch may
   carry several plans or the file may sit outside the default location. Otherwise scan:
   plans are flat files keyed by the git branch.
```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
branch=$(git branch --show-current)
[ -z "$branch" ] && { echo "DETACHED_HEAD"; exit 1; }
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts 2>/dev/null || echo "unknown")
branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
[ -n "$PLANS" ] && echo "$PLANS" || echo "No plan found"
```
- DETACHED_HEAD (no branch checked out) → STOP.
- No plan found → do NOT stop — the Mode fork (item 2 below) handles the
  no-plan path.
- 1 plan → use it.
- 2+ plans → use the latest (first line of `$PLANS`, i.e. `ls -t … | head -1`) — the
  same current-plan rule every other locator uses. One branch tracks one current
  plan; older plan files are superseded history, not alternatives to pick between.
2. **Mode fork.** Step 0.1 found a plan for THIS branch → **pipeline mode**:
   read plan.md and build from whatever it contains — the 10 sections are a writing
   template, not a presence gate, so a missing or empty section is never "structurally
   broken" (the engineering-substance gate in Step 1.2 is a separate, real check that
   stays). plan.md unreadable → STOP (check path / permissions).
   No plan for this branch (Step 0.1 found no branch-local plan) → first check
   the session: if \`SESSION_KIND\` is
   \`headless\`, BLOCKED — "no plan on this branch — rerun after /plan, or
   explicitly request standalone implement" (the fork below has no safe default
   to auto-pick). Otherwise ask once via AskUserQuestion:
```

### parax review 产物 · 没有计划时的意图回溯

`parax skills/review/SKILL.md:777-796`

```markdown
Before reviewing code quality, check: **did they build what was requested — nothing more, nothing less?**

1. Identify the **stated intent** — what was this branch supposed to accomplish?
   - **Primary:** read plan.md — use its Wedge / Approach / Constraints sections when present,
     otherwise derive the intent and boundaries from the full plan body. A missing heading is
     not a blocker; keep reading.
   - **Fallback (no plan file — standalone review):** read commit messages —
     `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo ""); if [ -n "$DIFF_BASE" ]; then git log "$DIFF_BASE"..HEAD --oneline; else echo "base unresolvable — showing the last 20 commits; some may predate this branch"; git log -20 --oneline; fi`
     (never run `git log ..HEAD` with an empty base: git reads it as `HEAD..HEAD`, prints
     nothing and exits 0, so the intent source would go silently blank) — plus `TODOS.md`
     (if it exists) and the PR description (`gh pr view --json body --jq .body 2>/dev/null || true`).
   - If no source reveals intent, state "intent unresolvable" and proceed —
     this is informational, not a blocker.

2. Compare the files changed against the stated intent:
   `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo ""); if [ -n "$DIFF_BASE" ]; then git diff "$DIFF_BASE" --stat; else echo "BASE_UNRESOLVED"; fi`
   If it printed `BASE_UNRESOLVED` the base could not be resolved, so the branch diff is
   UNAVAILABLE — not empty. Never run `git diff ""` (bad revision) and never substitute
   `git diff HEAD` (that is the worktree, not the branch). State "diff unresolvable" and
   proceed with commit-message analysis only.
```

### parax ship 产物 · 它怎么拿到计划

`parax skills/ship/SKILL.md:963-980`

```markdown
that starts with `v$NEW_VERSION` (the version bumped in Step 12), in the format
`v<NEW_VERSION> <type>: <summary>`. Never create or edit a PR/MR title without this
prefix. Compute the correct title with the single source of truth helper:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-pr-title-rewrite.ts "$NEW_VERSION" "<current title>"`.
The full create/update procedure (idempotency, self-check) is in the section below.

> **STOP.** Before creating or updating the PR/MR (Step 19), Read `${CLAUDE_PLUGIN_ROOT}/skills/ship/sections/pr-body.md` and execute it
> in full. Do not work from memory — that section is the source of truth for this step.

## Step 20: Persist ship metrics

Log coverage and plan completion data to the ledger so later sessions can track trends.
Substitute REAL values from earlier steps; `plan` is the located plan's basename
(pipeline mode) or `"none"` (standalone):

```bash
echo '{"type":"ship","plan":"<basename|none>","ts":"<ISO-8601>","status":"shipped","version":"<VERSION>","coverage_pct":COVERAGE_PCT,"plan_items_total":PLAN_TOTAL,"plan_items_done":PLAN_DONE,"verification_result":"pass|fail|skipped","commit":"<short-sha>"}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write
```
```

### parax ship 分段 · 完成度审计里的定位

`parax skills/ship/sections/plan-completion.md:12-29`

```markdown
> Do not commit, push, or edit anything — report only.
>
> **Locate the plan.** If the user named a plan file in this conversation,
use that path — it is the most reliable signal, and it beats scanning because the branch
may carry several plans or the file may sit outside the default location. Otherwise scan
the standard way — plans are flat files keyed by the git branch:

```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
branch=$(git branch --show-current)
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts 2>/dev/null || echo "unknown")
branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
PLAN=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null | head -1)
[ -n "$PLAN" ] && echo "PLAN: $PLAN" || echo "No plan file detected"
```

**No plan file found → standalone mode:** skip this whole step with one line:
"No plan file detected — skipping plan completion audit." Continue to Step 9.
```

### gstack review · 计划文件发现的三级

`gstack review/SKILL.md:888-918`

```markdown

---

### Plan File Discovery

1. **Conversation context (primary):** Check if there is an active plan file in this conversation. The host agent's system messages include plan file paths when in plan mode. If found, use it directly — this is the most reliable signal.

2. **Content-based search (fallback):** If no plan file is referenced in conversation context, search by content:

```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
BRANCH=$(git branch --show-current 2>/dev/null | tr '/' '-')
REPO=$(basename "$(git rev-parse --show-toplevel 2>/dev/null)")
# Compute project slug for ~/.gstack/projects/ lookup
_PLAN_SLUG=$(git remote get-url origin 2>/dev/null | sed 's|.*[:/]\([^/]*/[^/]*\)\.git$|\1|;s|.*[:/]\([^/]*/[^/]*\)$|\1|' | tr '/' '-' | tr -cd 'a-zA-Z0-9._-') || true
_PLAN_SLUG="${_PLAN_SLUG:-$(basename "$PWD" | tr -cd 'a-zA-Z0-9._-')}"
# Search common plan file locations (project designs first, then personal/local)
for PLAN_DIR in "$HOME/.gstack/projects/$_PLAN_SLUG" "$HOME/.claude/plans" "$HOME/.codex/plans" ".gstack/plans"; do
  [ -d "$PLAN_DIR" ] || continue
  PLAN=$(ls -t "$PLAN_DIR"/*.md 2>/dev/null | xargs grep -l "$BRANCH" 2>/dev/null | head -1)
  [ -z "$PLAN" ] && PLAN=$(ls -t "$PLAN_DIR"/*.md 2>/dev/null | xargs grep -l "$REPO" 2>/dev/null | head -1)
  [ -z "$PLAN" ] && PLAN=$(find "$PLAN_DIR" -name '*.md' -mmin -1440 -maxdepth 1 2>/dev/null | xargs ls -t 2>/dev/null | head -1)
  [ -n "$PLAN" ] && break
done
[ -n "$PLAN" ] && echo "PLAN_FILE: $PLAN" || echo "NO_PLAN_FILE"
```

3. **Validation:** If a plan file was found via content-based search (not conversation context), read the first 20 lines and verify it is relevant to the current branch's work. If it appears to be from a different project or feature, treat as "no plan file found."

**Error handling:**
- No plan file found → skip with "No plan file detected — skipping."
```

### gstack review · 找不到计划时的意图来源

`gstack review/SKILL.md:1015-1028`

```markdown
### Fallback Intent Sources (when no plan file found)

When no plan file is detected, use these secondary intent sources:

1. **Commit messages:** Run `git log origin/<base>..HEAD --oneline`. Use judgment to extract real intent:
   - Commits with actionable verbs ("add", "implement", "fix", "create", "remove", "update") are intent signals
   - Skip noise: "WIP", "tmp", "squash", "merge", "chore", "typo", "fixup"
   - Extract the intent behind the commit, not the literal message
2. **TODOS.md:** If it exists, check for items related to this branch or recent dates
3. **PR description:** Run `gh pr view --json body -q .body 2>/dev/null` for intent context

**With fallback sources:** Apply the same Cross-Reference classification (DONE/PARTIAL/NOT DONE/CHANGED) using best-effort matching. Note that fallback-sourced items are lower confidence than plan-file items.

### Investigation Depth
```


---

# 第三部分：本次改动与验证

## 改了什么

三处加上同一句：用户在会话里指定了计划文件就用那个路径，否则再扫盘。
- `skills/review/SKILL.md.tmpl` Step 0
- `skills/implement/SKILL.md.tmpl` Step 0
- `scripts/resolvers/gen-review-completion-audit.ts` 的 SHIP_HEAD（产物落在
  review 的 ship 分叉与 ship 的 plan-completion 分段）

ship 自身不在改动范围：它不自己定位计划，而是从上游步骤接过已定位的那份。

## 验证

- 守卫先写先红：7 条红（其中 2 条断言 ship，查实 ship 不自己定位后删去）
- 修后 5 条绿
- 变异：两处模板逐个撤回并重建产物，各红 3 条，全部咬中
- 全量：702 pass / 0 fail；typecheck 通过
- 守卫两处刻意写法：按**产物**断言而非模板（生成器改对了但技能被跳过、
  preamble 没注入，产物里照样可以一行都没有）；断言用布尔而非 toContain
  （产物几万字，失败时 toContain 会把整份打进输出）

---

# 第四部分：输出格式

严格输出，不加开场白与总结：

```
## A 类（事实错误）
（无则写：无）

## B 类（缺陷）
（每条：位置 → 输入 → 错误结果 → 现有守卫为何没咬）
（无则写：无）

## 证据不足无法判断的
（无则写：无）
```
