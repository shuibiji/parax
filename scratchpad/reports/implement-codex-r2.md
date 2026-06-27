# implement skill audit r2

**Date**: 2026-06-28
**Scope**: `skills/implement/SKILL.md.tmpl` (full file, 214 lines) + producer/consumer trace across all `bin/` and `scripts/generators/`
**Method**: Codegraph explore + search across all producers and consumers of the journal fields; codex exec unavailable (auth token expired — `refresh_token_reused`)
**Baseline**: known systemic issues re-confirmed with new code evidence; 13 new findings

---

## Known systemic (re-confirmed)

### K1. `reviewState` / `hasCleanArchReview` / `malformedLines` — zero producers

- **Severity**: critical
- **Consumer**: `SKILL.md.tmpl:63-70` reads `reviewState` and `hasCleanArchReview` as "(computed in the ledger)"
- **Producer**: `gen-journal-log.ts` writes `status` (not `reviewState`), has no `hasCleanArchReview`, has no `malformedLines`
- **Evidence**: `codegraph_search("reviewState hasCleanArchReview malformedLines")` → zero results in entire codebase
- **Effect**: The implement gate at Step 1.2 reads fields that will never exist in the journal. The LLM will find them absent and either block incorrectly or hallucinate values.

### K2. `shasum` vs `archReviewSubstanceHash` field name mismatch

- **Severity**: critical
- **Producer**: `gen-journal-log.ts:22` — field is `shasum`
- **Consumer**: `SKILL.md.tmpl:76` — reads `archReviewSubstanceHash`
- **Evidence**: Two different field names, confirmed by verbatim source read of both files
- **Effect**: Every journal record has `shasum` but the consumer looks for `archReviewSubstanceHash` → always null → stale-plan detection permanently skipped (see also N10)

### K3. `exit 0/1/2` fake script gate

- **Severity**: high
- **Consumer**: `SKILL.md.tmpl:42-43` — "exit 0 → proceed. exit 1 → BLOCKED... exit 2 → BLOCKED"
- **Evidence**: No script exists that validates 12 sections and returns these exit codes. The instruction is LLM prose dressed as script semantics. The validation is: "Read plan.md, verify all 12 required ## sections are present and non-empty" — purely LLM-judged.
- **Effect**: No deterministic enforcement. An LLM can skip the check or misjudge "non-empty" (e.g., a section with just "none" vs truly empty). This violates the project's own principle: "checks must be deterministic scripts by default; LLM only when a script genuinely can't do it" (per memory `validation-script-first`).

### K4. Same-branch multi-plan journal cross-talk

- **Severity**: high
- **Consumer/Producer**: All journal paths use `$(git branch --show-current)-reviews.jsonl`
- **Evidence**: `gen-journal-log.ts:10`, `gen-locate-plan.ts:24` explicitly supports "2+ lines (several plans on this branch)"
- **Effect**: Review records from plan A and plan B on the same branch land in the same file. implement for plan A reads plan B's records and vice versa. This is explicitly anticipated by `gen-locate-plan.ts:23-26` but never mitigated in the journal design.

---

## New findings

### N5. `codeReviewClean` — another phantom field (no producer)

- **Severity**: high
- **File**: `scripts/generators/gen-review-dashboard.ts:30-36`
- **Evidence**: `codegraph_search("codeReviewClean")` → zero results. The dashboard instructs reviewers to read `codeReviewClean` from the journal, but `gen-journal-log.ts` never mentions this field. Same class of bug as K1 — consumer reads a computed field with no writer.
- **Suggestion**: Either add `codeReviewClean` to the journal write instructions in `gen-journal-log.ts`, or remove the reference from the dashboard and have the LLM compute it from raw records.

### N6. Ghost selector executable at line 157

- **Severity**: high
- **File**: `SKILL.md.tmpl:157`
- **Line**: `按 scope 和 stats 选择清单(见下方规则) <slug> --from-files <file>...`
- **Evidence**: `ls bin/parax-*.ts` shows: `parax-codegraph`, `parax-codex`, `parax-config`, `parax-hooks`, `parax-learning`, `parax-slug`. No selector binary exists. The text references "见下方规则" (see rules below) but no rules follow in the template.
- **Effect**: The LLM is instructed to run a non-existent command. It will either skip the step or attempt to implement the selection logic ad-hoc, producing inconsistent results.
- **Suggestion**: Either build the selector binary, or replace with explicit rules inline (e.g., "if the plan touches *.sql files → load data-migration.md; if it touches auth/* → load security.md").

### N7. `shasum` command not portable (Linux)

