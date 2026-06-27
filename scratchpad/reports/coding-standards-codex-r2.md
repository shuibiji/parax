# coding-standards skill: adversarial audit (Claude direct, r2 final)

**Date:** 2026-06-28
**Scope:** `skills/coding-standards/` + all consumers (implement, review, README, generators)
**Method:** adversarial Claude direct audit — trace every claim to its evidence, test every path, find what breaks
**codex exec status:** FAILED — auth token expired (401 `refresh_token_reused`); audit performed by Claude directly
**Prior reports cross-referenced:** `coding-standards-challenge.md` (r1), `coding-standards-claude.md` (Claude r1)

---

## Executive summary

**5 new findings** beyond all prior rounds. 6 prior findings confirmed unfixed.

| # | Finding | Severity | New? |
|---|---------|----------|------|
| A1 | README bin/lib layout entirely stale — ghost commands listed as real bin/*.ts | HIGH | YES |
| A2 | `checklist-stats` ghost dependency in review — referenced as operational, nonexistent | HIGH | YES |
| A3 | Path inconsistency: implement uses full path for checklist.md, relative for domain files | MEDIUM | YES |
| A4 | Systemic Chinese-in-body violation — 117 lines in review alone | MEDIUM | YES |
| A5 | `(见下方规则)` false directive — LLM told to find rules that don't exist in-file | MEDIUM | YES |
| K1 | `按 scope 和 stats 选择清单` ghost command in SKILL.md.tmpl:52 | CRITICAL | No |
| K2 | `按 scope 和 stats 选择清单` ghost command in implement/SKILL.md.tmpl:157 | CRITICAL | No |
| K3 | `(见下方规则)` dead anchor — no selection rules follow in either file | HIGH | No |
| K4 | `checklist-select` stale reference in review audit checklist box (line 387) | LOW | No |
| K5 | `applies-to` header vs SKILL.md.tmpl table scope conflict | HIGH | No |
| K6 | `checklist.md` only reference file without `applies-to:` header | LOW | No |

---

## Finding A1: README bin/lib layout entirely stale

**Severity:** HIGH
**File:** `README.md:32-37`
**Type:** Documentation describes nonexistent architecture — ghost commands as real bin entries

### Evidence

README lines 32-37:

```
lib/*.ts        共享库:paths(数据布局)、fs(~ 展开)、hooks(careful/freeze)、
                skill-routing(管线顺序)、codex(双声音适配)、timestamp
bin/*.ts        命令层:plan / scenarios / journal / tasks / diff-scope /
                checklist-select / checklist-stats / codegraph / learnings /
                config / slug / codex / careful / freeze
                (skill 通过 `bun ${CLAUDE_PLUGIN_ROOT}/bin/<name>.ts` 调用)
```

Actual filesystem state (confirmed via `ls`):

```
lib/  → jsonl-store.ts  (sole file; README claims 6)
bin/  → parax-codegraph.ts, parax-codex.ts, parax-config.ts,
        parax-hooks.ts, parax-learning.ts, parax-slug.ts  (6 files)
```

Discrepancies:

| README claims | Actual state |
|---------------|--------------|
| `lib/*.ts`: paths, fs, hooks, skill-routing, codex, timestamp | Only `jsonl-store.ts` exists (5 missing) |
| `bin/*.ts`: plan, scenarios, journal, tasks, diff-scope, **checklist-select**, **checklist-stats**, ... | None of these exist under any name |
| `bin/*.ts`: codegraph, learnings, config, slug, codex, careful, freeze | Exist as `parax-*` variants, not bare names |
| Skill calls via `bun ${CLAUDE_PLUGIN_ROOT}/bin/<name>.ts` | No skill calls any bin command this way |

**Confirmed:** `checklist-select` and `checklist-stats` are listed as real `bin/*.ts` commands in the README but have never existed. This is a second, independent claim of their existence — separate from the ghost command in the skill templates.

### Suggested fix

Rewrite README architecture section to match the actual bin/ (6 parax-*.ts files) and lib/ (1 jsonl-store.ts) layout. Remove all ghost command names and the stale `bun ${CLAUDE_PLUGIN_ROOT}/bin/<name>.ts` invocation pattern.

---

## Finding A2: `checklist-stats` ghost dependency in review

**Severity:** HIGH
**File:** `skills/review/SKILL.md:850`
**Type:** Operational reference to nonexistent command

### Evidence

`review/SKILL.md:850`:
```
its `checklists` feed checklist-stats' hit-rate learning and its `findings` feed cross-review dedup
```

This line describes the jsonl write step. The actual hit-rate learning works without a separate command — the selection step (lines 420-427) reads jsonl directly via `cat ~/.parax/projects/<slug>/$(git branch --show-current)-reviews.jsonl` and computes LOAD/SKIP inline. The `checklist-stats` name suggests a separate process that doesn't exist:

1. No `checklist-stats` bin command anywhere
2. No `checklist-stats` generator anywhere
3. No `checklist-stats` function in any .ts file
4. The hit-rate loop is self-contained: read jsonl -> compute LOAD/SKIP -> write jsonl
5. README also claims it exists (see A1)

**Confirmed:** `checklist-stats` is a phantom — referenced as an operational dependency but has zero implementation. The actual mechanism (jsonl read/write) works. The name is vestigial.

### Suggested fix

Change line 850 to: `its `checklists` feed hit-rate learning (read by the selection step next review) and its `findings` feed cross-review dedup`.

---

## Finding A3: Path inconsistency in implement

**Severity:** MEDIUM
**Files:** `skills/implement/SKILL.md:343` vs `:349` (also `.tmpl:152` vs `:158`)
**Type:** Same section, two lines apart, different path resolution

### Evidence

implement/SKILL.md (Step 2.3 Build):

```
Line 343: ${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/checklist.md   ← full path
Line 349: coding-standards/references/<name>.md                                     ← relative path
```

Review (line 431) uses the full path consistently:
```
${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md
```

### Failure mode

The universal floor (checklist.md) resolves via `${CLAUDE_PLUGIN_ROOT}/skills/` — an env-var-anchored absolute path. One paragraph later, domain checklists resolve via a bare relative path `coding-standards/references/<name>.md`. If CWD is not the skills directory, the relative path fails. Since the LLM successfully read checklist.md via the absolute path (it had no reason to cd anywhere), it is now in whatever directory it started in — and `coding-standards/references/` won't resolve.

**Operational effect:** The LLM attempts to Read domain checklists, gets a file-not-found error, and falls back to the safe default (LOAD ALL). The selective-load path is silently defeated by path resolution. The intended behavior (scope-aware domain checklist selection) never executes even though the path bug is trivial.

### Suggested fix

Change line 349 to `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md` — match line 343 and review:431.

---

## Finding A4: Systemic Chinese-in-body violation

**Severity:** MEDIUM
**Files:** `skills/review/SKILL.md` (117/900 lines), `skills/coding-standards/SKILL.md` (2 lines), `skills/implement/SKILL.md` (2 lines)
**Type:** Language rule violation — Chinese in instruction body, not comments

### Evidence

CLAUDE.md: "code & output in English; comments in Chinese."

Verified Chinese density in instruction body:

| File | Total lines | Lines with Chinese | % |
|------|-------------|---------------------|---|
| review/SKILL.md | 900 | 117 | 13.0% |
| coding-standards/SKILL.md | 63 | 2 | 3.2% |
| implement/SKILL.md (compiled) | ~420 | 2 | ~0.5% |

The review file's Chinese is in section headers, procedural instructions, and logic descriptions — not comments:
- Section headers: `## 跨评审去重`, `#### 合并发现`
- Instructions: `读机器台账(不读人读报告)`, `文件变过 → skip 已陈旧`
- Logic: `同一指纹出现于 2+ 清单 → 保留最高置信度`

The coding-standards and implement files each have only 2 Chinese lines: the trigger `编码规范 / 审查清单` (arguably legitimate as a trigger pattern) and the ghost command. The review skill is the systemic offender with 117 lines.

### Why it matters

CLAUDE.md restricts Chinese to comments. The review skill's 117 Chinese lines are in instruction body — the LLM processes them as procedural directives. This creates ambiguity about code boundaries and makes it harder to programmatically audit for language rule compliance. It also means the generators (genReviewParallelChecklists and siblings) output Chinese into compiled skill files, making the generators the root cause.

### Suggested fix

Beyond coding-standards scope — this is a review skill and generator issue. Flag for separate generator remediation pass.

---

## Finding A5: `(见下方规则)` false directive pattern

**Severity:** MEDIUM
**Files:** `skills/coding-standards/SKILL.md.tmpl:52`, `skills/implement/SKILL.md.tmpl:157`
**Type:** Forward reference to content that doesn't exist — active misdirection

### Evidence

The ghost command carries the parenthetical `(见下方规则)` — "see rules below." This is a forward reference. Verified what ACTUALLY follows in both files:

**coding-standards/SKILL.md.tmpl:**
```
Line 52: `按 scope 和 stats 选择清单(见下方规则)` decides ...
Lines 53-55: ...checklists are in scope...
Line 57: ## Standalone use              ← NOT selection rules
Line 59: Asked to "apply the coding..."  ← usage note, not rules
```

**implement/SKILL.md.tmpl:**
```
Line 157: `按 scope 和 stats 选择清单(见下方规则) <slug> --from-files <file>...`.
Lines 158-163: ...fallback text...
Line 165: Then build:                     ← NOT selection rules
Line 166: - **case.md present** — ...     ← TDD instructions, not rules
```

In both files, `(见下方规则)` is not just missing — it is an ACTIVE MISDIRECTION. An LLM that trusts the text will scroll down looking for rules, find none, and waste reasoning capacity on a fruitless search. This is a distinct defect from "ghost command" — even if the command existed, the anchor points to empty space.

### Suggested fix

Either inject the selection rules below the pointer, or replace `(见下方规则)` with `(selection rules live in review skill; implement: use LOAD ALL as safe default)`.

---

## Prior findings: confirmation of unfixed status

### K1-K2: Ghost command in two locations (CRITICAL)

- `skills/coding-standards/SKILL.md.tmpl:52`: `按 scope 和 stats 选择清单(见下方规则)`
- `skills/implement/SKILL.md.tmpl:157`: `按 scope 和 stats 选择清单(见下方规则) <slug> --from-files <file>...`

Both unchanged from r1. No script, no generator, no bin command. The review skill's equivalent works because its selection rules are inline (injected by genReviewParallelChecklists). Implement has no such injection.

### K3: `(见下方规则)` dead anchor (HIGH)

Confirmed dead in both files. See A5 for detailed trace. The content below each occurrence is unrelated prose.

### K4: `checklist-select` in review audit box (LOW)

`skills/review/SKILL.md:387`:
```
- [ ] 2.3 Quality checklists: ran checklist-select, then read & walked every LOADed checklist (cite file:line)
```

"checklist-select" is not a real command. The substantive section (lines 411-481) uses rules-based selection ("Selection (rules, no script)"). The audit box text is stale — it predates the rules-based approach.

### K5: `applies-to` header vs SKILL.md.tmpl table conflict (HIGH)

5 of 7 domain checklists declare `applies-to: always`. SKILL.md.tmpl says security, performance, and data-migration load conditionally. Two authorities disagree. Confirmed unfixed.

### K6: `checklist.md` missing `applies-to` header (LOW)

All 7 domain checklists carry `applies-to:` on line 1. checklist.md does not. Convention gap. Confirmed unfixed.

---

## Negative findings (confirmed correct)

- **8/8 reference files** — all exist on disk with non-trivial content (860-3292 B each)
- **0 orphan files** — every `.md` under `references/` is reachable from at least one consumer
- **0 phantom references** to nonexistent `references/*.md` files
- **adversarial.md clean** — `"checklist":"adversarial"` in review is a JSON label, not a file path
- **review selection works** — 6 rules inline in review/SKILL.md via genReviewParallelChecklists; actionable as prose
- **SKILL.md == SKILL.md.tmpl** — byte-identical, no injection drift
- **checklist.md vs CLAUDE.md** — rules occupy orthogonal regulatory space, no conflicts
- **`@../tdd/testing-anti-patterns.md`** — target file exists; only issue is undefined `@` convention

---

## Summary line

**r2 final: 5 new findings beyond all prior rounds (HIGH: README stale architecture + checklist-stats ghost dependency; MEDIUM: path inconsistency + systemic Chinese-in-body + false directive pattern); 6 prior findings confirmed unfixed (ghost command x2, dead anchor, stale checklist-select, applies-to conflict, missing convention header).**
