# Related Plan Discovery — Implementation Design

> What: /plan 里,你说完需求后,去搜历史 plan.md 有没有相似的。搜到就问你"接着做还是新开"。搜不到闷声继续。
> Why: 防重复造轮子。gstack 有(Phase 2.5),但它搜到多份时含糊——我们补上。
> Evidence: GitHub/Linear/Stack Overflow 全用"列出来让你挑,不硬拦"。ADR+RFC 定义"延续"语义。

---

## 1. 插在哪里

`skills/plan/SKILL.md.tmpl`,Step 0 末尾(已有一个"check for in-flight requirement"
只看当前分支最新那份)之后,Step 1 之前。新增一个独立小节。

当前 Step 0 已经有:[72-95 行] 查当前分支最新计划 → 做完=继续新建 / 没做完=问"接着做还是新开"。
**那是"该不该继续"(一分支一需求纪律)。**

新加的是**"有没有相似的"(跨所有分支、按内容搜)**。两步不矛盾:先查该不该继续,再查有没有相似。

---

## 2. 改什么(零破坏、全增量)

### 2.1 新增:Step 0.5 — Related Plan Discovery(纯文字,改 SKILL.md.tmpl)

插入位置:Step 0 第 95 行("Only check ONCE. Do not force.")之后、Step 1 之前。

内容:

```
### Related Plan Discovery

After the user states what they want to build (the ask is in conversation),
search existing plans for content overlap BEFORE investing in deep investigation.

**Extract keywords** — 3-5 significant, concrete keywords from the user's ask.
Good: "authentication", "JWT", "login", "OAuth", "session".
Bad: "improve", "feature", "system".
If fewer than 3 keywords can be extracted, search with what you have (minimum 1).
Build the `-e` list only from non-empty keywords — never pass `-e ""`
(empty pattern matches everything).

**Search (script, not by eye). Use FIXED-STRING, case-insensitive matching:**
keywords can contain regex metacharacters (C++, OAuth 2.0, foo.bar) — using
`-F` avoids false matches or syntax errors; `-i` catches case variants.
```bash
# <slug> is the sanitized project slug from the preamble (bun bin/slug.ts output).
# It is already clean (only [a-zA-Z0-9._-]); projectDir() in lib/paths.ts is a no-op
# on a preamble-supplied slug. Do NOT re-sanitize — use it directly.
plan_dir=~/.strictest-father/projects/<slug>
if [ ! -d "$plan_dir" ]; then
  echo ""  # first plan ever — nothing to search
  exit 0
fi
# rg preferred; degrade to grep. -F = fixed-string (no regex), -i = case-insensitive
if command -v rg >/dev/null 2>&1; then
  rg -l -F -i -e "$kw1" -e "$kw2" -e "$kw3" "$plan_dir" --glob "*/plan.md" 2>/dev/null
else
  grep -Rl -F -i -e "$kw1" -e "$kw2" -e "$kw3" "$plan_dir" --include="plan.md" 2>/dev/null
fi
```

- **rg exit 1 / grep exit 1** → "no matches found"(normal, not an error).
  Proceed to Step 1 silently.
- **rg/grep exit ≥2, or command not found** → warn "Could not search prior
  plans — proceeding without dedup check." Do NOT block. Proceed to Step 1.
- **≥1 file paths returned (exit 0)** → **filter first**: keep only paths whose
  parent-directory name passes the plan-id format
  (`USER-BRANCH-YYYYMMDD-HHMMSS`). This gate ensures a stray `plan.md`
  elsewhere in the project is never mistaken for a plan. Discard non-matching
  paths silently.
- Then read each remaining plan.md's `## Problem Statement` and
  `## Narrowest Wedge` (first 20 lines of each). **Skip `> Continues:` metadata
  lines** — these lineage breadcrumbs would otherwise produce false-positive
  keyword hits on future runs. **LLM judges relevance**: is this genuinely
  about the same problem space? Skip unreadable plan.md files.

**Determine status and stage for each genuinely related plan.**

