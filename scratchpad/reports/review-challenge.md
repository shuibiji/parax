# Adversarial Challenge Report: review skill

**scope:** `skills/review/SKILL.md.tmpl`, 6 gen-review-* generators, `bin/parax-codex.ts`, `bin/parax-learning.ts`, `lib/jsonl-store.ts`

**verdict:** blocker 2 / major 3 / minor 2

---

## Focus 1: gen-review-* return strings -- Chinese lines, per file per line

All return strings are the template content between `return \`` and the closing backtick. Chinese detection: `[一-鿿㐀-䶿]`.

### 1. gen-review-adversarial-step.ts -- 41/75 lines Chinese

`scripts/generators/gen-review-adversarial-step.ts:7-81` (return string)

Chinese lines (return-string-relative line numbers):

| RL | Content (first 80 chars) |
|----|---------|
| 1 | `## 对抗审查(必跑)` |
| 3 | `每条 diff 过 Claude 对抗巡查,Codex 可用时加双声。跑在裁决闸之前——发现汇入裁决,非` |
| 5 | `### 检测 diff 规模` |
| 8 | `(本计划 tagged commits,不是整分支——多计划共分支时只算本计划改动)` |
| 9 | `→ 统计文件数和行数。` |
| 10 | `- 无 tagged commits → diff 为空,按大 diff 处理:跑全部三 pass。` |
| 11 | `  警告: "plan diff 无法解析——预防性跑全量对抗;确认 plan-id 及是否有 tagged co` |
| 12 | `  此情况不跳过任何 pass。` |
| 13 | `- \`baseResolved: true\` 且 \`diffLines < 200\`: 跳过 Pass 3(Codex 结构化审查)。P` |
| 14 | `- \`baseResolved: true\` 且 \`diffLines >= 200\`: 跑全部三 pass。` |
| 16 | `### Pass 1 — Claude 对抗子代理(必跑)` |
| 18 | `Agent tool 派发。子代理 fresh context——无清单审查的结构化偏见,能抓主审盲区。` |
| 33 | `审查维度:边界条件、竞态、安全漏洞、资源泄漏、故障模式、静默数据损坏、产出错误结果` |
| 34 | `的逻辑错误、吞掉失败的异常处理、信任边界违规。补刀到底。不恭维。` |
| 36 | `每发现分两类:FIXABLE(知道怎么修 → 走 Fix-First 管线)或 INVESTIGATE(需人判 → 作` |
| 38 | `以一行收尾: \`Recommendation: <action> because <指向最可利用发现的原因>\`。` |
| 39 | `原因必须指向具体发现,泛泛的"因为更安全"不成立。"` |
| 41 | `发现置于 \`ADVERSARIAL REVIEW (Claude subagent):\` 标题下。` |
| 42 | `子代理失败/超时 → "Claude 对抗子代理不可用,继续。"` |
| 44-47,49,52-53 | Pass 2 Chinese instructions (6 lines) |
| 55,57-58,60-62,64-66 | Pass 3 Chinese instructions (8 lines) |
| 68,70-73,75 | Cross-model synthesis Chinese (6 lines) |

41 of 75 lines = 55%. Chinese dominates: all headings, operational rules, and gate logic. Only the sub-agent prompt block (lines 22-39, English) and shell commands are non-Chinese.

### 2. gen-review-completion-audit.ts -- 0/62 lines Chinese

`scripts/generators/gen-review-completion-audit.ts:7-68`

**Zero Chinese lines.** The entire return string (headings, rules, output templates, gate logic) is English. Only the `@fileoverview` JSDoc comment on line 2-5 is Chinese (not part of the return string).

### 3. gen-review-cross-dedup.ts -- 25/38 lines Chinese

`scripts/generators/gen-review-cross-dedup.ts:7-44`

Chinese lines: RL 1, 3-4, 6, 9-12, 14, 16-18, 20, 22-24, 27-29, 31, 33-36, 38 = 25 of 38 (66%).

All section headings and rules are Chinese. Only the fingerprint format spec (`path:line:category`) and shell commands are English code literals within Chinese prose.

### 4. gen-review-dashboard.ts -- 14/34 lines Chinese

`scripts/generators/gen-review-dashboard.ts:7-40`

Chinese lines: RL 1, 3, 7, 23-30, 32-34 = 14 of 34 (41%).

The ASCII-art table template (lines 9-21) and `codeReviewClean` field references are in Chinese prose context but the table itself uses English column headers. Chinese covers: section heading, operational instructions, verdict logic (DONE/IN PROGRESS/OPEN ISSUES criteria), and staleness detection instructions.

### 5. gen-review-parallel-checklists.ts -- 36/69 lines Chinese

