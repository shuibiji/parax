---
name: bdd
description: |
  BDD scenario rules: how to write good Gherkin (Given/When/Then) as living
  documentation. A reference rule-set read on demand by case-review during scenario
  generation, or consulted directly. Available in any code-writing context.
  Use when asked about "BDD rules", "Gherkin scenario quality", "scenario anti-patterns".
allowed-tools:
  - Read
triggers:
  - BDD rules
  - Gherkin quality
  - 场景规则 / BDD 规范
preamble-tier: 1
metadata:
  sf-type: auxiliary
  sf-module: bdd
  version: "1.0.0"
---

A reference rule-set, not a flow. Read by case-review during Step 2 (Generate) and Step 3
(adversarial validation), and consultable directly. Scenarios are concrete examples of behavior —
specification by example, readable as living documentation.

## Two levels — apply abstraction rules to the SC's level

Given/When/Then ≡ Arrange/Act/Assert and is valid at every level. But a scenario may sit at one of
two levels, and that decides which rules bind:

- **Contract / function level** (an SC specifying a pure function, parser, gate — e.g. `buildArtifactName`):
  the behavior *is* at the code layer. Steps name the function and its inputs/outputs directly.
  Writing Gherkin here is intentionally lightweight — do NOT force business prose, user stories, or
  "state over navigation" onto it (that is overkill at this level).
- **Feature / acceptance level** (an SC specifying user-facing behavior): use business language,
  prefer state over navigation, keep implementation/UI/API/DB mechanics out of the steps.

The **universal rules** below bind at BOTH levels. The rules tagged **(acceptance)** bind only when
the SC is feature/acceptance level. When unsure, match the abstraction of the SC being traced.

## Format contract (our machine shape — do not change)

Scenarios live in a `*-scenarios.md` artifact. The **validated unit is the `### title` block**;
`## SC-N:` headings are OPTIONAL cosmetic grouping (the validator ignores them — they become inert
text between blocks, never a scenario boundary). This matches case-review's flat `### title` rule.
Each scenario is:

- a `### title` block (markdown H3; `###` is the only block delimiter — what `sf-scenario-validate` splits on),
- containing `Given` / `When` / `Then` (strict order),
- plus a Traces row `| Traces | SC-N | CN-N |`.

Coverage counts ONLY Traces rows, never prose mentions (validated by `sf-scenario-validate` + `sf-trace-coverage`).
A scenario with no Traces row does not exist as far as coverage is concerned.

## Guiding principles (universal)

- **Behavior-driven**: describe *what* the system does, not *how* it is implemented.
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
  scenario (split into separate scenarios instead).
- One Given+When → exactly one Then-outcome (use `And` to continue the same phase).
- Third person, present tense, subject–predicate. Use `And` to continue a phase; `But` sparingly for
  contrast. **Never `Or`** — if choices matter, use separate scenarios or a Scenario Outline.
- Do NOT combine multiple actions/assertions in one step via conjunctions — split them.
- Double quotes for string parameters. Use a doc string (`""" … """`) for multiline/structured
  payloads (JSON/XML/email) instead of one giant quoted string.
- **No hedging words** (should / probably / generally / 应该 / 可能 / 视情况).

## Observable outcomes (`Then`)

- **Then is a verifiable terminal state**, observable from the scenario text: "returns X" /
  "throws Y" / "state = Z" / what the user sees / what the system reports.
- **Never** vague: "it works" / "it succeeds" / "calls the service" without stating how that is known.
- **Error paths**: `Then throws {ExceptionType}` + `And error message contains "{fragment}"`.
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
  + a11y) — split into separate scenarios.
- Bloated `Given` setting up context the scenario never uses.
- Vague assertions with no observable signal.
- Placeholder data (`foo`/`bar`) that does not read like a real example.
- Synonym swapping for the same concept.
- **(acceptance)** UI/automation mechanics (selectors, "click #foo", "scroll to") leaked into steps.
- Overusing Scenario Outline to generate rows with no distinct behavioral value.

## Quick checklist (before finalizing a scenario)

- [ ] One behavior; runs independently
- [ ] Abstraction matches the traced SC's level (contract vs acceptance)
- [ ] Stable vocabulary (no synonym swapping)
- [ ] Minimal but sufficient `Given`
- [ ] Concrete, realistic data (no `foo`/`bar`)
- [ ] Third-person present tense; no conjunction-stuffed steps
- [ ] Strict Given → When → Then; `Then` is an observable terminal state
- [ ] Error path has exception type + message fragment (when applicable)
- [ ] Has a `| Traces | SC-N | CN-N |` row (else it does not count)
- [ ] Short (ideally < 10 steps); any table fits one screen

---

**Provenance.** The Gherkin quality rules and anti-patterns adopt Andrew Knight's (Automation Panda)
"Gherkin Guidelines for AI Specs, Agents, and Skills" (MIT) — themselves rooted in Cucumber's BRIEF
principles, Gojko Adzic's *Specification by Example*, and Dan North's BDD. The two-level split follows
Knight's *BDD 101: Unit, Integration, and End-to-End Tests* (Gherkin at unit level is "overkill").
Reconciled to this project's `### + Given/When/Then + Traces` artifact and Traces-only coverage
contract (`sf-scenario-validate` + `sf-trace-coverage`).