Stage from **journal as machine truth**, not from grepping `## REVIEW REPORT`
in the file (the report is human-facing; journal is authoritative). Use
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts status <plan-dir>` → read
`reviewState` directly (the script already selects latest-per-type internally).
Supplement with filesystem + git for signals the journal doesn't carry
(scenarios.md presence, tagged commits). **Check strongest signal first**
(top row wins):

| # | Conditions (cumulative AND) | Stage | Next command |
|---|---|---|---|
| 1 | `reviewState: "clean"` **and** latest `type:"review"` is `clean` **and** no `[plan-id]` commits after that review's timestamp | **completed** | (N/A — user picks "Build on" to create a linked new plan) |
| 2 | `[plan-id]` commits exist (via `git log --all --grep "[<plan-id>]" --fixed-strings`), not completed | **building** | `/implement`(resume) |
| 3 | `scenarios.md` present in plan dir, no `[plan-id]` commits | **ready to build** | `/implement` |
| 4 | `reviewState: "clean"`(reviews passed), no `scenarios.md` | **reviewed** | `/scenarios`(if no unresolved findings); `/autoplan`(if issues found) |
| 5 | `reviewState: "issues"`(reviews ran, findings open) | **needs re-review** | `/autoplan` |
| 6 | `reviewState: "none"`(no reviews yet) | **planned** | `/autoplan` |

**Row 4 verdict check.** `reviewState: "clean"` → `/scenarios` then `/implement`.
If the journal shows any `unresolved > 0` among the latest review records,
route to `/autoplan` instead. Never send a plan with unresolved findings to
scenarios/implement.

**Row 1 completion guard.** "Completed" means the final review is clean AND
no new `[plan-id]` commits were made after that review. If commits post-date
the clean review, the plan is **building** (row 2), not completed — stale
clean reviews must not misclassify actively-changing plans.

**`git log` for commit detection.** Use `--all` (search the whole repo), not a
branch name — the branch segment in the plan-id is sanitized
(`feature/Auth` → `feature-auth`) and may not match any real git ref.

**Surface to the user.** For each genuinely related plan, state:
plan-id, the branch key from the plan-id (sanitized — may differ from the real git
branch name; call it "plan branch key", not "branch"), Problem Statement
summary(1 line), stage, and next command.

**Ask (one AskUserQuestion).** The verb is different for Unfinished vs Done
plans — do NOT use the same word for both. Unfinished = **Resume**(go back to
that branch and pick it up). Done = **Build on**(create a new linked plan on
the CURRENT branch).

Also: if the Step 0 in-flight check already surfaced a plan-id, **exclude it**
from this list — the user already decided whether to continue it. Don't ask
twice about the same plan.

- **0 genuinely related** → "No related plans found." Proceed silently to Step 1.
- **1 match, Unfinished**: "Related plan found: <id> on branch <branch>
  (<stage>). Resume it, or start fresh?"
  - **Resume** → EXIT /plan. Tell user:
    1. "The branch name in the plan-id is sanitized (<code>feature-auth</code>);
       your real git branch may differ (e.g. <code>feature/Auth</code>). Check
       with <code>git branch</code> before switching."
    2. "Commit or stash any uncommitted changes before switching branches."
    3. "Then run <next-command>." State the exact command from the table above.
  - **Start fresh** → Step 1.
- **1 match, Done**: "Related plan found: <id> (completed, on branch <branch>).
  Build on it (new plan on current branch, linked), or start fresh?"
  - **Build on** → Step 1. The new plan.md will carry
    `> Continues: <old-plan-id>` as its first line; the plan journal record
    (Step 6.3) will include `"continues":"<old-plan-id>"`. Old plan is unchanged.
  - **Start fresh** → Step 1.
- **2+ matches** → numbered list, each choice labelled by its action:
  "Resume <id> (<stage>, on branch <branch>)" for Unfinished,
  "Build on <id> (completed, on branch <branch>)" for Done,
  plus a final "None — start fresh". Exactly one choice per match.
  - User picks a match → same handling as 1-match above.

**Guard.** This step is advisory ONLY. The user can always say "start fresh"
and proceed. It MUST NOT block /plan. The search is best-effort:
rg/grep failure, unreadable plan.md files, or ambiguous keywords → warn
if necessary, proceed anyway. False negatives (failing to find a genuinely
related plan) are acceptable — false positives (nagging about unrelated plans)
are worse, so the LLM should err toward "not related" in borderline cases.
```

### 2.2 新增:Step 6.2 + 6.3 — 写 plan.md 和 journal 时,如果有 `continues`

`skills/plan/SKILL.md.tmpl`,Step 6.2("Write plan.md → validate")内,加一句:

```
If this plan continues a prior one (user chose "Build on" in Step 0.5),
prepend this line before `## Problem Statement`:

> Continues: <OLD-PLAN-ID>
```

这条是 `>` 开头的 markdown blockquote,不是 `## ` 段标题——
**`plan.ts validate` 不碰它**(校验器只判 `## ` 行,`bin/plan.ts:134-138`)。
不改校验器、不改必选段名册。

同时更新 **Step 6.2 的第一句合约**:原文说"plan.md starts with
`## Problem Statement`",改成"plan.md starts with an optional
`> Continues:` lineage line, then `## Problem Statement`"。
一行文案改,不影响机械门禁。

**Step 6.3 也加一个可选字段。** 当前的 plan journal 记录是:
`{"type":"plan","status":"clean","plan_type":"<type>","commit":"<sha>"}`。
如果这次是 "Build on","continues":"<old-plan-id>" 作为可选字段加进去
(没有就 omit,不破坏现有格式)。将来机器判 lineage 不用靠 LLM 读 blockquote。