- **Severity**: medium
- **File**: `SKILL.md.tmpl:75`
- **Line**: `now=$(shasum -a 256 plan.md | cut -c1-16)`
- **Evidence**: `shasum` is a Perl script distributed with Perl, not a base Linux utility. The standard command is `sha256sum` (coreutils). On a minimal Linux system without Perl, `shasum` fails. The e2e test at `e2e-walk.ts:51` compounds this: it passes `"shasum -a 256"` to a `bin()` helper that constructs a path to `bin/shasum -a 256` — treating `shasum` as if it were a project binary, which it isn't.
- **Suggestion**: Use `sha256sum` (Linux) with fallback to `shasum -a 256` (macOS) or `bun -e "require('crypto').createHash('sha256').update(...)"` for cross-platform.

### N8. `bun -e` with `require()` on ESM TS module is fragile

- **Severity**: low
- **File**: `SKILL.md.tmpl:117`
- **Line**: `bun -e "const {sanitizeBranch}=require('${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts');..."`
- **Evidence**: `parax-slug.ts` uses ESM exports (`export function sanitizeBranch`). Bun's CJS/ESM interop for `.ts` files varies by version — in some versions `require()` on a TS file with ESM exports returns a module namespace object where `.default` is needed; in others it works directly. The file also has `if (import.meta.main) main()` at line 70, which would be truthy when `require()`d (bun sets `import.meta.main` based on the entry point, but the behavior under `bun -e` with `require()` is version-dependent and may trigger side effects).
- **Suggestion**: Use `bun -e "const {sanitizeBranch}=await import('${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts');..."` (dynamic import) which is the stable ESM path.

### N9. No JSON parsing step — raw `cat` treated as structured output

- **Severity**: high
- **File**: `SKILL.md.tmpl:56-70`
- **Line**: `cat ~/.parax/projects/<slug>/$(git branch --show-current)-reviews.jsonl`
- **Evidence**: The command just dumps raw JSONL. But lines 63-70 reference `reviewState`, `hasCleanArchReview`, `malformedLines` as if they are fields in structured output. There is no pipe to `jq` or any processing step. The LLM is expected to: parse JSONL, group by type, find latest per type, compute `reviewState` from `status` fields, compute `hasCleanArchReview` from presence of a clean arch-review record, count `malformedLines`. None of this is scripted.
- **Effect**: LLM parsing errors or omissions silently corrupt the gate decision. A single malformed JSON line could cause the LLM to miss a blocking review.
- **Suggestion**: Build a `parax-ledger.ts` script that reads the journal and outputs the computed fields as JSON. Make the gate consume structured machine output, not raw text.

### N10. `archReviewSubstanceHash` permanently null due to field name mismatch

- **Severity**: critical
- **File**: `SKILL.md.tmpl:76-83`
- **Evidence**: Producer writes `shasum` (gen-journal-log.ts:22). Consumer reads `archReviewSubstanceHash` (SKILL.md.tmpl:76). These are different strings. Every record will appear to have `archReviewSubstanceHash: null`.
- **Effect**: The null-branch at line 81 ("arch-review predates stale-plan detection — proceeding without it") fires for EVERY record, even ones that DO carry a `shasum`. Stale-plan detection is permanently disabled. An implement run will happily build against a plan that was materially changed after its last arch-review.
- **Suggestion**: Fix the field name to match on both sides. Pick one and use it everywhere.

### N11. Missing error path: journal file does not exist (first run)

- **Severity**: medium
- **File**: `SKILL.md.tmpl:56`
- **Evidence**: `cat ...-reviews.jsonl` on a fresh branch with no reviews will fail with "No such file or directory". The skill doesn't handle this — it should treat absent journal as "no reviews have run" → BLOCK (plan must be reviewed before implementation), not crash.
- **Suggestion**: Add: "If the journal file does not exist → BLOCK: 'No review records found — the plan has not been reviewed. Run /autoplan first.'"

### N12. Coding-standards fallback reads all 8 files with no cost warning

- **Severity**: low
- **File**: `SKILL.md.tmpl:160-163`
- **Evidence**: The fallback says "read ALL domain checklists (correctness, engineering, maintainability, testing, security, performance, data-migration)" — 7 named + 1 checklist.md = 8 files. Reading all 8 into context before every implement run is ~15-20 KB of extra context. The skill presents this as the "safe default" without noting the context cost.
- **Suggestion**: Add a brief note: "This adds ~N KB of context; on trivial changes, the universal floor alone may suffice — ask the user."

### N13. Plan-id extraction from filename is underspecified