`scripts/generators/gen-review-parallel-checklists.ts:7-75`

Chinese lines: RL 1, 3, 17, 19-21, 23-29, 31, 38-39, 41, 43, 45, 47-51, 53, 55, 57-61, 63, 65-67, 69 = 36 of 69 (52%).

Chinese covers: headings (选择, 跑 LOAD 清单, 合并发现, 对抗补漏, 记录命中率), operational rules, merge logic. The sub-agent prompt (lines 32-41, English JSON contract) and the checklist LOAD/SKIP field format are English embedded in Chinese prose.

### 6. gen-review-scope-drift.ts -- 0/31 lines Chinese

`scripts/generators/gen-review-scope-drift.ts:6-37`

**Zero Chinese lines.** Identical pattern to completion-audit: full English return string, Chinese only in `@fileoverview` comment (lines 1-5, not in return).

### Pattern

Two generators (completion-audit, scope-drift) are fully English in their return strings. Four generators use Chinese for headings / operational rules / gate logic, with English for: shell commands, sub-agent prompts, code literals, and ASCII-art table templates. No formal localization strategy is evident -- the English-only generators are the two that most directly mirror a plan.md content audit (reading plan sections, classifying items, checking files exist).

---

## Focus 2: gen-review-parallel-checklists -- checklist selection

### The contradiction

`scripts/generators/gen-review-parallel-checklists.ts:7` return RL 1:
```
### 跑本次适用的审查清单——脚本选,不猜
```
Claims a **script** does the selection.

`scripts/generators/gen-review-parallel-checklists.ts:7` return RL 5:
```
#### Selection (rules, no script)
```
Admits there is **no script** -- selection is LLM-driven rules.

These two adjacent heading lines (CL 7 line 7 return-string RL 1 vs RL 5) flatly contradict each other. The Chinese heading asserts automation ("脚本选"), the English heading corrects it ("no script").

### Script existence check

**Confirmed: no selection script exists.** Searched entire codebase for:
- `*checklist*select*`, `*select*checklist*`, `*checklist-hit*` filenames: 0 matches
- `checklist.*select|select.*checklist|hit.rate|hit_rate` in source files under `scripts/`, `bin/`, `lib/`: 0 matches

The checklist files themselves live at `skills/coding-standards/references/` (8 files: `engineering.md`, `checklist.md`, `testing.md`, `security.md`, `performance.md`, `correctness.md`, `maintainability.md`, `data-migration.md`). No code reads or selects among them; only the LLM does.

### How the LLM actually executes selection

Selection rules (CL 7 return RL 7-15):

1. **Always**: testing, maintainability -- 2 checklists loaded unconditionally
2. **Code change**: correctness, engineering -- 2 more if any code changed (nearly always true in review)
3. **Scope hit**: security (auth/backend), performance (backend/frontend), data-migration (db) -- loaded based on LLM-determined scope
4. **Gate skip**: skip a checklist if it has 0 findings in 10+ dispatches (exception: security, data-migration never gated)
5. **Undetermined scope -> LOAD all**: catch-all safety net
6. User overrides: `--<name>`, `--no-<name>`, `--all-checklists`

**Gate 4 is dead on first run.** Hit rates come from `{branch}-reviews.jsonl`. First review has no jsonl data. "0 findings in 0 dispatches" fails the "10+ dispatches" threshold, so no checklist is gated.

