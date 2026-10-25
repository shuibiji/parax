# AskUserQuestion split rule — full reference

Inline summary lives in the preamble generator
(`scripts/resolvers/preamble/gen-ask-user-format.ts`).
That subsection is intentionally compressed because it injects into every
tier-2+ skill's `SKILL.md`. This file is the deep reference the inline
guidance points to — load it when N>4 options come up and you need
worked examples or the full Hold / dependency / final-summary semantics.

## The bug this prevents

Pre-rule failure mode (transcript from a real bug):

> "I'm hitting the limit of 4 options in the AUQ, so I need to
> cut one. E4 (the detect-mappings codegen) is the biggest lift and
> probably beyond scope for v0.42 anyway — users can hand-author their
> mapping rules for the 9 clusters. I'll drop that and keep E1, E2, E3,
> and E5..."
>
> "AUQ caps at 4 options. Trimming: E4 (detect-mappings codegen)
> is the largest-effort item and a natural v0.43+ follow-up — moving it
> to TODOS.md without asking. Re-firing with 4."

The agent unilaterally cut a real option without user input. The option
set is the user's decision space; shrinking it silently is the bug.

## Which shape: alternatives vs. split

Two compliant shapes. Pick by reading the options:

1. **Mutually exclusive alternatives** — the options are coherent alternatives,
   one will be picked. Examples: "major / minor / patch / micro" for a
   version bump, "5 layout variants where the user picks one", "which
   framework: jest / vitest / mocha / none". Show every real option first, then
   ask the first four in one call; ask the later ones only if none of the first
   four fits. Keep a caller-required end/stop choice in every call and count it
   toward the four-option cap. This remains one choice, not an Include / Defer /
   Cut decision for every alternative.

2. **Split per-option** — the options are independent scope items, each
   carrying its own include/defer/cut decision. Examples: "6 plan-review
   findings, which do we fix?", "5 plan-eng-review risks, which do we
   mitigate now?", "7 review findings, which do we repair?". Fire N
   sequential AskUserQuestion calls, one per option.

**Default to split per-option when unsure.** Batching wrong options
together — shoehorning orthogonal scope items into one question — is
the same failure mode as dropping.

## Split per-option mechanics

### Before the chain

Check for dependencies between options. If E3 requires E1, or E5
conflicts with E2, surface that in the per-option ELI10:

> "Cutting this orphans E3 — they're linked."

Without dependency surfacing, the chain produces incoherent picked sets
(user picks Include for E3 + Cut for E1, produces an unbuildable scope).

### D-numbering

- Parent decision: `D<N>` where N is the global question counter.
- Each per-option call: `D<N>.k` for k=1..K children.
- Final summary: `D<N>.final`.
- Single-option revise: `D<N>.revise-<k>`.

Example chain for 5 options at parent D3:

```
D3.1 → D3.2 → D3.3 → D3.4 → D3.5 → D3.final
```

### Per-option call shape

For each option Eₖ, fire an AskUserQuestion with:

- `D<N>.k` header (e.g. D3.1, D3.2 ... D3.5)
- ELI10 of just this option's scope, cost, and any dependency it carries
- Recommendation: Include / Defer / Cut, with concrete reason
- 4 buckets per option:
  - **A) Include** in this scope (recommended/not)
  - **B) Defer** to follow-up (TODOs / next version)
  - **C) Cut** entirely
  - **D) Hold** — stop the chain, discuss before deciding
- Note: options differ in kind, not coverage — no completeness score.
  (Include/Defer/Cut/Hold are decision actions, so the existing format
  rule applies: omit `Completeness: N/10` and use the kind-note instead.)

### Hold means stop, not queue

When the user picks Hold on any per-option call, **stop the chain
immediately**. Do not continue asking later options behind the Hold —
the user wants to discuss the picked option first. After discussion,
the user resumes by saying "continue" or naming the next option to ask
about.

Wrong behavior: queue E4 and E5 behind a Hold on E3, then fire them
later with stale context. Right behavior: stop, let the user reset the
parent decision, resume from where they left off.

### Final summary

After the chain resolves (without Hold), fire `D<N>.final` to confirm
and validate the assembled set.

**Step 1 — validate dependencies.** If the picked set is incoherent
(e.g. E3 picked Include but its required E1 was Cut), do NOT silently
accept. Re-prompt the conflict as a single AskUserQuestion:

