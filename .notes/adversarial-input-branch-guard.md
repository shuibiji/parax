# 双声对抗：分支闸从"定位计划"里拆出来

**Claude 子代理与 Codex 逐字读取这同一份文件，它是唯一输入。**
第二部分的原文由脚本按标记从文件抽取。不要读文件外的任何路径。

当前提交：e2b4ee7 fix(gates): 分支闸从"定位计划"里拆出来,指定计划不再能绕过它

---

# 第一部分：任务与规则

审查第三部分的改动，找出事实错误或具体缺陷。

## 背景（前情，已确认）

上一轮加了"用户在会话里指定了计划文件就用那个路径，否则才扫盘"。
但两道分支闸（没检出分支 DETACHED_HEAD、站在基线分支上）本来就写在扫盘那段 bash 里：
`$branch` 只在那段赋值、`DETACHED_HEAD` 也只由那段打印。用户一指定计划，
整段不跑，两道闸跟着失效——站在基线分支上也能开审。

本次把分支检查拆成独立的第一步。上游 review 同样是 Step 1 检查分支、
之后才 Plan File Discovery，两者不绑在一起（见摘录）。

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
2. 对"要不要拆这一步"的价值判断——已定。
3. "implement 的基线分支闸上游没有"——implement 本身上游就没有这个技能，
   该闸是本项目自加的，理由写在第三部分；只有在能指出它导致具体失败时才报。

## 请重点核对

1. 拆分后 `$branch` 这个变量的作用域：第二步的 bash 还在用它，第一步的 bash 是
   另一个代码块——跨块引用成立吗？失败会怎样？
2. 两道闸现在真的"永远跑"了吗，还是仍有路径能跳过。
3. 新加的"用户点名的计划读不出来 → STOP"与下游各分支是否接得上。
4. 下游判据仍写着 branch-local / "found no plan"——与"计划可以在默认位置之外"
   是否自洽（这是上一轮双声指出、本次未处理的一条，请独立判断严重度）。
5. ship 的完成度审计（本次未改）是否也存在同样的绕过。
6. 守卫的判据是否真能挡住回退——尤其"闸不在 Otherwise 分支里"这条的锚点选择。

---

# 第二部分：唯一证据

### 本次改动 diff

`branch-guard.diff`（全文）

```diff
commit e2b4ee75ce8cfcf955a5926d24c9333783eb75ed
Author: 吴家泉 <shuibiji@gmail.com>
Date:   Thu Jul 30 02:10:20 2026 +0800

    fix(gates): 分支闸从"定位计划"里拆出来,指定计划不再能绕过它
    
    上一提交加了"会话里指定了计划就用那个路径,否则才扫盘"。问题在于两道分支闸
    (没检出分支、站在基线分支上)本来就写在扫盘那段 bash 里 —— $branch 只在那段赋值、
    DETACHED_HEAD 也只由那段打印。用户一指定计划,整段不跑,两道闸跟着失效。
    
    后果:站在基线分支上说"审一下 xxx.md",review 会照审并可能给出 APPROVE。
    产物自己写明这道闸是独立的、下游的 diff 闸挡不住这种情况
    (origin/<base> 能解析时,基线上的本地提交会让 merge-base 不等于 HEAD,闸放行)。
    
    改成上游的形状:先 Step 0.1 检查分支(永远跑),再 Step 0.2 找计划。上游 review 同样
    是 Step 1 检查分支、之后才 Plan File Discovery,两者不绑在一起。
    
    implement 此前只有 detached 一道闸,这次补上基线分支那道:实现会落提交,在基线上
    落的提交绕过整条 review→ship 路径,而 review 对同样情形是拒绝的。
    
    顺带补一条双声指出的缺口:用户点名的计划文件读不出来时 STOP,不回退扫盘 ——
    他指着一个文件,却去审另一个,比停下更糟。
    
    变异验证:两处各删掉整个分支检查步,各红 2 条。
    (第一版变异只删了 detached 那一道,把基线那道留在原位,只红 1 条 —— 变异做得不够狠
    会让守卫看起来比实际弱。计数逻辑也修了:原先取最后一个以 fail 结尾的行,
    会抓到逐条打印的失败用例而不是汇总行,数出来偏小。)
    
    改编号连带修一处钉死 Step 0.1 的既有断言。全量 713 pass / 0 fail。

diff --git a/skills/implement/SKILL.md.tmpl b/skills/implement/SKILL.md.tmpl
index 8a7daeb..1bbc25f 100644
--- a/skills/implement/SKILL.md.tmpl
+++ b/skills/implement/SKILL.md.tmpl
@@ -46,32 +46,47 @@ the pipeline (/review, then /ship). Progress is the branch diff — no notes fil
 
 ## Step 0 — Pre-flight
 
-1. **Locate the plan.** If the user named a plan file in this conversation, use that
+1. **Check the branch.** This runs first and always — it does not depend on where the
+   plan comes from. Folding these stops into plan discovery would let a user-named plan
+   skip them.
+```bash
+branch=$(git branch --show-current)
+[ -z "$branch" ] && { echo "DETACHED_HEAD"; exit 1; }
+echo "BRANCH: $branch"
+```
+- DETACHED_HEAD (no branch checked out) → STOP.
+- **On the base branch** (`$branch` equals `<base>` as detected at the top of this skill)
+  → STOP: "You're on the base branch — create a feature branch first." Implementation
+  lands commits; on the base itself those commits bypass the whole review-then-ship path,
+  and /review refuses the same situation (its Step 0 aborts), so work built here has no
+  route to delivery.
+
+2. **Locate the plan.** If the user named a plan file in this conversation, use that
    path — it is the most reliable signal, and it beats scanning because the branch may
    carry several plans or the file may sit outside the default location. Otherwise scan:
    plans are flat files keyed by the git branch.
 ```bash
 setopt +o nomatch 2>/dev/null || true  # zsh compat
