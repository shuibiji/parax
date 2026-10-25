---
name: bdd
description: Defines the Given/When/Then rules for clear, testable behavior scenarios.
allowed-tools:
  - Read
when_to_use: |
  Use when the user needs Given/When/Then or Gherkin quality rules, such as “check
  these scenarios” or “review these BDD scenarios”. Use plan-case-review to write CASE into a Plan.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from bdd/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: PARAX_HOST=claude bun run build -->

## When to invoke this skill

Use as a Gherkin quality reference; plan-case-review applies these rules to an existing Plan.


## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs the words AI writes
itself and any paraphrase it is allowed to make, in every output. No task, language, format, or
channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

Preserve meaning instead of copying wording. Never translate sentence by sentence or carry the
source language's structure into the target language. Rewrite the thought as a fluent speaker would
naturally express it.

Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code
identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only
the explanation around it naturally.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before returning an answer, read it once more. If it still sounds unnatural or AI-written, or if the
wording changed the meaning, rewrite the complete thought instead of patching individual words.

A reference rule-set, not a flow. Read by plan-case-review while drafting the embedded CASE body,
and consultable directly. CASE scenarios are concrete examples of behavior — specification by
example, readable as living documentation and handed to development alongside the primary plan.

## Two levels — apply abstraction rules to the requirement's level

Given/When/Then ≡ Arrange/Act/Assert and is valid at every level. But a scenario may sit at one of
two levels, and that decides which rules bind:

- **Contract / function level** (a requirement specifying a pure function, parser, gate — e.g. `buildArtifactName`):
  the behavior *is* at the code layer. Steps name the function and its inputs/outputs directly.
  Writing Gherkin here is intentionally lightweight — do NOT force business prose, user stories, or
  "state over navigation" onto it (that is overkill at this level).
- **Feature / acceptance level** (a requirement specifying user-facing behavior): use business language,
  prefer state over navigation, keep implementation/UI/API/DB mechanics out of the steps.

The **universal rules** below bind at BOTH levels. The rules tagged **(acceptance)** bind only when
the requirement is feature/acceptance level. When unsure, match the abstraction of the requirement covered.

## Format contract (our machine shape — do not change)

CASE lives in the selected plan's optional terminal `## PARAX CASE REPORT`. The plan remains the
primary requirement; CASE supplies product-authored behavior examples as additional development
obligations. The CASE body is a FLAT sequence of `### S<n>: <title>` scenario blocks with no `##` grouping
or review-record subsection. Cover happy-path, boundary, failure, and invalid-input behaviour across
the sequence; that spread is a coverage goal checked by /plan-case-review, not mandatory group headings.
Keep the fixed report heading and Given/When/Then keywords in English. Write scenario titles and
semantic steps in the user's language, preserving user-provided text unless translation or rewriting
was requested.

Each scenario is:

- one `### S<n>: <title>` block, numbered contiguously from `S1`,
- containing exactly one `Given`, one `When`, and one `Then` in strict order.

Machine shape is script-enforced by
`bun ${PARAX_ROOT}/bin/parax-case-validate.ts <plan-or-case-body.md>`: it extracts an embedded
CASE when a plan is supplied, then requires `### S<n>: <title>` scenario headings contiguous from
`S1`, exactly one Given/When/Then phase in strict order per scenario, no body content before `S1`,
and no `##` grouping. Semantic quality remains LLM-judged: verify the title, abstraction level,
observable Then, and coverage against the primary plan.

## Guiding principles (universal)

- **Behavior-driven**: describe *what* the system does, not *how* it is implemented.
- **Implementation-only constraints are not BDD scenarios**: changed-file lists, file boundaries,
  commit shape, review/release workflow, and build/lint/typecheck commands describe delivery evidence,
  not system behavior. Keep them in the plan for code review to verify against the diff, repository,
  and command results.
- **One behavior per scenario**: each `###` block targets a single behavior. Title contains
  "and"/"且" → split it.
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
- **(acceptance)** Prefer state over navigation ("Given the user is signed in as \"Editor\"") over
  imperative click-by-click UI tours, unless the interaction path is the behavior under test.