> "E3 needs E1 but you cut E1. Revise:
> A) keep E1
> B) cut E3 too
> C) leave as-is and accept the broken state"

**Step 2 — confirm the assembled set.** If coherent:

> "Here's the assembled set: E1, E2, E5. Apply this scope?
> A) Apply this scope (recommended)
> B) Revise one option (you pick which)
> C) Cut more"

**Step 3 — targeted revise.** If the user picks B, ask which option to
revise, then fire ONE per-option AskUserQuestion at `D<N>.revise-<k>`
to update just that option. Do **not** re-run the whole chain.

## Sizing rules

- **N ≤ 4**: use the normal single AskUserQuestion form. Don't split.
- **N = 5 or 6**: split (or batch if a clean grouping exists).
- **N > 6**: BEFORE the chain, fire a meta-AskUserQuestion at `D<N>.0`:

  > "About to ask N per-option questions. Options:
  > A) Proceed with the full split (recommended only if every option is
  >    independent)
  > B) Narrow scope first — I'll propose a smaller set
  > C) Batch into groups of 4 instead"

  This is itself an AskUserQuestion tool call, not prose — it counts as
  the first prompt in the chain, not a violation of the "tool not prose"
  rule.

## question_id rules for split chains

Each per-option AskUserQuestion emits a unique `question_id` of the
form `<skill>-split-<option-slug>` where `<option-slug>` is the option's
key kebab-cased (lowercase, hyphens, ASCII only).

Examples:
- `plan-review-split-e4-missing-error-handling`
- `plan-eng-review-split-add-cache-layer`
- `review-split-n-plus-one-query`

**Collision handling.** If two options would produce the same slug,
suffix with `-2`, `-3`, etc.

**Length.** Total length must be ≤64 chars.

## Auto-decide behavior with split chains

Each per-option `question_id` is unique to its option, so preferences
set on one option's id cannot leak across the chain. A `never-ask` on
`review-split-n-plus-one` does not silently approve
`review-split-missing-null-check`.

`bin/parax-question-preference.ts --check` also returns a normal ask for any
id matching `*-split-*`, even when a `never-ask` or `ask-only-for-one-way`
preference exists for that exact id, and prints a note saying so. Split-chain
per-option calls are NEVER auto-decide-eligible — the user's option set is sacred.

## Interaction with per-skill rules

This rule **overrides any per-skill "batch decisions" guidance**.
Per-skill templates that explicitly require one-issue-per-call are
already compatible — they're a stricter special case of this rule.

## Worked example: 5 plan-eng-review risks

An /plan-eng-review finds 5 technical risks that each need a user decision:

- E1) Missing cache layer — N+1 under load (~3 days, blocking)
- E2) No retry on external API (~1 day, data-loss risk on 5xx)
- E3) Hardcoded secrets in config (~0.5 day, security)
- E4) Single point of failure in queue consumer (~4 days, scale)
- E5) Missing input validation on webhook (~2 days, correctness)

User wants individual decisions per risk, not a bundled pick. The agent should:

1. Recognize this is a 5-option independent-scope decision → split.
2. Check dependencies (E2 and E4 share the queue infra — surface this).
3. Fire `D3.1` through `D3.5`, one per risk, with Include / Defer /
   Cut / Hold buckets and an effort+risk-grounded recommendation per
   option.
4. After the chain, fire `D3.final` summarizing the assembled scope
   (e.g. "Fix E1 + E3 + E5 — covers the blocking perf, security, and
   correctness risks. Defer E2 + E4 to next cycle. A) Apply / B) Revise
   / C) Cut more").

Pre-fix failure shape (the bug): agent constructs a single
AskUserQuestion with E1..E4 as four options, drops E5 with prose like
"E5 is a webhook validation edge case, moving to TODOs". The user never
got to weigh in on E5.

## Worked example: 6 review findings

A /review surfaces 6 code findings that each need a user decision:

- E1) SQL injection in query builder (~1h, critical)
- E2) Missing null check causes white screen (~30min, critical)
- E3) N+1 query in list endpoint (~2h, performance)
- E4) Race condition in counter update (~3h, correctness)
- E5) Debug log leaks PII (~15min, security)
- E6) Dead import in utils.ts (~5min, cleanup)

User wants individual decisions. The agent should:

1. 6 independent scope items → split.
2. E1 and E2 are critical — recommend Include for both.
3. Fire `D4.1` through `D4.6`, then `D4.final` confirming the assembled
   fix set.
