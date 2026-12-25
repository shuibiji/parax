# AskUserQuestion split rule — full reference

Inline summary lives in the preamble generator
(`scripts/resolvers/preamble/gen-ask-user-format.ts`).
That subsection is intentionally compressed because it injects into every
tier-2+ skill's `SKILL.md`. This file is the deep reference the inline
guidance points to — load it when N>4 options come up and you need
worked examples or the full Hold / dependency / final-summary semantics.

## Which shape: alternatives vs. split

Two compliant shapes. Pick by reading the options:

1. **Mutually exclusive alternatives** — the options are coherent alternatives,
   one will be picked. Examples: "major / minor / patch / micro" for a
   version bump, "5 layout variants where the user picks one", "which
   framework: jest / vitest / mocha / none". Show every real option first.
   On Claude, offer up to four options per batch, including any required stop
   choice. Ask about the remaining alternatives only if none of the current ones fits.
   On Codex, four or more alternatives form one complete question in chat in an
   interactive session; keep every choice and wait for the answer. For a spawned
   session without a suitable picker, follow the session rule in `AskUserQuestion Format`.
   On AGY, explain the tradeoffs once and use `ask_question` to collect the choice.
   If the tool cannot show every option, including any stop choice, follow the session
   rule in `AskUserQuestion Format` before displaying the question.

2. **Split per-option** — the options are independent scope items, each
   carrying its own include/defer/cut decision. Examples: "6 plan-review
   findings, which do we fix?", "5 plan-eng-review risks, which do we
   mitigate now?", "7 review findings, which do we repair?". Ask one item at
   a time using the current host's format.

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

- Parent decision: `D<N>` using the question number for the current skill invocation.
- Each per-option call: `D<N>.k` for k=1..K children.
- Final summary: `D<N>.final`.
- Single-option revise: `D<N>.revise-<k>`.

Example chain for 5 options at parent D3:

```
D3.1 → D3.2 → D3.3 → D3.4 → D3.5 → D3.final
```

### Per-option call shape

For each item, present the following four actions using the current host's format.
On interactive Codex, show all four in chat instead of opening the picker.
On AGY, use `ask_question` for all four actions or follow the session rule above if they do not fit:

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
accept. Ask one question about the conflict using the current host's format:

> "E3 needs E1 but you cut E1. Revise:
> A) keep E1
> B) cut E3 too
> C) leave as-is and accept the broken state"

**Step 2 — confirm the assembled set.** Summarize the choices and any consequences
the user explicitly accepted. For example, if they keep E3 but cut its prerequisite E1,
say which part of E3 will remain unavailable. For a set without conflicts:

> "Here's the assembled set: E1, E2, E5. Apply this scope?
> A) Apply this scope (recommended)
> B) Revise one option (you pick which)
> C) Cut more"

**Step 3 — targeted revise.** If the user picks B, ask which option to
revise, then ask just that item in the current host's format at `D<N>.revise-<k>`,
then confirm the updated set without rerunning the chain.

## Sizing rules

- **Up to four alternatives**: ask one question. For four on Codex and for all choices on AGY, follow the host rules above.
- **Five or more alternatives**: on Claude, show them all before offering batches;
  on interactive Codex, ask about the full set in chat. On AGY, use `ask_question` for
  the full set if it fits; otherwise follow the session rule above. For independent items, use the chain above.
- **More than six independent items**: first ask `D<N>.0`:

  > "About to ask N per-option questions. Options:
  > A) Proceed with the full split (recommended only if every option is
  >    independent)
  > B) Narrow scope first — I'll propose a smaller set
  > C) Batch into groups of 4 instead"

  Ask this as the first question in the chain. If the tool is unavailable or the
  call fails, follow the same fallback as for any other question.

## Interaction with per-skill rules

This rule **overrides any per-skill "batch decisions" guidance**.
If the skill requires one question per item, keep that sequence and use the current
host's format for each question.

## Worked example: 5 plan-eng-review risks

A `plan-eng-review` run finds 5 technical risks that each need a user decision:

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

Wrong behavior: the agent constructs a single
AskUserQuestion with E1..E4 as four options, drops E5 with prose like
"E5 is a webhook validation edge case, moving to TODOs". The user never
got to weigh in on E5.

## Worked example: 6 review findings

A `review` run surfaces 6 code findings that each need a user decision:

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
