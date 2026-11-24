---
name: bdd
description: Provides the BDD writing rules used by plan-case-review.
allowed-tools:
  - Read
when_to_use: |
  Use /parax:plan-case-review to write or check Given/When/Then scenarios.
  If the user opens /parax:bdd directly, explain what these rules are for and
  recommend `/parax:plan-case-review`.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from bdd/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

## When to invoke this skill

Use plan-case-review to write or check behavior scenarios. If you open bdd directly, it explains its role and points you to plan-case-review.


## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs the words AI writes
itself and any paraphrase it is allowed to make, in every output. No task, language, format, or
channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

When paraphrasing, do not translate sentence by sentence or copy the source language's structure.
Preserve the meaning and express it as a fluent speaker of the target language would.

Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code
identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only
the explanation around it naturally.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before you finish, reread the text you wrote or paraphrased. If it still sounds unnatural or
AI-written, or if the wording changed the meaning, rewrite the complete thought instead of patching
individual words.

## Use of these rules

Plan Case Review reads this entire document before preparing scenarios and continues applying
these rules during the complete behavior review. CASE scenarios are concrete examples of
confirmed behavior, used alongside the primary Plan for implementation and acceptance.

If the user opens `/parax:bdd` directly, explain that these are the rules used by
Plan Case Review, recommend `/parax:plan-case-review`, then stop. Reply only with that
explanation and recommendation.

Plan selection, requirement decisions, complete coverage, CASE storage, image associations,
readback, review records, and publication belong to Plan Case Review. Clear scenarios and
valid structure do not prove implementation or passing tests.

If expected behavior is undecided, report the missing decision to Plan Case Review for its
finding decision step. Do not guess a `Then`. Express already-confirmed requirements without
reopening their decisions.

## Two levels — apply abstraction rules to the requirement's level

Given/When/Then = Arrange/Act/Assert applies at both levels. Match the level to the requirement:

- **Contract / function level**: the behavior is at the code layer, such as a pure function,
  parser, or rule check. Steps name the function and its inputs/outputs directly. Keep the
  expression lightweight; business prose, user stories, or page interactions are unnecessary.
- **Feature / acceptance level**: use business language and prefer state over navigation.
  Omit implementation/UI/API/DB mechanics unless the interaction path or technical boundary
  is the required behavior.

The **universal rules** below apply at both levels. Rules tagged **(acceptance)** apply only to
feature/acceptance requirements.

## Case Body Format

The CASE body is a FLAT sequence of `### S<n>: <title>` scenario blocks, numbered contiguously
from `S1`, with no content before the first scenario and no `##` grouping or review-record
subsection. Each scenario contains exactly one `Given`, one `When`, and one `Then` in strict
order. And, But, data tables, doc strings, and same-behavior Examples remain within their
scenario without changing the top-level structure.

Keep the fixed scenario identifiers and Given/When/Then keywords in English. Write scenario
titles and semantic steps in the user's language, preserving user-provided text unless
translation or rewriting was requested. Numbering describes the current sequence, not a
permanent identity across runs. Example headings and steps inside Markdown fences and doc
strings do not count as real scenarios or coverage.

Plan Case Review checks structure with
`bun "${PARAX_ROOT}/bin/parax-case-validate.ts" <plan-or-case-body.md>`; Plan input handling,
independent CASE location, and image associations follow its own workflow. Semantic quality
remains LLM-judged: verify the title, abstraction level, observable Then, and actual requirements.
Cover happy-path, boundary, failure, and invalid-input behavior across the sequence. These are
complete-coverage goals checked by Plan Case Review against the latest complete Plan, not
mandatory group headings.

## Guiding principles (universal)

- **Behavior-driven**: describe *what* the system does, not *how* it is implemented.
- **Implementation-only constraints are not BDD scenarios**: changed-file lists, file boundaries,
  commit shape, review/release workflow, and build/lint/typecheck commands describe delivery evidence,
  not system behavior. Keep them in the plan for code review to verify against the diff, repository,
  and command results.
- **One behavior per scenario**: each `###` block targets a single behavior. Split a title when it
  joins multiple behaviors with a conjunction such as "and".
- **Independent**: each scenario runs in isolation; no scenario depends on another's leftover state.
- **Write for a reader**: a teammate should understand what to do and what should happen.

## Scenario structure & intent (universal)

