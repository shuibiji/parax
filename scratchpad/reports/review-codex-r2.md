# review skill adversarial audit r2

**Date**: 2026-06-28
**Scope**: `skills/review/SKILL.md.tmpl` (303 lines) + 6 gen-review-* generators + journal infrastructure (`gen-journal-log.ts`, `gen-next-steps.ts`, `gen-outside-voice.ts`, `preamble/gen-triage.ts`)
**Method**: Deep adversarial audit — structural trace of template injection order, checklist/gate alignment, generator-template protocol completeness, cross-generator contradiction analysis. codex exec unavailable (auth token expired).
**Prior r1 baseline**: 5 known issues; 4 re-confirmed here with new structural evidence; 12 new adversarial findings.

---

## Known systemic (re-confirmed with new structural evidence)

### K1. `codeReviewClean` ghost field

- **Severity**: critical
- **Consumer**: `gen-review-dashboard.ts:30-36` reads `codeReviewClean` boolean
- **Producer**: `gen-journal-log.ts` — field absent from schema
- **Confirmed**: `grep -r "codeReviewClean" scripts/generators/` → one hit in gen-review-dashboard.ts only

### K2. Bare `echo` journal writes

- **Severity**: high
- **File**: `SKILL.md.tmpl:262`, `gen-journal-log.ts` inline
- **Evidence**: JSON hand-constructed by LLM into shell string — single-quote in any value breaks the command; no schema validation

### K3. Branch name with `/` breaks jsonl path

- **Severity**: high
- **Files**: `SKILL.md.tmpl:262`, `gen-journal-log.ts:10`, `gen-review-cross-dedup.ts:11`, `gen-review-parallel-checklists.ts:30`
- **Evidence**: `$(git branch --show-current)-reviews.jsonl` on branch `feature/auth` → `feature/auth-reviews.jsonl` — intermediate directory `feature/` does not exist

### K4. Fingerprint `path:line:category` unstable with line drift

- **Severity**: medium
- **Files**: `gen-review-cross-dedup.ts:22-24`, `gen-review-parallel-checklists.ts` merge step
- **Evidence**: Any line insertion shifts all subsequent line numbers; skipped findings won't deduplicate after code changes

---

## New adversarial findings

### A1 (critical): Adversarial review + confidence calibration + anti-shortcut structurally excluded from audit gate

- **Files**: `SKILL.md.tmpl:88-98` (checklist), `:166` (REVIEW_ADVERSARIAL_STEP injection), `:195-197` (CONFIDENCE_CALIBRATION + ANTI_SHORTCUT injection)
- **Evidence**: The Step 2 audit checklist (lines 88-98) enumerates exactly 8 items: preamble read step + 2.1 through 2.7. Three additional sections are injected INTO Step 2's body but NOT into its checklist:
  - `{{REVIEW_ADVERSARIAL_STEP}}` — injected at line 166, between 2.5 (Evidence gate) and 2.6 (TODOs). The adversarial step's own heading says `## 对抗审查(必跑)` (MUST run).
  - `{{CONFIDENCE_CALIBRATION}}` — injected at line 195, between 2.7 and Step 3.
  - `{{ANTI_SHORTCUT}}` — injected at line 197, between 2.7 and Step 3.

  The Verdict Gate at Step 3 (lines 201-216) gates on:
  > "ALL checklist boxes in Step 2 ticked → proceed. Any box unticked → go back."

  An LLM that follows the checklist literally will tick boxes 1-8, see that all 8 are ticked, and proceed to verdict — without ever running adversarial review, applying confidence calibration, or checking the anti-shortcut clause. The adversarial review's self-declared "必跑" has no enforcement mechanism. The anti-shortcut clause that exists to prevent "finding issues and dumping them into the record without AskUserQuestion" can itself be silently bypassed.

