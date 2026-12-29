# AskUserQuestion split rule — full reference

Inline summary lives in the preamble generator
(`scripts/resolvers/preamble/gen-ask-user-format.ts`).
That subsection is intentionally compressed because it injects into every
tier-2 skill's `SKILL.md`. This file is the deep reference the inline
guidance points to — load it when N>4 options come up and you need
worked examples or the full Hold / dependency / final-summary semantics.

## Which shape: alternatives vs. split

Two compliant shapes. Pick by reading the options:

1. **Mutually exclusive alternatives** — the options are coherent alternatives,
   one will be picked. Examples: "major / minor / patch" for a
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

2. **Independent scope items.** If the user can include, defer or cut each
   item separately, ask about one item at a time in the current host's format.
   Use the skill's own menu and batching rules when it specifies them. If the
   user asks to decide item by item, keep that sequence.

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

Use these four actions only for independent scope decisions without a
skill-specific menu. Present each item in the current host's format.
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

Once all items are decided, check the combination before asking for approval.

**Step 1: validate dependencies.** If the picked set is incoherent
(e.g. E3 picked Include but its required E1 was Cut), do NOT silently
accept. Ask one question about the conflict using the current host's format:

> "E3 needs E1 but you cut E1. Revise:
> A) keep E1
> B) cut E3 too
> C) leave as-is and accept the broken state"

**Step 2: confirm the assembled set.** Once conflicts are resolved, ask
`D<N>.final` to confirm the choices and any consequences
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

Follow the skill's own options and batching rules. If the user requests
individual decisions, ask one item at a time using the skill's options.

## Worked example: 5 optional report features

A user wants to choose each report feature separately:

- E1) CSV export
- E2) A print layout
- E3) A compact table view
- E4) Saved filters
- E5) A chart legend

Check that each feature can ship on its own. Ask `D3.1` through `D3.5`
using Include, Defer, Cut and Hold. If the user holds E3, pause before E4.
After they resume and decide all five items, check the dependencies and
ask `D3.final`: "Include CSV export, the compact view and the legend,
defer the print layout and cut saved filters. Apply this scope?"

A common mistake: the agent constructs a single question with E1 through E4
as alternatives and moves E5 to the backlog. The user loses the chance to
choose several features and never gets to decide on E5.

## Worked example: 6 independent documentation updates

The user wants to choose which pages to update:

- E1) Installation guide
- E2) Keyboard shortcuts
- E3) Billing FAQ
- E4) Troubleshooting guide
- E5) Glossary
- E6) Accessibility guide

Start directly at `D4.1` and continue through `D4.6`. The initial `D4.0`
question applies only to more than six items. After resolving any conflicts,
ask `D4.final` to confirm the selected pages and any consequences the user
explicitly accepted.
