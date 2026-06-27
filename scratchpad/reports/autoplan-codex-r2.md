# Codex adversarial audit: autoplan SKILL.md.tmpl (round 2)

**Date:** 2026-06-28
**Auditor:** Claude (codex unavailable — auth expired; `[codex-unavailable]` tag per skill's own degradation rule)
**Target:** `skills/autoplan/SKILL.md.tmpl` (441 lines, v5.0.0)
**Scope:** Find NEW issues beyond the five already known.

---

## Known issues (excluded from findings)

1. **编排纯LLM散文无代码兜底** — all gates, verifications, and decisions are LLM prose; no binary validation script backs any of them.
2. **tasks.ts 幽灵引用** — L123, L149, L150 reference `tasks.ts aggregate` / `tasks.ts emit`. Confirmed: no `parax-tasks.ts` or any tasks script exists in the project; Phase 3.1 step 2 falls back to bare `jq -s ...` with no jq filter.
3. **echo 台账语法错** — L396-397, L411-412: `echo '...' >> file '{"type":...}'` — the JSON string is a separate argument to echo, not part of the echoed text. Correct form would be `echo '{"type":...}' >> file`.
4. **分支未消毒** — L396, L411: `$(git branch --show-current)` may contain `/` (e.g. `feature/foo`) creating unintended subdirectories; no sanitization.
5. **reviews.jsonl 路径缺前缀** — L396, L411: `~/.parax/projects/...` — tilde expansion is shell-dependent; no guarantee in all contexts.

---

## New findings

### F1. Premise gate uses wrong principle (severity: medium)

**File:** `skills/autoplan/SKILL.md.tmpl`
**Line:** 192
**Evidence:**

```
- Premises: accept reasonable ones (P6), challenge only clearly wrong ones.
```

Plan-review phase tiebreakers are explicitly P1 (completeness) + P2 (boil lakes) per line 55. P6 is "Bias toward action — Progress over review cycles." Using P6 for the premise gate means: *accept a borderline premise to keep moving.* But the premise gate is the one human-facing gate — accepting a weak premise with P6 directly contradicts P1 (choose the approach that covers more edge cases) because a false premise cascades into every downstream decision. The premise that "the database supports this query pattern" accepted by P6 when unverified can collapse the entire plan.

**Suggestion:** Replace P6 with P1 for premise evaluation: "accept only premises with cited evidence (P1 — completeness of verification); challenge premises that lack evidence."

---

### F2. Dual-voice subagent prompts bypass review methodology (severity: high)

**File:** `skills/autoplan/SKILL.md.tmpl`
**Lines:** 203-205 (plan-review subagent), 240-243 (arch-review subagent)
**Evidence:**

Phase 1 subagent prompt (L203-205):
```
"Read plan.md at `<path>`. You are an independent reviewer; you have NOT seen any
prior review. Challenge: premises stated or assumed? Right problem? Alternatives
dismissed too fast? 6-month regret? For each finding: what's wrong, severity, fix."
```

Phase 2 subagent prompt (L240-243):
```
"Read plan.md at `<path>`. Independent senior engineer, no prior review seen.
Architecture sound? Coupling? Edge/error paths? Test gaps? Security surface?
Hidden complexity? For each finding: what's wrong, severity, fix."
```

The subagent is given ad-hoc questions, NOT asked to follow the actual plan-review/arch-review SKILL.md methodology independently. A genuine outside voice would run the same audit dimensions and produce findings structurally comparable to the inline review. Instead, the subagent answers 4-6 conversational prompts. This means:
- The "seven-dimension audit" is run only by the inline voice; the outside voice can't challenge dimension-specific findings because it never ran them.
- Consensus between voices is structurally asymmetric — one ran the methodology, the other answered a casual interview.
- Findings from the subagent don't slot into the same output categories (NOT-in-scope, What-already-exists, etc.).

**Suggestion:** The subagent prompt should say: "You are an independent reviewer. Load `${CLAUDE_PLUGIN_ROOT}/skills/plan-review/SKILL.md` and follow its methodology in full (skip preamble, Step 0, and the verdict gate). Produce findings in the same format as the primary review. You have NOT seen the primary review's output."

---

### F3. Malformed `##` heading in prose body (severity: low)

**File:** `skills/autoplan/SKILL.md.tmpl`
**Line:** 248
**Evidence:**

```
**Phase 2 outputs:** architecture findings (written to plan body + scratch
## Decision Audit Trail rows) · failure-modes / data-flow ·
```

The text `## Decision Audit Trail rows)` begins with `## ` which Markdown parsers interpret as an H2 heading. This creates a spurious section heading in rendered output and breaks the document outline. The prose meant to say "the scratch `## Decision Audit Trail` heading" but failed to backtick-quote the heading name.

**Suggestion:** Change to: `scratch \`## Decision Audit Trail\` rows)`

---

### F4. `"commit":"<short-sha>"` provenance undefined (severity: medium)

**File:** `skills/autoplan/SKILL.md.tmpl`
**Lines:** 396, 398, 411, 412
**Evidence:**

All four journal-log echo lines include `"commit":"<short-sha>"` as a placeholder. The arch-review line also includes `"shasum":"<from shasum>"` with its provenance given in a comment (line 395: `shasum=$(shasum -a 256 plan.md | cut -c1-16)`). But the short-sha has no equivalent command comment. The agent must guess:
- `git rev-parse --short HEAD`? (current HEAD, not plan.md's commit)
- `git log --oneline -1 --format=%h -- plan.md`? (plan.md's last change)
- Something else?

The arch-review line records BOTH `commit` and `shasum` but they fingerprint different things (git commit vs file content), making the record internally inconsistent if the plan was edited but not committed.

**Suggestion:** Add after line 395: `#   commit=$(git rev-parse --short HEAD)` and clarify whether the commit is HEAD or plan.md's last commit.

---

### F5. Orphaned `## Decision Audit Trail` on non-A/B exits (severity: medium)

**File:** `skills/autoplan/SKILL.md.tmpl`
**Lines:** 259-264 (write location), 344-345 (cleanup location)
**Evidence:**

Audit trail rows are written into plan.md during Phase 1 and Phase 2 as a scratch `## Decision Audit Trail` section. Cleanup happens only in Phase 3.1 (line 344-345):

```
Delete any existing `## REVIEW REPORT` section AND the scratch `## Decision Audit Trail` heading.
```

Phase 3.1 runs ONLY on A or B (line 342: "On **A** or **B (after applying overrides)**"). On C (interrogate), D (revise), or E (reject), the scratch heading and rows are left behind in plan.md. A crash mid-review also leaves orphaned rows. The next autoplan run's Phase 0 step 3a cleans stale task files but NOT stale audit trail rows.

**Suggestion:** Add to Phase 0 step 3a: `Also remove any existing \`## Decision Audit Trail\` section from plan.md (leftover from a prior interrupted run).`

---

### F6. Skip list hardcoded to arch-review step numbers (severity: low)

**File:** `skills/autoplan/SKILL.md.tmpl`
**Lines:** 142-157
**Evidence:**

The skip list references arch-review internals by number:
- "Step 0 — Pre-flight" (L143)
- "Step 6" substructure 6.1 through 6.5 (L147-153)

Confirmed: `skills/arch-review/SKILL.md` has steps 0-6 with subsections 6.1-6.5 (verified with grep). If arch-review's maintainer adds/removes/reorders a step, autoplan silently skips the wrong sections or runs ones it should skip. The coupling is positional, not semantic.

**Suggestion:** Reference semantic anchors instead of step numbers. E.g.: "Skip the Pre-flight section. Skip the Verdict Gate section. Skip the Outside Voice section. Partially follow the Write-findings-to-plan section: run the cleanup (6.1), body-section writes (6.2), and task emit (6.3); skip the REVIEW REPORT write (6.4) and journal log (6.5)."

---

### F7. B2 gate option lacks terminal guard (severity: low)

**File:** `skills/autoplan/SKILL.md.tmpl`
**Lines:** 325-331
**Evidence:**

```
- **B2) Approve with challenge responses** — user accepts or rejects each user challenge
  individually; apply; re-present. (Separate from B: challenges change the user's own
  direction, so each is resolved on its own, not lumped with taste flips.)
  ⚠️ B2 is NOT a terminal state. After applying challenge responses, the gate re-presents
  with updated counts. The user MUST then choose A or B (explicitly) for persistence
```

The gate re-presents after B2, but the user can choose B2 again. If all challenges are resolved on the first B2 pass, choosing B2 again is a no-op that still defers persistence. There is no guard like "B2 is greyed out when 0 user challenges remain" or "After 2 B2 cycles, A is auto-selected." A confused user could loop B2 indefinitely while believing they've approved.

**Suggestion:** Add: "When 0 user challenges remain after B2 processing, B2 is removed from the gate menu (only A, B, C, D remain). When 1+ challenges remain after 2 B2 cycles, the gate auto-selects D (revise the plan directly) and explains why."

---

## Summary

| Category | Count |
|----------|-------|
| Known issues (excluded) | 5 |
| New HIGH | 1 (F2) |
| New MEDIUM | 3 (F1, F4, F5) |
| New LOW | 3 (F3, F6, F7) |
| **Total new** | **7** |

**Main observation:** The skill's most impactful structural issue is F2 — the dual-voice mechanism, which is the core quality safeguard, doesn't actually run the review methodology independently. The outside voice answers conversational prompts while the inline voice runs the full seven-dimension audit. This makes the consensus table structurally asymmetric and undermines the adversarial challenge the dual-voice design intends.