- **Suggestion**: Add three items to the Step 2 checklist:
  ```
  - [ ] 2.5b Adversarial review: all 3 passes run (or degraded with documented reason)
  - [ ] 2.8 Confidence calibration: all findings scored 1-10, low-confidence suppressed to appendix
  - [ ] 2.9 Anti-shortcut: user walked through every non-trivial finding via AskUserQuestion
  ```
  Renumber 2.6→2.6, 2.7→2.7, and shift 2.8/2.9 before Step 3.

### A2 (critical): Fix-First Review (2.4) runs BEFORE adversarial review — adversarial findings skip classification/repair

- **Files**: `SKILL.md.tmpl:121` (2.4 Fix-First), `:166` (adversarial injection)
- **Evidence**: The numbered audit order is: 2.1 Acceptance → 2.2 Boundaries → 2.3 Quality checklists → 2.4 Fix-First Review → 2.5 Evidence gate → [adversarial review] → 2.6 TODOs → 2.7 Documentation. Fix-First at 2.4 classifies every finding (AUTO-FIX / ASK-code / ASK-design / SKIP) and actions them (fix in place or AskUserQuestion). The adversarial review runs AFTER this classification loop completes. Its findings, which the adversarial step says "发现汇入裁决闸" (findings flow into verdict gate), arrive at the gate without having been classified, auto-fixed, or user-confirmed through AskUserQuestion.

  The Verdict Gate at Step 3 lists these blocking conditions:
  - "ASK findings unresolved → verdict = BLOCKED"

  But adversarial findings were never ASK-classified — they arrive raw. The LLM would need to retroactively classify them, but Step 3 provides no classification framework and no AskUserQuestion loop.

- **Suggestion**: Either (a) move adversarial review BEFORE 2.4 so its findings enter the Fix-First loop, or (b) add a "2.5b Adversarial finding classification" step that mirrors 2.4's classification table and AskUserQuestion loop for adversarial findings specifically.

### A3 (high): review SKILL.md.tmpl uses inline journal instructions — divergent from shared `{{JOURNAL_LOG}}` used by plan-review + arch-review

- **Files**: `SKILL.md.tmpl:261-263` (inline echo) vs `gen-journal-log.ts` (shared generator)
- **Evidence**: Plan-review and arch-review both use `{{JOURNAL_LOG}}` (confirmed: `grep -rn 'JOURNAL_LOG' skills/` → `arch-review/SKILL.md.tmpl:396` and `plan-review/SKILL.md.tmpl:325`). The review skill does NOT use this shared generator — it has its own inline echo instructions at line 262. The two formats diverge:

  **gen-journal-log.ts requires**: `type`, `status`, `commit`, `via` (required), `shasum` (arch-review), optional: `issues_found`, `critical_gaps`, `unresolved`, `findings[]`, `risk_accepted`, `critical`, `informational`, `quality_score`, `checklists`

  **review SKILL.md.tmpl inline writes**: `type`, `status`, `issues_found`, `critical`, `informational`, `quality_score`, `checklists` (flat object), `commit`, `findings[]`

  Missing from review's inline format: `via` (required per gen-journal-log), `critical_gaps`, `unresolved`, `risk_accepted`. The `checklists` object shape also differs — gen-journal-log uses `name→{dispatched,findings,critical,informational}` but review only shows a flat `testing: {dispatched, findings, critical, informational}` example.

- **Effect**: If gen-journal-log.ts is updated (e.g., new required fields added), plan-review and arch-review automatically get the update through `{{JOURNAL_LOG}}` injection — but review's inline copy won't. The two formats will silently diverge, and consumers that read `via` from review records get `undefined`.

- **Suggestion**: Replace the review skill's inline echo instructions with `{{JOURNAL_LOG}}`. If review needs different journal fields, extend gen-journal-log.ts to accept a skill-name parameter (like gen-outside-voice.ts does).

### A4 (high): Scope drift says "INFORMATIONAL — does not block" but completion audit says "NOT DONE → ASK finding → blocks APPROVE" — contradictory on missing requirements