-branch=$(git branch --show-current)
-[ -z "$branch" ] && { echo "DETACHED_HEAD"; exit 1; }
 SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts 2>/dev/null || echo "unknown")
 branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
 PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
 [ -n "$PLANS" ] && echo "$PLANS" || echo "No plan found"
 ```
-- DETACHED_HEAD (no branch checked out) → STOP.
-- No plan found → do NOT stop — the Mode fork (item 2 below) handles the
+- A user-named plan that cannot be read → STOP: "Named plan file unreadable: <path>."
+  Do not fall back to scanning — the user pointed at a specific file; silently building
+  against a different one is worse than stopping.
+- No plan found → do NOT stop — the Mode fork (item 3 below) handles the
   no-plan path.
 - 1 plan → use it.
 - 2+ plans → use the latest (first line of `$PLANS`, i.e. `ls -t … | head -1`) — the
   same current-plan rule every other locator uses. One branch tracks one current
   plan; older plan files are superseded history, not alternatives to pick between.
-2. **Mode fork.** Step 0.1 found a plan for THIS branch → **pipeline mode**:
+3. **Mode fork.** Step 0.2 found a plan for THIS branch → **pipeline mode**:
    read plan.md and build from whatever it contains — the 10 sections are a writing
    template, not a presence gate, so a missing or empty section is never "structurally
    broken" (the engineering-substance gate in Step 1.2 is a separate, real check that
    stays). plan.md unreadable → STOP (check path / permissions).
-   No plan for this branch (Step 0.1 found no branch-local plan) → first check
+   No plan for this branch (Step 0.2 found no plan) → first check
    the session: if \`SESSION_KIND\` is
    \`headless\`, BLOCKED — "no plan on this branch — rerun after /plan, or
    explicitly request standalone implement" (the fork below has no safe default
@@ -83,7 +98,7 @@ PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
    If B: **standalone mode** — skip Steps 1.1–1.3 (no plan, no ledger gate, no
    case file to consume) and continue from Step 1.4.
 
-3. **Load prior learnings.**
+4. **Load prior learnings.**
    `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search --limit 10`
 
 ---
diff --git a/skills/review/SKILL.md.tmpl b/skills/review/SKILL.md.tmpl
index c14887f..44dec45 100644
--- a/skills/review/SKILL.md.tmpl
+++ b/skills/review/SKILL.md.tmpl
@@ -49,18 +49,13 @@ Every finding cites `file:line` — "looks fine" is not a finding.
 
 ## Step 0 — Pre-flight
 
-1. **Locate the plan.** If the user named a plan file in this conversation, use that
-   path — it is the most reliable signal, and it beats scanning because the branch may
-   carry several plans or the file may sit outside the default location. Otherwise scan:
-   plans are flat files keyed by the git branch.
+1. **Check the branch.** This runs first and always — it does not depend on where the
+   plan comes from. Both stops below are about *whether reviewing makes sense here at
+   all*; folding them into plan discovery would let a user-named plan skip them.
 ```bash
-setopt +o nomatch 2>/dev/null || true  # zsh compat
 branch=$(git branch --show-current)
 [ -z "$branch" ] && { echo "DETACHED_HEAD"; exit 1; }
-SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts 2>/dev/null || echo "unknown")
-branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
-PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
-[ -n "$PLANS" ] && echo "$PLANS" || echo "No plan found"
+echo "BRANCH: $branch"
 ```
 - DETACHED_HEAD (no branch checked out) → STOP.
 - **On the base branch** (`$branch` equals `<base>` as detected at the top of this skill)
@@ -72,6 +67,21 @@ PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
   from HEAD and the gate lets you through. (Only when the remote lookup fails and the local
   `<base>` fallback is used — while standing on `<base>` — does the merge-base equal HEAD and
   the gate stop you. Do not rely on that path.)
+
+2. **Locate the plan.** If the user named a plan file in this conversation, use that
+   path — it is the most reliable signal, and it beats scanning because the branch may
+   carry several plans or the file may sit outside the default location. Otherwise scan:
+   plans are flat files keyed by the git branch.
+```bash
+setopt +o nomatch 2>/dev/null || true  # zsh compat
+SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts 2>/dev/null || echo "unknown")
+branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
+PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
+[ -n "$PLANS" ] && echo "$PLANS" || echo "No plan found"
+```
+- A user-named plan that cannot be read → STOP: "Named plan file unreadable: <path>."
+  Do not fall back to scanning — the user pointed at a specific file; silently reviewing
+  a different one is worse than stopping.
 - No plan found → **standalone review mode**: "No plan on branch <branch> —
   standalone review: diff-first; no acceptance bar, audit only."
   Proceed.
@@ -79,7 +89,7 @@ PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
 - 2+ plans → use the latest (first line of `$PLANS`, i.e. `ls -t … | head -1`) — the
   same current-plan rule every other locator uses. One branch tracks one current
   plan; older plan files are superseded history, not alternatives to pick between.
-2. **Gate: is there an implementation to review?**
+3. **Gate: is there an implementation to review?**
    `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")`
    Three outcomes — do NOT conflate the first two:
    - `DIFF_BASE` empty (merge-base failed — the base itself is unresolvable; the command
@@ -96,7 +106,7 @@ PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
      pass (Step 2.3) covers worktree-only standalone reviews.
    - Otherwise → `git diff "$DIFF_BASE" --stat` shows the implementation; proceed.
 
-3. **Probe /codegraph.** Use callers/impact/explore for the audit.
+4. **Probe /codegraph.** Use callers/impact/explore for the audit.
 
    {{CODEGRAPH_PROBE}}
 
diff --git a/test/branch-guard.test.ts b/test/branch-guard.test.ts
new file mode 100644
index 0000000..7e5987e
--- /dev/null
+++ b/test/branch-guard.test.ts
@@ -0,0 +1,76 @@
+/**
+ * @fileoverview 分支闸必须独立于"定位计划",而且排在它前面。
+ *
+ * 分支闸是两道:没检出分支(detached HEAD)、站在基线分支上。它们跟"去哪找计划"
+ * 是两件事,历史上却写在同一段 bash 里——那段一旦被跳过,闸也跟着没了。
+ *
+ * "会话里指定了计划就用那个路径,否则才扫盘"这条规则把这个绑定暴露了出来:
+ * 用户指定计划时整段扫盘不跑,于是站在基线分支上也能开审。产物自己写明这道闸
+ * 是独立的,下游的 diff 闸挡不住这种情况(skills/review/SKILL.md 的 base-branch 条目)。
+ *
+ * 上游把它拆成两步:先 Step 1 检查分支(在基线上就停),再往后才找计划文件。
+ * 这里钉死同一个形状——分支闸先出现,且不在"定位计划"那一段里面。
+ */
+import {describe, test, expect} from "bun:test";
+import {readFileSync} from "node:fs";
+import {join} from "node:path";
+
+const ROOT = join(import.meta.dir, "..");
+
+/**
+ * 分支闸的判据。锚在"这一条会让你停下"的那句上,不用裸词——
+ * "on the base branch" 在解释性段落里也出现,拿它当锚会命中说明文字而不是闸本身。
+ * 两处的停法不同(一个是无事可审、一个是先开分支),所以各写各的。
+ */
+const SITES = [
+    {
+        name: "review",
+        file: "skills/review/SKILL.md",
+        guards: [
+            "- DETACHED_HEAD (no branch checked out) → STOP.",
+            '→ STOP: "Nothing to review — you\'re on the base branch."',
+        ],
+    },
+    {
+        name: "implement",
+        file: "skills/implement/SKILL.md",
+        guards: [
+            "- DETACHED_HEAD (no branch checked out) → STOP.",
+            '→ STOP: "You\'re on the base branch — create a feature branch first."',
+        ],
+    },
+] as const;
+
+function body(rel: string): string {
+    return readFileSync(join(ROOT, rel), "utf8");
+}
+
+/** "定位计划"那一段的起点。 */
+function locateStart(text: string): number {
+    return text.indexOf("**Locate the plan");
+}
+
+describe("分支闸独立于定位计划", () => {
+    for (const site of SITES) {
+        for (const guard of site.guards) {
+            test(`${site.name}:「${guard}」这道闸排在定位计划之前`, () => {
+                const text = body(site.file);
+                const guardAt = text.indexOf(guard);
+                const locateAt = locateStart(text);
+                expect(guardAt, `${site.name} 找不到「${guard}」`).toBeGreaterThan(-1);
+                expect(locateAt, `${site.name} 找不到定位计划那一段`).toBeGreaterThan(-1);
+                expect(guardAt, `${site.name} 的「${guard}」排在定位计划之后`).toBeLessThan(locateAt);
+            });
+        }
+
+        test(`${site.name}:分支闸不在"否则才扫盘"的分支里`, () => {
+            // 闸若落在 Otherwise 之后,用户指定计划时整段不跑,闸跟着失效。
+            const text = body(site.file);
+            const otherwise = text.indexOf("Otherwise scan");
+            for (const guard of site.guards) {
+                const guardAt = text.indexOf(guard);
+                expect(guardAt, `${site.name} 的「${guard}」落在了 Otherwise 分支里`).toBeLessThan(otherwise);
+            }
+        });
+    }
+});
diff --git a/test/workflow-mode-matrix.test.ts b/test/workflow-mode-matrix.test.ts
index 5e1db2f..795a1bb 100644
--- a/test/workflow-mode-matrix.test.ts
+++ b/test/workflow-mode-matrix.test.ts
@@ -41,7 +41,7 @@ describe("没有 plan 时的三类分流", () => {
     test("implement:有 plan 走 pipeline；无 plan 的 headless 阻断，交互可选 standalone", () => {
         const text = skill("implement");
         expect(text).toContain("No plan found → do NOT stop");
-        expect(text).toContain("Step 0.1 found a plan for THIS branch → pipeline mode");
+        expect(text).toContain("Step 0.2 found a plan for THIS branch → pipeline mode");
         expect(text).toContain("if SESSION_KIND is headless, BLOCKED");
         expect(text).toContain("explicitly request standalone implement");
         expect(text).toContain("If B: standalone mode");

```

### 新增守卫 · 分支闸

`parax test/branch-guard.test.ts`（全文）

```ts
/**
 * @fileoverview 分支闸必须独立于"定位计划",而且排在它前面。
 *
 * 分支闸是两道:没检出分支(detached HEAD)、站在基线分支上。它们跟"去哪找计划"
 * 是两件事,历史上却写在同一段 bash 里——那段一旦被跳过,闸也跟着没了。
 *
 * "会话里指定了计划就用那个路径,否则才扫盘"这条规则把这个绑定暴露了出来:
 * 用户指定计划时整段扫盘不跑,于是站在基线分支上也能开审。产物自己写明这道闸
 * 是独立的,下游的 diff 闸挡不住这种情况(skills/review/SKILL.md 的 base-branch 条目)。
 *
 * 上游把它拆成两步:先 Step 1 检查分支(在基线上就停),再往后才找计划文件。
 * 这里钉死同一个形状——分支闸先出现,且不在"定位计划"那一段里面。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 分支闸的判据。锚在"这一条会让你停下"的那句上,不用裸词——
 * "on the base branch" 在解释性段落里也出现,拿它当锚会命中说明文字而不是闸本身。
 * 两处的停法不同(一个是无事可审、一个是先开分支),所以各写各的。
 */
const SITES = [
    {
        name: "review",
        file: "skills/review/SKILL.md",
        guards: [
            "- DETACHED_HEAD (no branch checked out) → STOP.",
            '→ STOP: "Nothing to review — you\'re on the base branch."',
        ],
    },
    {
        name: "implement",
        file: "skills/implement/SKILL.md",
        guards: [
            "- DETACHED_HEAD (no branch checked out) → STOP.",
            '→ STOP: "You\'re on the base branch — create a feature branch first."',
        ],
    },
] as const;

function body(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
}

/** "定位计划"那一段的起点。 */
function locateStart(text: string): number {
    return text.indexOf("**Locate the plan");
}

describe("分支闸独立于定位计划", () => {
    for (const site of SITES) {
        for (const guard of site.guards) {
            test(`${site.name}:「${guard}」这道闸排在定位计划之前`, () => {
                const text = body(site.file);
                const guardAt = text.indexOf(guard);
                const locateAt = locateStart(text);
                expect(guardAt, `${site.name} 找不到「${guard}」`).toBeGreaterThan(-1);
                expect(locateAt, `${site.name} 找不到定位计划那一段`).toBeGreaterThan(-1);
                expect(guardAt, `${site.name} 的「${guard}」排在定位计划之后`).toBeLessThan(locateAt);
            });
        }

        test(`${site.name}:分支闸不在"否则才扫盘"的分支里`, () => {
            // 闸若落在 Otherwise 之后,用户指定计划时整段不跑,闸跟着失效。
            const text = body(site.file);
            const otherwise = text.indexOf("Otherwise scan");
            for (const guard of site.guards) {
                const guardAt = text.indexOf(guard);
                expect(guardAt, `${site.name} 的「${guard}」落在了 Otherwise 分支里`).toBeLessThan(otherwise);
            }
        });
    }
});

```

### 上一轮守卫 · 定位计划（本次未改）

`parax test/plan-discovery.test.ts`（全文）

```ts
/**
 * @fileoverview 定位计划文件时,会话里指定的优先。
 *
 * 用户在对话里说"去执行 xxx.md"是最准的信号——不用猜,是他亲口说的。按分支名扫盘
 * 是退而求其次:分支上可能有多份计划、也可能计划不在默认位置,扫出来的未必是他要的
 * 那份。所以顺序必须是"先看会话、再扫盘",而不是反过来。
 *
 * 三处各自扫盘,必须同序同措辞——否则同一次会话里,review 用会话指定的那份、
 * ship 的完成度审计用 `ls -t | head -1` 扫出来的另一份,审的根本不是同一个计划。
 *
 * 判据要锚在"定位计划"那一段之内:review 的产物里这段文字出现两次(它自己的 Step 0
 * 一次、内联的 ship 分叉一次),拿整份文件做 indexOf 会比到另一处,撤回 Step 0 也照绿。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

const CONVERSATION_FIRST = "named a plan file in this conversation";
const SCAN = "flat files keyed by the git branch";

/**
 * 自己定位计划的三处产物。
 * ship 走的是分段文件(完成度审计),不在主 SKILL.md 里——按主文件路径去找会漏掉它,
 * 而它恰恰是唯一由生成器注入的那处。
 */
const SITES = [
    {name: "review", file: "skills/review/SKILL.md"},
    {name: "implement", file: "skills/implement/SKILL.md"},
    {name: "ship 完成度审计", file: "skills/ship/sections/plan-completion.md"},
] as const;

function body(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
}

/**
 * 切出"定位计划"那一段:从这一处的 **Locate the plan 起,到它的 bash 块结束。
 * 不切段直接在整份文件上比,会比到别处的拷贝。
 */
function locateBlock(text: string, occurrence = 0): string {
    const marker = "**Locate the plan";
    let from = -1;
    for (let i = 0; i <= occurrence; i++) {
        from = text.indexOf(marker, from + 1);
        if (from < 0) {
            return "";
        }
    }
    const fence = text.indexOf("```", from);
    const end = fence < 0 ? text.length : text.indexOf("```", fence + 3);
    return text.slice(from, end < 0 ? text.length : end);
}

describe("定位计划:会话指定优先于扫盘", () => {
    for (const site of SITES) {
        test(`${site.name} 的定位段落里有会话那一级`, () => {
            const block = locateBlock(body(site.file));
            expect(block.length, `${site.name} 找不到定位段落`).toBeGreaterThan(0);
            expect(block.includes(CONVERSATION_FIRST)).toBe(true);
        });

        test(`${site.name} 的会话那一级排在扫盘之前`, () => {
            const block = locateBlock(body(site.file));
            const conversation = block.indexOf(CONVERSATION_FIRST);
            const scan = block.indexOf(SCAN);
            expect(conversation, `${site.name} 缺会话那一级`).toBeGreaterThan(-1);
            expect(scan, `${site.name} 缺扫盘那一级`).toBeGreaterThan(-1);
            expect(conversation, `${site.name} 的会话那一级排在扫盘之后`).toBeLessThan(scan);
        });
    }

    test("三处的会话那一句逐字相同", () => {
        // 只数标记串出现次数是挡不住漂移的:保留那 6 个词、把后半句改成"除非它同时
        // 匹配分支名,否则忽略",标记还在、顺序还对,而 review 用会话指定的那份、
        // implement 用扫出来的那份——测试却全绿。所以要比整句。
        const sentences = SITES.map((site) => {
            const block = locateBlock(body(site.file));
            const from = block.indexOf("If the user " + CONVERSATION_FIRST);
            const to = block.indexOf("Otherwise scan", from);
            return {name: site.name, text: block.slice(from, to).replace(/\s+/g, " ").trim()};
        });
        for (const s of sentences) {
            expect(s.text.length, `${s.name} 抽不出会话那一句`).toBeGreaterThan(0);
        }
        const [first, ...rest] = sentences;
        for (const s of rest) {
            expect(s.text, `${s.name} 与 ${first!.name} 措辞不同`).toBe(first!.text);
        }
    });
});

describe("产物与模板同源", () => {
    // 只断产物挡不住反向漂移:改了产物没改模板,下次重建就静默回退,而且回退发生在
    // "绿"的状态里。这里核对每处产物的源头都带着同一句。
    const SOURCES = [
        {name: "review 模板", file: "skills/review/SKILL.md.tmpl"},
        {name: "implement 模板", file: "skills/implement/SKILL.md.tmpl"},
        {name: "ship 分段的生成器", file: "scripts/resolvers/gen-review-completion-audit.ts"},
    ] as const;

    for (const src of SOURCES) {
        test(`${src.name} 里有会话那一级`, () => {
            expect(body(src.file).includes(CONVERSATION_FIRST)).toBe(true);
        });
    }
});

```

### parax review 产物 · Step 0 全文

`parax skills/review/SKILL.md:645-737`

```markdown
## Step 0 — Pre-flight

1. **Check the branch.** This runs first and always — it does not depend on where the
   plan comes from. Both stops below are about *whether reviewing makes sense here at
   all*; folding them into plan discovery would let a user-named plan skip them.
```bash
branch=$(git branch --show-current)
[ -z "$branch" ] && { echo "DETACHED_HEAD"; exit 1; }
echo "BRANCH: $branch"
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

2. **Locate the plan.** If the user named a plan file in this conversation, use that
   path — it is the most reliable signal, and it beats scanning because the branch may
   carry several plans or the file may sit outside the default location. Otherwise scan:
   plans are flat files keyed by the git branch.
```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts 2>/dev/null || echo "unknown")
branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
[ -n "$PLANS" ] && echo "$PLANS" || echo "No plan found"
```
- A user-named plan that cannot be read → STOP: "Named plan file unreadable: <path>."
  Do not fall back to scanning — the user pointed at a specific file; silently reviewing
  a different one is worse than stopping.
- No plan found → **standalone review mode**: "No plan on branch <branch> —
  standalone review: diff-first; no acceptance bar, audit only."
  Proceed.
- 1 plan → use it.
- 2+ plans → use the latest (first line of `$PLANS`, i.e. `ls -t … | head -1`) — the
  same current-plan rule every other locator uses. One branch tracks one current
  plan; older plan files are superseded history, not alternatives to pick between.
3. **Gate: is there an implementation to review?**
   `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")`
   Three outcomes — do NOT conflate the first two:
   - `DIFF_BASE` empty (merge-base failed — the base itself is unresolvable; the command
     already degrades to the LOCAL base branch first, so this means neither resolved) →
     NOT "nothing implemented". Warn "diff base unresolvable — proceeding; the checklist
     round runs defensively" and continue.
   - `DIFF_BASE` equals `git rev-parse HEAD` (branch not diverged — no branch diff) →
     **Pipeline mode:** STOP. "Nothing implemented yet — run /implement first."
     **Standalone mode** (Step 0 located no plan): the branch may carry unstaged worktree
     changes not yet committed — warn "branch not diverged from base; only unstaged changes
     (if any) are reviewed" and continue. Note: checklist subagents and adversarial review
     skip when there is no branch diff to dispatch against (the three-state baseState
     logic in those steps respects the no-branch-diff guard); the main critical
     pass (Step 2.3) covers worktree-only standalone reviews.
   - Otherwise → `git diff "$DIFF_BASE" --stat` shows the implementation; proceed.

4. **Probe /codegraph.** Use callers/impact/explore for the audit.

   **Codegraph Probe Rules**

Every fact must come from codegraph or Read, or be marked "unverified". Do not fabricate.

### Availability

Call /codegraph (external adapter). It owns the availability probe; the caller degrades:
- Available (exit 0) → use all codegraph structured data
- Stale (exit 2) → data may be behind the working tree; use existing data with caution;
  cross-verify critical findings with Read
- Unavailable (exit 1) → codegraph outputs "unavailable", degrade to Glob + Read + grep
- Do NOT re-run codegraph's own probe (but do execute the fallback below)

### Degrade path

| Priority | Tool | Degrade |
|----------|------|---------|
| Module structure | codegraph files | Glob top-level dirs + build files |
| Related code | codegraph explore | Grep keywords + Read key files |
| Caller relationships | codegraph callers | grep class/method name across project |
| Deep read (fix) | codegraph explore full chain | Read file by file, grep calls |
| Deep read (refactor) | codegraph callers/impact/explore | grep every public method; Read core files |

### Marking

- codegraph source → mark "[source: codegraph]"
- Degraded source → mark "[source: Glob/Read, non-indexed]" or "🟡 callers from grep, may miss some"
- Neither available → mark "🟡 not obtained"

---
```

### parax implement 产物 · Step 0 全文

`parax skills/implement/SKILL.md:642-701`

```markdown
## Step 0 — Pre-flight

1. **Check the branch.** This runs first and always — it does not depend on where the
   plan comes from. Folding these stops into plan discovery would let a user-named plan
   skip them.
```bash
branch=$(git branch --show-current)
[ -z "$branch" ] && { echo "DETACHED_HEAD"; exit 1; }
echo "BRANCH: $branch"
```
- DETACHED_HEAD (no branch checked out) → STOP.
- **On the base branch** (`$branch` equals `<base>` as detected at the top of this skill)
  → STOP: "You're on the base branch — create a feature branch first." Implementation
  lands commits; on the base itself those commits bypass the whole review-then-ship path,
  and /review refuses the same situation (its Step 0 aborts), so work built here has no
  route to delivery.

2. **Locate the plan.** If the user named a plan file in this conversation, use that
   path — it is the most reliable signal, and it beats scanning because the branch may
   carry several plans or the file may sit outside the default location. Otherwise scan:
   plans are flat files keyed by the git branch.
```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts 2>/dev/null || echo "unknown")
branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
[ -n "$PLANS" ] && echo "$PLANS" || echo "No plan found"
```
- A user-named plan that cannot be read → STOP: "Named plan file unreadable: <path>."
  Do not fall back to scanning — the user pointed at a specific file; silently building
  against a different one is worse than stopping.
- No plan found → do NOT stop — the Mode fork (item 3 below) handles the
  no-plan path.
- 1 plan → use it.
- 2+ plans → use the latest (first line of `$PLANS`, i.e. `ls -t … | head -1`) — the
  same current-plan rule every other locator uses. One branch tracks one current
  plan; older plan files are superseded history, not alternatives to pick between.
3. **Mode fork.** Step 0.2 found a plan for THIS branch → **pipeline mode**:
   read plan.md and build from whatever it contains — the 10 sections are a writing
   template, not a presence gate, so a missing or empty section is never "structurally
   broken" (the engineering-substance gate in Step 1.2 is a separate, real check that
   stays). plan.md unreadable → STOP (check path / permissions).
   No plan for this branch (Step 0.2 found no plan) → first check
   the session: if \`SESSION_KIND\` is
   \`headless\`, BLOCKED — "no plan on this branch — rerun after /plan, or
   explicitly request standalone implement" (the fork below has no safe default
   to auto-pick). Otherwise ask once via AskUserQuestion:
   > No plan on this branch. How do you want to build?
   > A) Run /plan first (recommended) — full pipeline: reviews gate the work, /review clears it for /ship
   > B) Standalone — build from your description now; TDD + checklists still apply; review clearance stays with the pipeline
   If A: stop here; tell the user to run /plan, then re-run /implement.
   If B: **standalone mode** — skip Steps 1.1–1.3 (no plan, no ledger gate, no
   case file to consume) and continue from Step 1.4.

4. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search --limit 10`

---
```

### parax implement 产物 · Step 1 台账闸（下游判据）

`parax skills/implement/SKILL.md:708-760`

```markdown
2. **Review gate + findings** (read the ledger — judge from raw records).
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read`.
   The output is a JSON array of all review records, followed by `---HEAD---`
   with the current commit.
   - **Ledger integrity**: parax-review-log read skips malformed JSON lines (warned
     on stderr). If the output contains fewer records than expected or has gaps,
     inspect the raw file at `~/.parax/projects/<slug>/<branch>-reviews.jsonl`
     and fix or remove bad lines, then re-run.
   - **Review gate** (LLM-judged from raw records — no pre-computed fields):
     Find the most recent records per type within the last 7 days, SCOPED to
     the located plan (Step 0 already identified which plan you are working on):
     filter to records whose `plan` field matches the located plan's basename.
     (Legacy records without a `plan` field: treat as matching only when this
     branch has exactly one plan, with a warn; otherwise ignore — can't attribute.)
     THEN take the most recent by `ts` per type:
     - A `type: "plan-eng-review"` record with `status: "clean"` exists → proceed.
     - The most recent plan-eng-review record has `status: "issues_found"` AND carries a
       `risk_accepted` block (`{by, reason, mitigations}` — written only when the user
       knowingly accepted the risk without fixing) → proceed WITH a warning:
       "Note: this plan carries an accepted risk — <reason> (accepted by <by>).
       Honour its mitigations during implementation." This is the one sanctioned
       path past a non-clean eng-review; the ledger records who accepted it and why.
     - Otherwise (no clean and no risk-accepted plan-eng-review record) → BLOCK:
       "Plan has not passed plan-eng-review. Run /plan-eng-review first."
     - A `type: "plan-review"` record with `status: "clean"` exists — this is
       a positive signal but NOT sufficient alone; the plan-eng-review gate above
       is the hard requirement.
     implement writes real code — in pipeline mode it does NOT proceed on an
     unreviewed plan (standalone mode has no plan to review; its floor is TDD +
     checklists + standalone /review afterwards).
   - **Staleness detection**: compare the plan-eng-review record's `commit` field
     against current HEAD: `git rev-list --count <record-commit>..HEAD`.
     - > 0 commits → warn: "N commits since plan-eng-review — the review may no
       longer cover this plan. Run /plan-eng-review to re-review." Proceed —
       UNLESS the gate passed via `risk_accepted` (not clean): an acceptance was
       given against the plan as it stood then, so on a stale record do not
       silently proceed; re-confirm via AskUserQuestion that the acceptance
       still stands for the current plan state.
     - = 0 → the reviewed plan is at the current HEAD; proceed.
     - No `commit` field (legacy record) → warn "plan-eng-review predates commit
       tracking — proceeding; re-run /plan-eng-review to enable staleness detection."
   - **Read substance from plan body**, not from the thin REPORT table:
     - `## Failure Modes` → each failing path's rescue action + test coverage
     - `## Implementation Tasks` → what to build, in priority order
     - `## Narrowest Wedge` + `## Constraints` → build boundary
     These three plan-eng-review sections are reviewed engineering substance, independent
     of the plan-writing template (which is not gated). A clean OR risk-accepted
     plan-eng-review record with any of the three missing or empty means the plan was
     gutted after review → BLOCK: "plan-eng-review substance missing from plan body —
     run /plan-eng-review (or /autoplan) again." (The risk-accepted path skips no
     substance check — it only waives the clean-status requirement.)
```

### parax ship 分段 · 完成度审计里的定位（本次未改）

`parax skills/ship/sections/plan-completion.md:14-28`

```markdown
**Locate the plan.** If the user named a plan file in this conversation,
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
```

### gstack review · Step 1 检查分支

`gstack review/SKILL.md:848-856`

```markdown
## Step 1: Check branch

1. Run `git branch --show-current` to get the current branch.
2. If on the base branch, output: **"Nothing to review — you're on the base branch or have no changes against it."** and stop.
3. Run `git fetch origin <base> --quiet && DIFF_BASE=$(git merge-base origin/<base> HEAD) && git diff "$DIFF_BASE" --stat` to check if there's a diff. If no diff, output the same message and stop.

---
```

### gstack review · 计划文件发现

`gstack review/SKILL.md:891-1028`

```markdown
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
- Plan file found but unreadable (permissions, encoding) → skip with "Plan file found but unreadable — skipping."

### Actionable Item Extraction

Read the plan file. Extract every actionable item — anything that describes work to be done. Look for:

- **Checkbox items:** `- [ ] ...` or `- [x] ...`
- **Numbered steps** under implementation headings: "1. Create ...", "2. Add ...", "3. Modify ..."
- **Imperative statements:** "Add X to Y", "Create a Z service", "Modify the W controller"
- **File-level specifications:** "New file: path/to/file.ts", "Modify path/to/existing.rb"
- **Test requirements:** "Test that X", "Add test for Y", "Verify Z"
- **Data model changes:** "Add column X to table Y", "Create migration for Z"

**Ignore:**
- Context/Background sections (`## Context`, `## Background`, `## Problem`)
- Questions and open items (marked with ?, "TBD", "TODO: decide")
- Review report sections (`## GSTACK REVIEW REPORT`)
- Explicitly deferred items ("Future:", "Out of scope:", "NOT in scope:", "P2:", "P3:", "P4:")
- CEO Review Decisions sections (these record choices, not work items)

**Cap:** Extract at most 50 items. If the plan has more, note: "Showing top 50 of N plan items — full list in plan file."

**No items found:** If the plan contains no extractable actionable items, skip with: "Plan file contains no actionable items — skipping completion audit."

For each item, note:
- The item text (verbatim or concise summary)
- Its category: CODE | TEST | MIGRATION | CONFIG | DOCS

### Verification Mode

Before judging completion, classify HOW each item can be verified. The diff alone cannot prove every kind of work. Items outside the current repo or system are structurally invisible to `git diff`.

- **DIFF-VERIFIABLE** — A code change in this repo would manifest in `git diff <base>...HEAD`. Examples: "add UserService" (file appears), "validate input X" (validation logic appears), "create users table" (migration file appears).
- **CROSS-REPO** — Item names a file or change in a sibling repo (e.g., `domain-hq/docs/dashboard.md`, `~/Development/<other-repo>/...`). The current diff CANNOT prove this.
- **EXTERNAL-STATE** — Item names state in an external system: Supabase config/RLS, Cloudflare DNS, Vercel env vars, OAuth provider allowlists, third-party SaaS, DNS records. The current diff CANNOT prove this.
- **CONTENT-SHAPE** — Item requires a file to follow a specific convention. If the file is in this repo: diff-verifiable. If in another repo or system: see CROSS-REPO / EXTERNAL-STATE.

**Verification dispatch:**

- **DIFF-VERIFIABLE** → cross-reference against diff (next section).
- **CROSS-REPO** → if the sibling repo is reachable on disk (try `~/Development/<repo>/`, `~/code/<repo>/`, the parent of the current repo), run `[ -f <path> ]` to check file existence. File exists → DONE (cite path). File missing → NOT DONE (cite path). Path unreachable → UNVERIFIABLE (cite what needs manual check).
- **EXTERNAL-STATE** → UNVERIFIABLE. Cite the system and the specific check the user must perform.
- **CONTENT-SHAPE in another repo** → if the file exists, run any project-detected validator (see "Validator detection" below) before falling back to UNVERIFIABLE. With a validator: pass → DONE; fail → NOT DONE (cite validator output). No validator available: classify UNVERIFIABLE and cite both the file path and the convention to confirm.

**Path concreteness rule.** If a plan item names a *concrete filesystem path* (absolute, `~/...`, or `<sibling-repo>/<file>`), it MUST be classified DONE or NOT DONE based on `[ -f <path> ]`. UNVERIFIABLE is only valid when the path is genuinely abstract ("Cloudflare DNS", "Supabase allowlist") or the sibling root is unreachable on this machine. "I don't want to check" is not unreachable.

**Validator detection.** Before falling back to UNVERIFIABLE on a CONTENT-SHAPE item, scan the target repo's `package.json` for any script matching `validate-*`, `lint-wiki`, `check-docs`, or similar. If found, invoke it with the relevant path argument (e.g., `npm run validate-wiki -- <path>`). For multi-target validators (e.g., `validate-wiki --all`), run once and reconcile per-item from the output. A passing validator promotes the item from UNVERIFIABLE to DONE; a failing one demotes to NOT DONE.

**Honesty rule.** Do NOT classify an item as DONE just because related code shipped. Code that *handles* a deliverable is not the deliverable. Shipping a markdown-extraction library is not the same as shipping the markdown file. When in doubt between DONE and UNVERIFIABLE, prefer UNVERIFIABLE — better to surface a confirmation prompt than silently miss a deliverable.

### Cross-Reference Against Diff

Run `git diff origin/<base>...HEAD` and `git log origin/<base>..HEAD --oneline` to understand what was implemented.

For each extracted plan item, run the verification dispatch from the previous section, then classify:

- **DONE** — Clear evidence the item shipped. Cite the specific file(s) changed in the diff for DIFF-VERIFIABLE items, or the verified path that exists for CROSS-REPO items with a reachable sibling repo.
- **PARTIAL** — Some work toward this item exists but is incomplete (e.g., model created but controller missing, function exists but edge cases not handled).
- **NOT DONE** — Verification ran and produced negative evidence (file missing, code absent in diff, sibling-repo file confirmed absent).
- **CHANGED** — The item was implemented using a different approach than the plan described, but the same goal is achieved. Note the difference.
- **UNVERIFIABLE** — The diff and any reachable sibling-repo checks cannot prove or disprove this. Always applies to EXTERNAL-STATE items and to CROSS-REPO items where the sibling repo isn't reachable. Cite the specific manual verification the user must perform (e.g., "check Cloudflare DNS shows DNS-only mode for dashboard.example.com", "confirm /docs/dashboard.md exists in domain-hq repo").

**Be conservative with DONE** — require clear evidence. A file being touched is not enough; the specific functionality described must be present.
**Be generous with CHANGED** — if the goal is met by different means, that counts as addressed.
**Be honest with UNVERIFIABLE** — better to surface 5 items the user must manually confirm than silently classify them DONE.

### Output Format

```
PLAN COMPLETION AUDIT
═══════════════════════════════
Plan: {plan file path}

## Implementation Items
  [DONE]         Create UserService — src/services/user_service.rb (+142 lines)
  [PARTIAL]      Add validation — model validates but missing controller checks
  [NOT DONE]     Add caching layer — no cache-related changes in diff
  [CHANGED]      "Redis queue" → implemented with Sidekiq instead

## Test Items
  [DONE]         Unit tests for UserService — test/services/user_service_test.rb
  [NOT DONE]    E2E test for signup flow

## Migration Items
  [DONE]         Create users table — db/migrate/20240315_create_users.rb

## Cross-Repo / External Items
  [DONE]         sibling-repo has /docs/dashboard.md — verified at ~/Development/sibling-repo/docs/dashboard.md
  [UNVERIFIABLE] Cloudflare DNS-only on api.example.com — external system, manual check required
  [UNVERIFIABLE] Supabase auth allowlist contains user email — external system, confirm in Supabase dashboard

─────────────────────────────────
COMPLETION: 5/9 DONE, 1 PARTIAL, 1 NOT DONE, 1 CHANGED, 2 UNVERIFIABLE
─────────────────────────────────
```

### Fallback Intent Sources (when no plan file found)

When no plan file is detected, use these secondary intent sources:

1. **Commit messages:** Run `git log origin/<base>..HEAD --oneline`. Use judgment to extract real intent:
   - Commits with actionable verbs ("add", "implement", "fix", "create", "remove", "update") are intent signals
   - Skip noise: "WIP", "tmp", "squash", "merge", "chore", "typo", "fixup"
   - Extract the intent behind the commit, not the literal message
2. **TODOS.md:** If it exists, check for items related to this branch or recent dates
3. **PR description:** Run `gh pr view --json body -q .body 2>/dev/null` for intent context

**With fallback sources:** Apply the same Cross-Reference classification (DONE/PARTIAL/NOT DONE/CHANGED) using best-effort matching. Note that fallback-sourced items are lower confidence than plan-file items.
```


---

# 第三部分：本次改动与验证

## 改了什么

**review / implement 的 Step 0 拆成两步**：
- Step 0.1 检查分支：拿分支名 → DETACHED_HEAD 停 → 在基线分支上停。永远跑。
- Step 0.2 定位计划：会话指定优先，否则扫盘。

**implement 补上基线分支那道闸**（此前只有 DETACHED_HEAD 一道）。理由：实现会落提交，
在基线上落的提交绕过整条 review→ship 路径，而 review 对同样情形是拒绝的，两边判据要一致。
上游没有 implement 这个技能，此闸为本项目自加。

**新增"用户点名的计划读不出来 → STOP"**：不回退扫盘——他指着一个文件，
却去审另一个，比停下更糟。

**ship 的完成度审计本次未改。**

## 验证

- 守卫先写先红：6 条红
- 修后 6 条绿；配合上一轮的定位计划守卫共 16 条绿
- 变异：两处各删掉整个分支检查步，**各红 2 条**
- 全量 713 pass / 0 fail；typecheck 通过

## 过程中修正的两处方法错误（供判断守卫可信度）

1. **第一版变异只删了 DETACHED_HEAD 一道闸**，把基线那道留在原位——它仍在定位计划
   之前，所以只红 1 条，看起来像守卫弱。删整步后是 2 条。
2. **变异脚本计数取"最后一个以 fail 结尾的行"**，而 bun 先逐条打失败用例、最后才打
   汇总，抓到的是用例行，数出来偏小，极端情况会把"没咬中"误报成"咬中"。已改为
   只认汇总行。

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