### 2.3 不改的东西(明确列出)

| 不改 | 原因 |
|------|------|
| `bin/plan.ts`(current/list/validate/init) | 搜相似跟找当前计划是两套机制,互不干扰 |
| `bin/journal.ts` | status 已有 reviewState,够用 |
| `lib/paths.ts` | 不新增路径/格式 |
| `skills/implement/SKILL.md.tmpl` | implement 找计划逻辑不动 |
| 其它管线 skill | 它们不读 `continues`,read-only |
| plan.md 必选段名册 | `continues` 不是 `##` 段,校验器天然无视 |

---

## 3. 完整场景覆盖

### 3.1 正常场景

| # | 盘上的状态 | /plan 怎么做 | 用户选了啥 | 结果 |
|---|---|---|---|---|
| S1 | 没有任何 plan 夹 | 跳过(rg 前先判目录在不在) | — | 静默进 Step 1 |
| S2 | 有 3 个 plan,0 个相关 | LLM 判完,报"没找到" | — | 静默进 Step 1 |
| S3 | 1 个相关,Unfinished | 报 id+branch+stage | Resume | **退出 /plan**,报分支差异提醒+commit/stash提醒+精确命令 |
| S4 | 1 个相关,Unfinished | 同上 | Start fresh | 正常 Step 1 |
| S5 | 1 个相关,Done | 报 id+branch | Build on | 正常 Step 1,**在当前分支建新 plan**,新 plan.md 带 `> Continues:`+journal 带 `continues` |
| S6 | 1 个相关,Done | 同上 | Start fresh | 正常 Step 1,不标 `continues` |
| S7 | 3 个相关(1 done + 2 unfinished) | 编号列,区分 Resume/Build on | 选了一个 Unfinished | 同 S3 |
| S8 | 3 个相关 | 同上 | 选了一个 Done | 同 S5 |
| S8b | 状态未知(status unknown) | 标 🟡,只给 Start fresh | Start fresh | 正常 Step 1 |
| S9 | 同上 | 同上 | "都不" | 正常 Step 1 |

### 3.2 异常/边界场景

| # | 触发条件 | 怎么做 | 是否会丢数据/误操作 |
|---|---|---|---|
| E1 | **rg 和 grep 都不可用** | warn "搜不了历史计划,直接继续"。进 Step 1 | 否(只跳过搜这一步) |
| E2 | **某份 plan.md 读不了**(权限/损坏) | 跳过那份,在结果里不提它 | 否(宁可漏,不瞎报) |
| E3 | **用户需求太模糊,抽不出关键词** | 追问一次,再不清晰就跳过搜索 | 否 |
| E4 | **相关计划在别的分支上 + 用户选"继续"** | 提醒"先切分支再跑对应命令" | 否(不自动切分支) |
| E5 | **rg 结果 > 10 份**(历史很多) | LLM 只判标题+首段,输出 ≤ 5 个真正相关的 | 否(不一次喂太多) |
| E6 | **journal.ts 挂了**(读不出状态) | 标 🟡"(status unknown)"。**只给"Start fresh"选项**,不给 Resume/Build-on(状态未知时不能替用户决定继续方式) | 否 |
| E7 | **旧计划的分支已被删除**(`git log <branch>` 失败) | 标 🟡"(branch deleted, status unknown)"。同 E6,只给 Start fresh | 否 |
| E8 | **Resume 前工作树有未提交改动** | Resume 提示里包含"Commit or stash before switching" | 否(只是提醒,不自动 stash) |

### 3.3 破坏性操作检查

**本步骤没有任何破坏性操作:**

- **不删文件** — 只 rg/grep + Read + AskUserQuestion
- **不改旧 plan.md** — 旧计划原地不动,不做任何标记(即使是 done 的,`continues` 只在新计划里)
- **不移动计划夹** — 文件系统不做任何 mutate
- **唯一副作用** — 用户选"继续未做完的"→ **退出 /plan**(不建新计划夹,不写文件)。这就是正常退出,不算破坏。
- 用户选"接着 done 的"→ **正常创一个新计划夹**(跟平时的 /plan 一样),只是新 plan.md 多了一条 `> Continues`。旧计划不改、不删。

**结论:零破坏性操作。** 最接近的一个("继续未做完的 = 退出 /plan")也是无副作用的——连 plan 夹都不建。

---

## 4. 影响分析(会不会伤到别处)

### 4.1 直接依赖