**Rule 5 dominates when scope is ambiguous.** "Scope" is not formally defined -- rule 3 defines it heuristically (`auth/backend` -> security, `backend/frontend` -> performance, `db` -> data-migration). The LLM must decide whether each scope applies. If any scope is ambiguous (the LLM can't confidently rule it in/out), rule 5 fires and loads ALL remaining checklists.

**Net effect on first run with ambiguous scope: ALL 7-8 checklists loaded** (testing, maintainability, correctness, engineering, security, performance, data-migration, plus `checklist.md` itself if the LLM treats it as a checklist). This is the maximum load every time, defeating the "selection" purpose. The safety bias ("rather miss a checklist than miss a bug") means the selection mechanism is effectively a no-op for most reviews.

### Severity classification

The "脚本选" heading is **false advertising** -- no script exists, no code path does this. But the LLM follows the prose rules (which work, albeit at max cost). This is a **documentation lie** (major) not a runtime defect, because the LLM does execute rules 1-6 and does produce a LOAD/SKIP table. The rules collapse to LOAD-all in common cases, making selection a no-op, but the review still completes correctly -- just expensively.

---

## Focus 3: Pass 3 Codex structured review -- output format vs expectation

### The pipe command

`scripts/generators/gen-review-adversarial-step.ts:58` (return RL 22):
```
`<完整 diff 上下文> | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review`
```

### What parax-codex.ts actually outputs

`bin/parax-codex.ts:327-328` -- on successful codex execution:
```json
{"status":"ok","mode":"review","agent_text":"...","recommendation_valid":true,"has_p1":false,"auth_failed":false,"exit_code":0,"reason":"ok"}
```

Key fields the LLM sees:
- `has_p1` (boolean) -- whether `[P1]` pattern was found in codex output text
- `agent_text` (string) -- the raw codex assistant messages
- `mode` (string) -- `"review"` (from argv[3], set but **never compared** in dispatch; `bin/parax-codex.ts:207`: `mode` is only assigned, never tested with `mode === "review"`)

### What the prose tells the LLM to check

`scripts/generators/gen-review-adversarial-step.ts:60` (return RL 24):
```
检查 `[P1]` 标记:有 → `GATE: FAIL`,无 → `GATE: PASS`。
```

### Field name drift

The prose says to check for the literal string `[P1]` in the output. But `parax-codex.ts` already did that and stored the result in `has_p1`. The LLM is told to look for `[P1]` (which looks like a grep for the pattern) but the correct behavior is to read the `has_p1` JSON field.

| Aspect | Prose says | Reality |
|--------|-----------|---------|
| Check target | `[P1]` 标记 (literal string) | `has_p1` (JSON boolean field) |
| `mode` | `run review` (implies review-specific behavior) | Not branched on -- dead label |
| How LLM finds result | Search for `[P1]` | Parse JSON, read `has_p1` |

**Risk assessment:** The LLM must (a) parse the JSON output from the pipe, (b) understand that `has_p1` is the machine-parsed answer to "are there `[P1]` marks?", and (c) use `has_p1` for the gate. The prose doesn't mention `has_p1` at all. An LLM that greps for the literal string `[P1]` in the JSON output would not find it (because the JSON contains `has_p1`, not `[P1]`), and might incorrectly conclude there are no `[P1]` marks. However, `agent_text` is in the JSON and might contain `[P1]` if codex output it, so the LLM searching `agent_text` for `[P1]` would also work -- it's just redundant (the machine already parsed it).

**Verdict: field name drift confirmed.** `has_p1` vs `[P1] 标记` -- the JSON field name and the prose instruction use different terminology. Functionally the LLM can bridge this by searching `agent_text`, but the intent (use the machine-parsed `has_p1`) is obscured.

---

## Focus 4: gen-review-completion-audit -- codeReviewClean phantom field

### Where codeReviewClean is read

`scripts/generators/gen-review-dashboard.ts:24-30` (return RL 24-36):

The dashboard verdict logic reads `codeReviewClean` from each review record in `{branch}-reviews.jsonl`:

- **DONE**: `codeReviewClean` 为 true, 7日内
- **IN PROGRESS**: `codeReviewClean` false 且最新 review 不是 issues_found
- **OPEN ISSUES**: 最新 review 记录为 issues_found, 或 clean 但 `codeReviewClean` false

### Where codeReviewClean is written

**Nowhere.** Confirmed by full-codebase grep:

```
codeReviewClean appears ONLY in:
  - scripts/generators/gen-review-dashboard.ts (5 references, all READ-side)
  - skills/review/SKILL.md (4 references, all generated from dashboard template)
  0 writes in any .ts, .md, or .json file outside node_modules
```

The review ledger write format (`skills/review/SKILL.md.tmpl:262`) includes: `type`, `status`, `issues_found`, `critical`, `informational`, `quality_score`, `checklists`, `commit`, `findings`. **No `codeReviewClean`.**

Plan-review and arch-review skill templates have NO jsonl write commands at all (confirmed by grep: 0 matches for `echo.*reviews.jsonl` in skills/*.tmpl and skills/*.md outside SKILL.md).

### Effect on verdict

Since `codeReviewClean` is never written, for any record in the jsonl:

```
obj.codeReviewClean → undefined → falsy
```

Tracing each verdict path:
- **DONE path**: requires `codeReviewClean === true` → **NEVER REACHED** (undefined is not true)
- **IN PROGRESS path**: requires `codeReviewClean === false` AND `latest review status !== issues_found`. If review status is `clean`: `codeReviewClean` false AND not issues_found → **IN PROGRESS** is reachable. But the prose also says "尚无 clean 的 review 记录" -- if there IS a clean record with falsy codeReviewClean, the LLM might still classify as IN PROGRESS because it sees review is clean.
- **OPEN ISSUES path**: "clean 但自相矛盾 (codeReviewClean false)" -- a clean review with falsy codeReviewClean fits this path.

**Actual behavior depends on LLM interpretation of absent field:**
- LLM treats `undefined` as `false` → clean review hits both IN PROGRESS and OPEN ISSUES criteria; the LLM must choose. The prose "自相矛盾" clause biases toward OPEN ISSUES.
- LLM treats `undefined` as "field missing" → may fall back to checking `status` directly. A clean review with `status: "clean"` could be interpreted as DONE (bypassing the codeReviewClean gate).

**The verdict space has collapsed from 3 states to an ambiguous 1-2 state machine** where DONE is structurally unreachable via the prose's explicit criteria. The LLM can only reach DONE by ignoring or overriding the `codeReviewClean` check.

### Severity

**BLOCKER.** The single field the verdict system is designed to gate on does not exist in the data it reads. Without `codeReviewClean` ever being written, the verdict logic as written cannot produce DONE. The review pipeline's closure mechanism is structurally broken.

---

## Focus 5: REVIEW_DASHBOARD -- dashboard table fields vs ledger fields

### Dashboard table template

`scripts/generators/gen-review-dashboard.ts:13-17`:

```
| Review        | Runs | Last Run            | Status    | Stage     |
| plan-review   |  1   | 2026-03-16 15:00    | clean     | plan      |
| arch-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
```

### Field-by-field alignment

| Dashboard Column | Source | Match? | Detail |
|-----------------|--------|--------|--------|
| **Review** | `type` field | **OK** | Direct read: `record.type` |
| **Runs** | Count of records by type | **DERIVABLE** | Not a single field; LLM must count jsonl lines per type. Feasible but not declarative. |
| **Last Run** | Timestamp | **MISSING** | No timestamp field exists in any review ledger record format. `skills/review/SKILL.md.tmpl:262` jsonl schema has no `ts`/`timestamp`/`when`/`date`/`time` field. The LLM could use file mtime (only latest record, not per-record) or `commit` (approximate). Per-record "Last Run" is structurally unanswerable from ledger data. |
| **Status** | `status` field | **OK** | Direct read: `record.status` (`clean` \| `issues_found`) |
| **Stage** | Derived from `type` | **OK** | `plan-review`→`plan`, `arch-review`→`plan(code)`, `review`→`post-impl` |
| **Staleness** | `commit` field | **OK** | `git rev-list --count <commit>..HEAD` |
| **7-day cutoff** | Timestamp | **MISSING** | Dashboard says "7 天前记录忽略" but has no timestamp to compute against. Same root cause as "Last Run". |

### Additional gap: plan-review / arch-review records

The dashboard renders a 3-row table (plan-review / arch-review / review), but only the `review` skill writes to `reviews.jsonl`. Plan-review and arch-review skill templates (`skills/plan-review/SKILL.md.tmpl`, `skills/arch-review/SKILL.md.tmpl`) contain **no jsonl write commands** (confirmed by grep: 0 matches for `echo.*reviews.jsonl` or `appendJsonl.*reviews` in those directories). The `gen-journal-log.ts` generator provides a generic template for writing jsonl, but it's only invoked by the templates that include `{{JOURNAL_LOG}}`. If plan-review and arch-review include this placeholder, they'd write; if not, the records they need for the dashboard to work don't exist. This was not fully verified (skill template contents not in scope), but the absence of any `echo.*reviews.jsonl` string in those directories is strong evidence.

---

## Summary

| # | Focus | Severity | Finding |
|---|-------|----------|---------|
| 1 | Chinese line audit | minor | Inconsistent: 2 generators fully English, 4 mixed. No localization policy. |
| 2 | Checklist selection | **major** | "脚本选" heading contradicts "no script" heading. No selection script exists. Rules collapse to LOAD-all on first run / ambiguous scope. |
| 3 | Codex output drift | **major** | `has_p1` JSON field vs `[P1] 标记` prose instruction -- terminology mismatch. `mode` parameter dead label (never branched on). |
| 4 | codeReviewClean phantom | **blocker** | Field read by dashboard verdict gate but NEVER written. DONE verdict unreachable. Review pipeline closure structurally broken. |
| 5 | Dashboard field match | **major** | `Last Run` column has no source field. 7-day cutoff unenforceable. | 
| B1 | plan-review/arch-review jsonl | **blocker** | Dashboard assumes plan-review/arch-review records exist but those skills may not write them. Needs verification -- if confirmed, the entire 3-row dashboard is sourced from data that doesn't exist. |

**Top fix priority:**
1. Add `codeReviewClean` write to the review jsonl schema -- or remove it from the dashboard verdict logic and gate on `status: "clean"` directly (the field the data actually has).
2. Add a `ts` timestamp field to all jsonl record types.
3. Fix the "脚本选" heading or implement a real selection script.
4. Align Pass 3 prose to reference `has_p1` field explicitly.