- **Files**: `gen-review-scope-drift.ts:35-36` vs `gen-review-completion-audit.ts:63-65`
- **Evidence**: Both sections run before Step 2. Both analyze the same diff against the same plan.md. For a genuinely missing requirement (e.g., plan says "Add caching layer" but no cache code exists in the diff):

  Scope drift classifies it: "MISSING REQUIREMENTS — Success criteria from plan.md not addressed in the diff. This is INFORMATIONAL — it does not block the review by itself."

  Completion audit classifies it: "NOT DONE — negative evidence. Carry each into the Verdict Gate as an ASK finding; a core item NOT DONE blocks APPROVE."

  The LLM reads scope drift first (injected at line 70), classifies the gap as informational, then reads completion audit (injected at line 74) which reclassifies the SAME gap as a blocking ASK finding. The template provides no conflict resolution rule. An LLM that already classified the finding as informational may not reclassify it.

- **Suggestion**: Either (a) scope drift should defer all "deliverables not shipped" analysis to completion audit (scope drift handles scope CREEP only, completion audit handles completion GAPS), or (b) add an explicit override rule: "Completion audit overrides scope drift for deliverable completeness — if completion audit marks an item NOT DONE, its ASK-finding classification takes precedence over scope drift's INFORMATIONAL."

### A5 (high): `{{NEXT_STEPS}}` resolves to dead injection for review skill

- **Files**: `gen-next-steps.ts` switch statement, review `SKILL.md.tmpl:300`
- **Evidence**: `gen-next-steps.ts` has cases for: `plan`, `plan-review`, `arch-review`, `autoplan`, `case`, `implement`. The `default` returns `""`. The review skill name is `"review"` (from frontmatter `name: review`), which hits the default case. The `{{NEXT_STEPS}}` placeholder at line 300 resolves to an empty string. The LLM sees a blank section after "## Step 5 — Exit."
- **Effect**: After completing review, the LLM receives no guidance on what to do next. This is technically correct (review is the terminal phase), but the empty injection wastes context and creates a structural blind spot — if "review" should ever have next-steps guidance (e.g., "requirement closed — start next /plan"), this needs a code change in gen-next-steps.ts.
- **Suggestion**: Either add a `case "review"` to gen-next-steps.ts that returns a terminal message (`"Requirement closed. Start /plan for the next item, or /tailor-reflect to capture learnings."`), or remove `{{NEXT_STEPS}}` from the review template.

### A6 (high): `{{TEST_FAILURE_TRIAGE}}` maps to `genPreambleTriage()` designed for implement phase — semantic mismatch for review

- **Files**: `scripts/generators/index.ts:93` (resolver mapping), `preamble/gen-triage.ts` (generator content)
- **Evidence**: The resolver map at index.ts:93 reads:
  ```typescript
  TEST_FAILURE_TRIAGE: () => genPreambleTriage(),
  ```
  `genPreambleTriage()` returns test-failure triage instructions designed for the implement phase: "When tests fail, do NOT immediately stop. First, determine ownership." It uses `git diff origin/<base>...HEAD --name-only` to determine if failures are in-branch or pre-existing.

  For the review skill, test failures have entirely different semantics:
  - Review is assessing tests written by implement. Failing tests = implementation defect or test defect.
  - The triage's "pre-existing → ask user to fix/skip" path is wrong for review — pre-existing failures are implementation bugs the review MUST flag as findings.
  - The triage's "in-branch → STOP. Show them. Do not proceed" is too aggressive — review should classify the failure as a finding and route through Fix-First, not hard-stop.

  The resolver maps `TEST_FAILURE_TRIAGE` → `genPreambleTriage()` in all skills that include the placeholder, with no skill-name parameter to customize behavior. The same text is injected into implement AND review.