| 被依赖的 | 改动 | 会不会破 |
|----------|------|---------|
| `plan.ts validate` | 检查 `## ` 段 | **不破。** `> Continues:` 是 blockquote,不是 `## ` 行,check 跳过 |
| `plan.ts init` | 建目录+发号 | **不破。** 不改签名、不改逻辑 |
| `plan.ts current/list` | 按分支取最新 | **不破。** 不改 |
| `journal.ts status` | 读 reviewState | **不破。** 不改 |
| `journal.ts log` | 写 plan 记录 | **不破。** 不改(Step 6.3 照常写) |

### 4.2 间接影响

| 受影响方 | 怎么影响的 | 安全吗 |
|----------|-----------|--------|
| **/implement** | Step 0 找计划 = 按分支+最新+没做完 | **安全。** `continues` 只是 metadata,不影响找计划逻辑 |
| **/autoplan / /plan-review / /eng-review** | 读 plan.md | **安全。** `> Continues:` 是 blockquote,读的时候当上下文看,不干扰评审 |
| **/scenarios** | 读 plan.md | **安全。** 同上 |
| **/review** | 读 plan.md | **安全。** 同上 |
| **learnings** | 搜学习 | **安全。** 不交叉 |

### 4.3 要不要改验证器?

**不要。** `validatePlanDoc`(bin/plan.ts:131)只判:每个 `## ` 段名合法 / 必选 12 段在场
/ REVIEW REPORT 在末尾。它匹配 `^##\s+` 行(代码确认:line 134),`> Continues:` 是
blockquote 不会被命中,天然通过校验。

---

## 5. 验证清单

### 5.1 手工验证场景(在真项目跑)

| 测什么 | 怎么测 | 通过标准 |
|--------|--------|---------|
| 首次 /plan(无历史) | 空项目第一次 plan | 跳过搜索,正常进问卷 |
| 有历史,不相关 | 之前做过"缓存",现在要"登录" | LLM 判不相关,跳过 |
| 1 个相关,未做完 | 有未做完的"登录"计划,现在又想做登录 | 报计划+阶段,选"继续"→退出 /plan 并指示下一步 |
| 1 个相关,已完成 | 有做完了的"登录",现在想做"登录增强" | 报计划,选"接着做"→新 plan.md 带 `> Continues:` |
| 3 个相关 | 3 份跟登录沾边的 | 编号列,选一个 |
| 选"都不" | 无论多少 | 正常走新计划 |
| rg/grep 不可用 | 在没 rg/grep 的环境 | warn,继续,不崩 |

### 5.2 自动化验证(不改测试,但跑一下确认不崩)

| 命令 | 期望结果 |
|------|---------|
| `bun test` | 跟基线一致,零新增失败 |
| `bun scripts/build-skills.ts` | 生成 14 个 SKILL.md,零报错 |
| `bun scripts/repo-check.ts` | 跟基线一致(那条"SKILL.md stale"不算,提交后会消) |
| `bun bin/plan.ts validate <带 continues 的 plan.md>` | `{"ok":true,"errors":[]}` |

### 5.3 场景完整性自检

| 检查项 | 覆盖? |
|--------|------|
| 正常:无历史 | S1 |
| 正常:有历史但不相关 | S2 |
| 正常:1 个相关,未做完,继续 | S3 |
| 正常:1 个相关,未做完,新开 | S4 |
| 正常:1 个相关,已完成,接着做 | S5 |
| 正常:1 个相关,已完成,新开 | S6 |
| 正常:多个相关,编号选 | S7-S9 |
| 异常:rg/grep 不可用 | E1 |
| 异常:plan.md 读不了 | E2 |
| 异常:需求模糊 | E3 |
| 边界:相关在别的分支 | E4 |
| 边界:结果太多(>10) | E5 |
| 边界:journal 挂了 | E6 |
| 破坏性:无删/改/移 | §3.3 |
| 影响:校验器不破 | §4.3 |
| 影响:管线其它 skill 不破 | §4.2 |

---

## 6. 刻意不做的(防止过度设计)

| 不做 | 原因 |
|------|------|
| 向量/embedding 搜相似 | 几十份 plan.md,关键词+grep 够。Anthropic RAG 指南:200K token 以下直接全塞。我们规模差俩数量级 |
| 自动在旧计划上打标(superseded/continued_by) | 不改旧文件——旧计划是已落盘的记录,我们遵守"link backwards"惯例(RFC、UK Gov design history) |
| 记一条 journal 记录"发现过相关计划 X" | 每次 /plan 都重搜,不需要记。记了还得多维护一个不会读的记录 |
| 修改 `plan.ts validate` 识别 continues | `> Continues:` 不是 `##` 段,校验器不关它。硬加识别反而引入耦合 |
| "继续未做完的"时自动切分支 | 自动切分支太危险(你可能有未提交的改动),提醒你手动切更安全 |
| 做成 blocking(必须处理) | 业界全 advisory(GitHub/Linear/Jira),SF 也是 soft gates |
