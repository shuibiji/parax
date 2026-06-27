# BDD Skill — Adversarial Audit (r2)

**Date:** 2026-06-28
**Method:** Deep adversarial analysis (codex auth broken; self-audit via full-sweep cross-referencing)
**Delivery:** 7 findings (2 high, 3 medium, 2 low)

---

## Finders

### F1 [HIGH] — skill/consumer contract is factually false (description claims case, reality is implement)

- **File:** `skills/bdd/SKILL.md.tmpl` lines 4-6
- **Evidence:**
  - Description: "A reference rule-set read on demand by **case** during scenario generation"
  - `grep -o '/bdd' skills/case/SKILL.md.tmpl` → **zero hits**. Case invokes `/autoplan` + `/case` only.
  - `grep -o '/bdd' skills/implement/SKILL.md.tmpl` → **one hit** (line 359: "using /bdd's abstraction rules"). Implement is the sole consumer.
- **Impact:** Any developer reading the description to understand the pipeline architecture will form a wrong mental model. The skill advertises a primary consumer that doesn't consume it.
- **Suggestion:** Rewrite description to state "read on demand by **implement** during implementation" OR add `/bdd` invocation to case (depending on intended architecture). Current state matches neither.

### F2 [HIGH] — claims validator machinery that does not exist (false assertion of enforcement)

- **File:** `skills/bdd/SKILL.md.tmpl` lines 51, 143
- **Evidence:**
  - Line 51: "The validator (`scenario-validate.ts`) checks the title line, that at least one `### ` block exists..."
  - Line 143: "Reconciled to this project's flat `case.md` artifact contract (`scenario-validate.ts`)."
  - `find . -name 'scenario-validate.ts'` → **file does not exist** anywhere in the repo.
  - `skill-check.ts` `docFileRefOffenders` regex only matches `bin/`, `lib/`, `scripts/` paths → bare filenames slip through.
- **Impact:** The skill makes specific claims about automated validation that is entirely fictional. The "format contract" section (lines 37-53) describes a machine-enforced shape with no machine behind it. This is a false claim, not a stale reference — the prose asserts present-tense existence and behavior.
- **Suggestion:** Either build `scenario-validate.ts` (and `scenario-coverage.ts`, referenced 4x in case) or remove all claims of mechanical validation. The `docFileRefOffenders` regex should be broadened to catch bare `.ts` filename references (e.g., `[A-Za-z_-]+\.ts\b` without path prefix constraints).

### F3 [MEDIUM] — only skill in the project with zero placeholders and zero preamble-tier (undocumented structural exceptionalism)

- **File:** `skills/bdd/SKILL.md.tmpl` frontmatter
- **Evidence:**
  - `grep 'preamble-tier' skills/*/SKILL.md.tmpl` → 13 skills have it; bdd is the sole exception.
  - `grep -o '{{[A-Z_]\+}}' skills/bdd/SKILL.md.tmpl` → **zero placeholders.** Every other skill uses at least one resolver.
  - The build passes (tier absent + no `{{PREAMBLE}}` = consistent), but this structural uniqueness is undocumented.
  - Risk: if a future edit adds `{{PREAMBLE}}` without adding `preamble-tier`, the build breaks with `invalid preamble-tier null`.
- **Suggestion:** Either add an explicit comment documenting why bdd is exempt from the tier system, or add `preamble-tier: 1` to the frontmatter to make it legible to the build machinery. A reference document with no code tools could reasonably be tier 1 (context-only).

### F4 [MEDIUM] — "universal" rules contain acceptance-only tagged rules (self-contradictory abstraction)

- **File:** `skills/bdd/SKILL.md.tmpl` lines 23-35, 72-76
- **Evidence:**
  - Line 23-24: "The **universal rules** below bind at BOTH levels."
  - Line 72: "Prefer state over navigation" is tagged **(acceptance)** — explicitly NOT binding at contract level.
  - Line 74: "Keep UI/API/DB/selector mechanics out of steps" is tagged **(acceptance)** — ditto.
  - Three rules under the "universal" heading are acceptance-only. A reader skimming the bold **universal** marker will apply them to contract-level scenarios incorrectly.
- **Suggestion:** Rename the section to split universal from acceptance-tagged rules into separate headings. "## Universal rules (bind at both levels)" and "## Acceptance-level rules" would eliminate the contradiction.

### F5 [MEDIUM] — no scripts, no code, no enforcement (pure-prose skill with zero programmatic teeth)

- **File:** `skills/bdd/` directory
- **Evidence:**
  - Directory contains only `SKILL.md` + `SKILL.md.tmpl`. No `scripts/` subdirectory.
  - The `allowed-tools: [Read]` in frontmatter is the narrowest possible capability set — the skill can only read files.
  - The referenced validator (`scenario-validate.ts`) doesn't exist (see F2).
  - Contrast: `case` has case generation logic; `implement` has build orchestration; `review` has diff analysis. BDD alone has zero executable backing for its rule claims.
- **Impact:** The skill is a style guide masquerading as a machine-enforceable contract. The `## Format contract` heading (line 37) and phrase "our machine shape — do not change" (line 37) imply enforcement that doesn't exist. This is an honesty gap.
- **Suggestion:** Either remove the "machine shape" language and reposition as a human-readable style guide, or implement the validator. The current framing overstates capability.

### F6 [LOW] — checklist section duplicates rules body (maintainability hazard)

- **File:** `skills/bdd/SKILL.md.tmpl` lines 127-134
- **Evidence:** 9 checkbox items paraphrase rules already stated in the "Scenario structure" (lines 63-75), "Steps" (lines 77-89), and "Observable outcomes" (lines 90-100) sections. Every checklist item has a more detailed counterpart earlier. Changing one rule requires updating two locations.
- **Suggestion:** Replace the checklist with a terser gate list referencing the section where the full rule is defined, e.g., "- [ ] Abstraction matched (`## Two levels` check)" instead of restating. Or auto-generate from the rule sections.

### F7 [LOW] — "universal" heading formatting implies broader scope than content delivers

- **File:** `skills/bdd/SKILL.md.tmpl` lines 57-60 (Guiding principles) and 63-76 (Scenario structure)
- **Evidence:** The "Guiding principles" section tag `(universal)` promises four rules. The "Scenario structure" section tag `(universal)` promises six more. But the actual binding rules (Given/When/Then semantics, no hedging, single behavior per scenario) are distributed across three sections with various tagging. A reader cannot locate "all universal rules" from a single heading.
- **Suggestion:** Consolidate all truly universal rules under one heading, or create a machine-readable annotation (`<!-- universal -->`) for tooling to extract.

---

## Summary for main

**BDD audit r2: 7 findings (2H/3M/2L).** Core issues: skill description lies about consumer (claims case, reality implement); references non-existent validator (`scenario-validate.ts`) as if functional; zero code/placeholder/preamble-tier exceptionalism unaddressed; "universal" rules contain acceptance-only tagged items (self-contradiction). Machine check `docFileRefOffenders` has a blind spot (only catches `bin|lib|scripts/` paths; bare `.ts` filenames pass through). No regressions introduced — pure analysis.