- **Suggestion**: Either (a) pass `ctx.skillName` to the generator and branch behavior ("review" path: "failing tests are findings, classify them through Fix-First"), or (b) remove `{{TEST_FAILURE_TRIAGE}}` from the review template (review doesn't need it — the Fix-First loop handles test failures as findings).

### A7 (high): `gen-review-parallel-checklists.ts` fileoverview contradicts generated content — says "script" but output says "rules, no script"

- **File**: `gen-review-parallel-checklists.ts:2-3` (fileoverview) vs generated output section "#### Selection (rules, no script)"
- **Evidence**: The fileoverview says:
  ```
  脚本先确定性选清单(scope + 命中率),
  ```
  But the generated text at the Selection section says:
  ```
  #### Selection (rules, no script)
  ```
  The fileoverview promises a deterministic script. The generated content admits no script exists and falls back to LLM-applied rules. The comment was written for the intended design; the implementation never caught up. The fileoverview is stale.

- **Suggestion**: Update the fileoverview to match reality: `"规则选清单(scope + 命中率);脚本待建,当前退至 LLM 规则应用。"`

### A8 (medium): Completion audit findings don't fit Fix-First classification model

- **Files**: `gen-review-completion-audit.ts:61-68` (NOT DONE items → ASK findings) vs `SKILL.md.tmpl:127-132` (Fix-First classification table)
- **Evidence**: Completion audit produces NOT DONE items and says "Carry each into the Verdict Gate as an ASK finding." But Fix-First (2.4) is WHERE findings get classified. The Fix-First classification table has four categories:
  - AUTO-FIX → inapplicable (can't auto-fix a missing feature)
  - ASK — code fix → inapplicable (the fix isn't a bugfix, it's writing the missing code)
  - ASK — design hole → partially applicable (if the plan said to do X and X wasn't done, is that a design hole in the plan or an implementation gap?)
  - SKIP → applicable (user may accept the gap)

  The classification model tacitly assumes findings are code-level defects found by reading source code. Completion audit findings are deliverable-level gaps found by comparing plan.md items against git diff. They don't fit the classification table. The LLM must improvise.

- **Suggestion**: Add a fifth classification to the Fix-First table: "DELIVERABLE GAP — planned work not shipped. Action: AskUserQuestion (implement now / defer to next plan / accept scope reduction)." Or keep completion audit findings separate from the Fix-First loop and handle them directly in the Verdict Gate.

### A9 (medium): Checklist line 93 says "ran checklist-select" — implies script that doesn't exist

- **File**: `SKILL.md.tmpl:93`
- **Line**: `- [ ] 2.3 Quality checklists: ran checklist-select, then read & walked every LOADed checklist (cite file:line)`
- **Evidence**: "checklist-select" reads as a command/binary name. The generator content at gen-review-parallel-checklists.ts explicitly says "Selection (rules, no script)" — acknowledging that no selector script exists and the LLM must apply rules inline. But the checklist text wasn't updated when the script was dropped. An LLM reading "checklist-select" may search for a binary that doesn't exist, or assume there's a simpler mechanism than manually applying 5 selection rules.
- **Suggestion**: Update the checklist text: `ran checklist selection rules (scope + hit-rate), then read & walked every LOADed checklist`.

### A10 (medium): Adversarial step `--name-only` command cannot produce line counts the generator requires

- **File**: `gen-review-adversarial-step.ts:10-14`
- **Evidence**: The generator's "检测 diff 规模" section says:
  ```
  `git log --grep "[<plan-id>]" --fixed-strings --name-only`
  (本计划 tagged commits,不是整分支)
  → 统计文件数和行数。
  ```
  `--name-only` shows ONLY file names — zero line count information. The text says "统计文件数和行数" (count files AND lines), but the command literally cannot produce line counts. The LLM can count files from `--name-only` output, but must switch to a DIFFERENT command (`--shortstat` or `--stat`) to get line counts. The generator gives one command and asks for data it can't produce.

- **Suggestion**: Change the command to `git log --grep "[<plan-id>]" --fixed-strings --shortstat` (shows lines changed per commit) or provide two commands: `--name-only` for file count + `--shortstat` for line count.

### A11 (medium): `parax-codex.ts run challenge` (adversarial) vs `run review` (outside-voice) — inconsistent mode labels

- **Files**: `gen-review-adversarial-step.ts` Pass 2 (uses `run challenge`) vs `gen-outside-voice.ts` (uses `run review`)
- **Evidence**: Two generators dispatch the same codex binary with different mode parameters for conceptually similar operations:
  - Adversarial review: `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run challenge`
  - Outside voice: `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review`
  
  The mode parameter at `parax-codex.ts:269` is stored in output JSON but never used to change behavior (confirmed: lines 294-296 show identical codex exec invocation for all modes). This makes the inconsistency benign TODAY. However, if mode-specific behavior is ever added (e.g., `challenge` uses higher reasoning effort), the two generators will produce different results for the same conceptual operation. The inconsistency is a latent bug waiting for the mode parameter to become meaningful.

- **Suggestion**: Standardize on one mode label for adversarial/second-opinion codex dispatches. If `challenge` and `review` should differ, document the distinction in parax-codex.ts. If they shouldn't differ, pick one.

### A12 (low): `{{PREAMBLE}}` injected at line 24 — review skill cannot use the universal preamble gating

- **Files**: `SKILL.md.tmpl:24`, `scripts/generators/index.ts:42-47`, `gen-preamble.ts`
- **Evidence**: The PREAMBLE resolver at index.ts:42 validates `ctx.tier` (1-3) before generating. The review skill's frontmatter declares `preamble-tier: 3`. The preamble generator uses the tier to include tier-specific checks. But the review skill template has no `{{CODEGRAPH_PROBE}}` placeholder — codegraph probing is done inline at Step 0 item 3 ("Probe /codegraph. Call /codegraph (it owns the probe)."). The review skill partially opts out of the universal preamble pattern, mixing tier-3 preamble content with its own inline infrastructure checks.
- **Suggestion**: Either fully use the preamble generator's tier-3 output (which may include codegraph probe instructions) and remove the inline Step 0.3 codegraph probe, or document why review needs its own codegraph probe separate from the universal preamble.

---

## Summary

| Category | Count |
|----------|-------|
| Critical (blocks correct operation) | 2 (A1, A2) |
| High (silent wrong behavior / divergence) | 5 (A3, A4, A5, A6, A7) |
| Medium (design flaw / fragility) | 4 (A8, A9, A10, A11) |
| Low (edge case / cosmetic) | 1 (A12) |
| Known (re-confirmed) | 4 (K1-K4) |
| **Total** | **16** (4 known + 12 new) |

**Root cause pattern — structural exclusion**: The review skill template defines a linear numbered audit (2.1-2.7) with a checklist-gated verdict (Step 3: "all boxes ticked → proceed"). Three sections are injected into the space between numbered items (adversarial review between 2.5-2.6; confidence calibration + anti-shortcut between 2.7-Step 3) but NONE appear in the checklist. The gate that controls whether review proceeds to verdict cannot see them. The adversarial review, confidence calibration, and anti-shortcut — three mechanisms designed to prevent the review from being shallow or unverified — are structurally excluded from the only enforcement mechanism the template has.

**Root cause pattern — generator-template protocol gap**: The same phantom-variable pattern found in the implement audit (`reviewState`/`hasCleanArchReview`/`malformedLines` with zero producers) appears here in the review generators: `baseResolved`/`diffLines` are referenced by two generators but computed by zero template steps. The generators and template were designed as separate layers but their protocol (which variables the template exposes to generators) was never formally defined or verified.

**Highest priority fix**: Add adversarial review, confidence calibration, and anti-shortcut as explicit items in the Step 2 audit checklist. Without this, the adversarial review — the skill's primary defense against shallow reviews — is checklisted out of existence.