- **(acceptance)** Keep UI/API/DB/selector mechanics out of steps unless the behavior is inherently
  at that layer.

## Steps — language + semantics (universal)

- Treat **Given/When/Then = Arrange/Act/Assert**: Given sets context, When performs the one action,
  Then verifies outcomes. **Strict Given → When → Then order**; never repeat a phase inside one
  scenario (split into separate case instead).
- One Given+When → exactly one Then-outcome (use `And` to continue the same phase).
- Third person, present tense, subject–predicate. Use `And` to continue a phase; `But` sparingly for
  contrast. **Never `Or`** — if choices matter, use separate case or a Scenario Outline.
- Do NOT combine multiple actions/assertions in one step via conjunctions — split them.
- Double quotes for string parameters. Use a doc string (`""" … """`) for multiline/structured
  payloads (JSON/XML/email) instead of one giant quoted string.
- **No hedging words** (should / probably / generally / 应该 / 可能 / 视情况).

## Observable outcomes (`Then`)

- **Then is a verifiable terminal state**, observable from the scenario text: "returns X" /
  "throws Y" / "state = Z" / what the user sees / what the system reports.
- **Never** vague: "it works" / "it succeeds" / "calls the service" without stating how that is known.
- **Error paths**: at contract/function level, `Then throws {ExceptionType}` +
  `And error message contains "{fragment}"`. At acceptance level, assert the user-visible
  outcome instead (the error the user sees / the rejected result), not the exception type.
- **Activation** (when a scenario states how a behavior turns on): `config.key=value` or
  `Always active` only.

## Tables & variations

- Use a step data table to pass a list/set of inputs instead of a long `And` chain; concise
  kebab-case headers; keep it to one screen.
- Use a Scenario Outline + `Examples` table ONLY when the **same behavior** needs multiple input
  variations. If inputs do not change the behavior, use a plain scenario.

## Vocabulary (ubiquitous language)

One stable vocabulary for roles, domain objects, and states. Do NOT swap synonyms for the same
concept unless the product meaningfully distinguishes them (e.g. "order" vs "cart").

## Anti-patterns to avoid

- `Then` describing an action instead of a terminal state.
- One scenario covering multiple behaviors, or bundling unrelated concerns (functional + performance
  + a11y) — split into separate case.
- Bloated `Given` setting up context the scenario never uses.
- Vague assertions with no observable signal.
- Placeholder data (`foo`/`bar`) that does not read like a real example.
- Synonym swapping for the same concept.
- **(acceptance)** UI/automation mechanics (selectors, "click #foo", "scroll to") leaked into steps.
- Overusing Scenario Outline to generate rows with no distinct behavioral value.

## Quick checklist (before finalizing a scenario)

- [ ] One system behavior; runs independently; no delivery-only file, commit, workflow, or command constraint
- [ ] Abstraction matches the covered requirement's level (contract vs acceptance)
- [ ] Stable vocabulary (no synonym swapping)
- [ ] Minimal but sufficient `Given`
- [ ] Concrete, realistic data (no `foo`/`bar`)
- [ ] Third-person present tense; no conjunction-stuffed steps
- [ ] Strict Given → When → Then; `Then` is an observable terminal state
- [ ] Error path asserted by level: exception type + message fragment (contract level) OR user-visible outcome (acceptance level)
- [ ] Short (ideally < 10 steps); any table fits one screen

---

**Provenance.** The Gherkin quality rules and anti-patterns adopt Andrew Knight's (Automation Panda)
"Gherkin Guidelines for AI Specs, Agents, and Skills" (MIT) — themselves rooted in Cucumber's BRIEF
principles, Gojko Adzic's *Specification by Example*, and Dan North's BDD. The two-level split follows
Knight's *BDD 101: Unit, Integration, and End-to-End Tests* (Gherkin at unit level is "overkill").
Reconciled to this project's flat CASE body embedded in the selected living plan.