- **Severity**: medium
- **File**: `SKILL.md.tmpl:126`
- **Line**: `git log --grep "[<plan-id>]" --fixed-strings`
- **Evidence**: The locate-plan step (Step 0.1, `gen-locate-plan.ts`) finds a plan by listing `*-plan-*.md` files. But the implement skill needs `<plan-id>` as a concrete value for `git log --grep`. The skill never specifies how to extract the plan-id from the filename (e.g., strip the `.md` extension from the basename). The LLM must infer this.
- **Effect**: Different LLM runs may extract different values. A plan file named `wjq-e2e-test-20260612-100000-plan-e2e-test.md` — does the plan-id include `-plan-`? The locate step says "plan id = USER-BRANCH-DATETIME" but doesn't specify the exact filename format.
- **Suggestion**: Specify the exact filename format: `<user>-<branch>-<datetime>-plan-<slug>.md`. Tell the skill to extract plan-id as the filename minus `.md`.

### N14. Duplicate 12-section gate without script enforcement

- **Severity**: low
- **File**: `SKILL.md.tmpl:42-43` and `182-183`
- **Evidence**: The identical 12-section validation (with identical fake exit codes) appears twice: Step 0 and Step 2.3 (design-level hole path). Both are LLM-judged. If the plan was edited between Step 0 and Step 2.3, the second check is meaningful — but it's the same unreliable mechanism.
- **Suggestion**: Write a `scripts/parax-plan-validate.ts` that actually checks the 12 sections and returns real exit codes. Call it from both locations.

### N15. `sanitizeBranch` comparison may mismatch on edge-case branch names

- **Severity**: low
- **File**: `SKILL.md.tmpl:116-117`
- **Evidence**: The plan-id is constructed at plan time with `USER-BRANANCH-DATETIME`. If `sanitizeBranch` is used there AND at implement time, they match. But the skill doesn't specify how the plan-id's branch segment was constructed. If the plan was created with a raw branch name and implement sanitizes, they won't match.
- **Suggestion**: Specify that plan-id construction uses `sanitizeBranch` for the branch segment, and reference the exact function. This ensures both sides use the same transform.

### N16. `parax-learning.ts search` has no empty-result handling

- **Severity**: low
- **File**: `SKILL.md.tmpl:46`
- **Evidence**: The skill says "Load prior learnings" but doesn't specify what to do if the search returns `[]` (no relevant learnings) or if `bun`/the script is unavailable.
- **Suggestion**: Add: "No results → note 'no prior learnings for implement' and proceed. Script unavailable → note the gap and proceed (learning gap is not a build blocker)."

### N17. e2e test uses `shasum` as project binary (compounding N7)

- **Severity**: low (test-only)
- **File**: `scripts/e2e-walk.ts:51`
- **Line**: `run([bin("shasum -a 256"), join(planDirPath(PID), "plan.md")])`
- **Evidence**: `bin("shasum -a 256")` → `join(ROOT, "bin", "shasum -a 256")` → resolves to a non-existent path. This test would fail if it were actually run (it likely hasn't been run since it was written).
- **Suggestion**: Use `Bun.spawnSync(["sha256sum", planMdPath])` directly instead of routing through `bin()`.

---

## Summary

| Category | Count |
|----------|-------|
| Critical (blocks correct operation) | 4 (K1, K2, N5, N10) |
| High (silent wrong behavior) | 5 (K3, K4, N6, N9, N11) |
| Medium (fragility / portability) | 3 (N7, N12, N13) |
| Low (edge case / cosmetic) | 5 (N8, N14, N15, N16, N17) |
| **Total** | **17** |

**Root cause pattern**: The implement skill's Step 1.2 journal gate is written as if a structured script output exists (with computed fields `reviewState`, `hasCleanArchReview`, `malformedLines`, `archReviewSubstanceHash`, `codeReviewClean`), but the actual journal is raw JSONL written by `echo` commands following `gen-journal-log.ts` instructions, using different field names (`status`, `shasum`). The entire gate mechanism is LLM-prose dressed as machine semantics — there is no script on either the producer or consumer side that bridges this gap.

**Highest priority fix**: Write a `parax-ledger.ts` script that reads `{branch}-reviews.jsonl`, computes the derived fields (`reviewState` = latest plan-review + arch-review status, `hasCleanArchReview` = clean arch-review record exists, `malformedLines` = count of unparseable JSON lines), and outputs structured JSON. Then update `SKILL.md.tmpl:56` to call this script instead of raw `cat`. This fixes K1, K4, N5, N9, N10, and N11 in one change.