- Single-line, behavior-focused title; chronologically executable step by step.
- **Declarative over imperative**: say the meaningful step, not every mechanical sub-action.
- **Minimal but sufficient `Given`**: include only preconditions the reader needs to understand the
  behavior; drop unrelated setup. No bloated Given chains.
- **Concrete, realistic data**: real names/amounts/dates/identifiers. Do NOT use `foo`/`bar`/`lorem`
  unless the scenario is specifically about generic, invalid, or nonsensical input.
- Target **< 10 steps**. Longer → split behaviors or use a table.
- **(acceptance)** Describe the starting state, such as `Given the user is signed in as "Editor"`.
  Skip the click-by-click setup unless the interaction path is the behavior under test.
- **(acceptance)** Keep UI/API/DB/selector mechanics out of steps unless the behavior is inherently
  at that layer.

## Steps — language + semantics (universal)

- Treat **Given/When/Then = Arrange/Act/Assert**: Given sets context, When performs the one action,
  Then verifies outcomes. **Strict Given → When → Then order**: if a phase starts again,
  split the behaviors into separate scenarios.
- One Given+When → exactly one Then-outcome (use `And` to continue the same phase).
- Third person, present tense, subject–predicate. Use `And` to continue a phase; `But` sparingly for
  contrast. **Never `Or`** as a step keyword. Different branches need separate scenarios;
  same-behavior input variations follow the Outline rules below.
- Do NOT combine multiple actions/assertions in one step via conjunctions — split them.
- Double quotes for string parameters. Use a doc string (`""" … """`) for multiline/structured
  payloads (JSON/XML/email) instead of one giant quoted string.
- **No hedging words** (should / probably / generally / 应该 / 可能 / 视情况).

## Observable outcomes (`Then`)

- **Then is a verifiable terminal state**, observable from the scenario text: "returns X" /
  "throws Y" / "state = Z" / what the user sees / what the system reports.
- **Never** vague: "it works" / "it succeeds" / "calls the service" without stating how that is known.
- **Error paths**: at contract/function level, check the agreed error return value or structure.
  If the contract throws, check the agreed exception type and message, continuing related
  assertions with `And`. Do not invent unspecified error details. At acceptance level, assert
  the user-visible error, rejection, or other observable result.
- **Activation** (when a scenario states how a behavior turns on): `config.key=value` or
  `Always active` only.

## Tables & variations

- Use a step data table to pass a list/set of inputs instead of a long `And` chain; concise
  kebab-case headers; keep it to one screen.
- Use a Scenario Outline + `Examples` table ONLY when the **same behavior** needs multiple input
  variations. Use a plain scenario when one example is enough.

## Vocabulary (ubiquitous language)

One stable vocabulary for roles, domain objects, and states. Do NOT swap synonyms for the same
concept unless the product meaningfully distinguishes them (e.g. "order" vs "cart").

## Anti-patterns to avoid

- `Then` describing an action instead of a terminal state.
- A scenario that combines unrelated behaviors. Give functional, performance, and accessibility
  requirements separate scenarios when they describe independent behaviors.
- Bloated `Given` setting up context the scenario never uses.
- Vague assertions with no observable signal.
- Placeholder data (`foo`/`bar`) that does not read like a real example, except when those values
  are the actual input under test.
- Synonym swapping for the same concept.
- **(acceptance)** Unnecessary UI/automation mechanics (selectors, "click #foo", "scroll to") in steps.
- Overusing Scenario Outline to generate rows with no distinct behavioral value.

## Quick checklist (before finalizing a scenario)

- [ ] One system behavior; runs independently; no delivery-only file, commit, workflow, or command constraint
- [ ] Abstraction matches the covered requirement's level (contract vs acceptance)
- [ ] Stable vocabulary (no synonym swapping)
- [ ] Minimal but sufficient `Given`
- [ ] Concrete, realistic data; deliberately generic or invalid values only when they are the tested input
- [ ] Third-person present tense; no conjunction-stuffed steps
- [ ] Strict Given → When → Then; `Then` is an observable terminal state
- [ ] Error path asserted by level: agreed error return or exception details (contract) or observable result (acceptance)
- [ ] Short (ideally < 10 steps); any table fits one screen

---

**Source.** Gherkin writing rules adapted from Automation Panda's *Gherkin Guidelines for AI
Specs, Agents, and Skills* (MIT).
