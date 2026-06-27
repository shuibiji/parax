# bdd skill — adversarial challenge

**Date:** 2026-06-28
**Topic:** `skills/bdd/` — challenge on consumption path, dead script references, GWT consistency, Chinese-vs-triggers.

---

## ① Consumption path: bdd is largely orphan

### bdd's self-description (frontmatter)

> "A reference rule-set read on demand by case during scenario generation, or
> consulted directly."

### Reality: case never reads bdd

| Check | Finding | Evidence |
|---|---|---|
| case SKILL.md mentions "bdd" / "tailor-bdd" | **ZERO hits** | `grep -rni "bdd\|tailor-bdd" skills/case/SKILL.md` returns nothing |
| case Step 2 (Generate) instructs to read bdd | **No** | Step 2 describes writing case.md with inline GWT rules; never says "read /bdd" |
| case Step 3 (Adversarial validation) instructs to read bdd | **No** | Step 3 runs `scenario-validate.ts` + adversarial review + coverage walk; never references bdd |
| Any template `{{PLACEHOLDER}}` expands to bdd instructions | **No** | RESOLVERS (generators/index.ts) has 28 entries — none related to bdd |
| PREAMBLE includes bdd routing | **No** | `gen-routing.ts` pipeline = `plan → autoplan → case → implement → review`; no bdd. `gen-routing-setup.ts` ROUTING_PHASES = `["plan", "autoplan", "case", "implement", "review", "learn"]` |
| CLAUDE.md routes to bdd | **No** | `grep -n "bdd" CLAUDE.md` returns nothing |

**Verdict: bdd's core claim is false.** case does not read bdd — never has, as far as the current skill text shows. The phrase "BDD" in case's description (`Write behavior case (BDD/Gherkin)`) is a methodology noun, not a reference to the skill.

### The one real consumption point

`skills/implement/SKILL.md.tmpl:168` (hardcoded, not a placeholder):

```
/bdd's abstraction rules — case.md carries no stored level, so infer it from the scenario:
```

implement references bdd ONLY for the "Two levels" concept (contract vs acceptance level inference). implement consumes roughly 12 lines of bdd's 130-line body. Everything else — GWT structure rules, anti-patterns, checklist, vocabulary rules, tables & variations, guiding principles, format contract section — has **no consumer**.

### Consumption heat map

| bdd section | Consumer |
|---|---|
| Two levels (contract vs acceptance) | implement (indirect, via hardcoded `/bdd` reference) |
| Format contract (case.md flat S<n>) | **None** (case has its own inline version) |
| Guiding principles | **None** |
| Scenario structure & intent | **None** (case has partial inline subset) |
| Steps — language + semantics | **None** |
| Observable outcomes (Then) | **None** (case has one-line "verifiable" rule) |
| Tables & variations | **None** |
| Vocabulary (ubiquitous language) | **None** |
| Anti-patterns | **None** |
| Quick checklist | **None** |
| Provenance | **None** |

---

## ② scenario-validate.ts / scenario-coverage.ts: entirely fictional

### File existence

| Search method | result |
|---|---|
| `find ... -name "scenario-validate*"` | **ZERO files** |
| `find ... -name "scenario-coverage*"` | **ZERO files** |
| `codegraph_search("scenario-validate")` | **ZERO matches** |
| `codegraph_search("scenario-coverage")` | **ZERO matches** |
| `grep -rn "scenario-validate\|scenario-coverage" --include="*.ts"` | **ZERO matches** |
| `ls bin/` | `parax-codegraph.ts`, `parax-codex.ts`, `parax-config.ts`, `parax-hooks.ts`, `parax-learning.ts`, `parax-slug.ts` — **no scenario scripts** |

### Prose-only references (dead text)

**`skills/bdd/SKILL.md`** attributes specific behavior to a non-existent script:

> line 51: "The validator (`scenario-validate.ts`) checks the title line, that at least one
> `### ` block exists (any `### ` heading counts; the `S<n>:` form is a convention, not
> enforced), and Given/When/Then per block — it does NOT enforce `##` groups."

> line 143: "Reconciled to this project's flat `case.md` artifact contract (`scenario-validate.ts`)."

**`skills/case/SKILL.md`** goes further — the completion gate checklist requires its exit code:

> line 419: "and re-run `scenario-validate.ts`."

> line 437-444:
> ```
> → `scenario-validate.ts` rejects only a BLOCKLIST of common fuzzy phrases
>   (works correctly / successful / as expected / …), scanned across the whole
>   Then clause. It is a NECESSARY-not-SUFFICIENT filter: exit 0 means "no
>   blocklisted phrase found", NOT "every Then is verifiable"
> - [ ] `scenario-validate.ts` exited 0
> ```

> line 448: "`scenario-coverage.ts` provides only premise/constraint/scenario counts as baseline"

### Severity

Both scripts are **required for case to function**. The completion gate explicitly gates on `scenario-validate.ts exited 0`. An LLM running case will:
1. Attempt to execute `bun .../scenario-validate.ts` → fail (file not found)
2. Either hallucinate a green result, or block permanently
3. The coverage walk also expects `scenario-coverage.ts` to provide baseline counts — same failure mode

---

## ③ GWT rule consistency: bdd vs case inline rules

### case's inline GWT rules (Step 2 — the only rules case actually enforces)

```
- Titles, Given, When, Then are ENGLISH, fixed
- Every ### S<n> block is one scenario with Given + When + Then
- Every Then MUST be verifiable ("returns HTTP 404", NOT "works correctly")
- Case are independent — no shared state between them
- Flat sequence, no grouping
```

### bdd's GWT rules (comprehensive, never consumed by case)

The subset case enforces inline vs what bdd additionally specifies:

| Rule | case inline | bdd |
|---|---|---|
| Given/When/Then structure | Yes | Yes |
| Then must be verifiable | Yes (one line) | Yes (detailed) |
| Independent scenarios | Yes | Yes |
| Flat sequence, no grouping | Yes | Yes |
| **Two-level abstraction** (contract vs acceptance) | **No** | Yes |
| Concrete data, no `foo`/`bar`/`lorem` | **No** | Yes |
| Third person, present tense | **No** | Yes |
| No hedging words (should/probably/generally/应该/可能) | **No** | Yes |
| Target < 10 steps | **No** | Yes |
| Declarative over imperative | **No** | Yes |
| Minimal but sufficient Given | **No** | Yes |
| One Given+When → exactly one Then-outcome | **No** | Yes |
| Never `Or` in steps | **No** | Yes |
| No combining multiple actions in one step | **No** | Yes |
| Double quotes for params, doc strings for multiline | **No** | Yes |
| Anti-patterns (Then = action, multi-behavior, bloated Given, synonym swapping, UI mechanics leaked) | **No** | Yes |
| Scenario Outline only when behavior is same across variations | **No** | Yes |
| Stable vocabulary (ubiquitous language) | **No** | Yes |
| Error path assertion by level (exception type vs user-visible outcome) | **No** | Yes |

### Consistency risk

**No direct contradiction exists** — case's rules are a strict subset. But the architecture is broken:

1. **No single source of truth.** bdd and case each define GWT rules independently. If someone updates bdd's anti-pattern list (e.g., adding "no speculative scenarios"), case will never enforce it because case never reads bdd.

2. **case's inline rules are impoverished.** "Then MUST be verifiable" is the only quality rule — no protection against `foo`/`bar` placeholder data, hedging language, multi-behavior scenarios, or any of the other anti-patterns bdd documents.

3. **implement references `/bdd` for level inference**, but that reference is a hardcoded string in the template, not a live link. If bdd's "Two levels" section changes its criteria, implement won't know unless the template text is manually updated to match.

4. **Drift vector**: if bdd adds a third level (e.g., "integration level"), implement still references the old two-level framework. There is no mechanical link — no `{{BDD_ABSTRACTION_RULES}}` placeholder — to keep them synchronized.

---

## ④ Chinese prose vs trigger words

### Triggers (frontmatter)

```
triggers:
  - BDD rules
  - Gherkin quality
  - 场景规则 / BDD 规范
```

### Body language

100% English. Every rule, guideline, anti-pattern, and checklist item is English prose. The only Chinese characters in the entire body are in the anti-pattern illustration of hedging words: `应该 / 可能 / 视情况`.

### Mismatch

- A user triggering via `场景规则 / BDD 规范` expects Chinese content about scenario rules. They land in an entirely English reference.
- The CLAUDE.md language rule ("code & output in English; comments in Chinese, detailed") applies to TS code, not skill prompts — but the principle of matching trigger-language to body-language applies regardless.
- Missing trigger coverage: no triggers for "scenario rules", "Gherkin anti-patterns", "scenario quality", "GWT rules", "Given/When/Then rules", "如何写场景" — these are equally likely user entry points.

---

## Summary

| Challenge | Verdict | Severity |
|---|---|---|
| ① bdd consumed by case | **FALSE** — case never reads bdd; only implement references it, and only for 1 of ~10 sections | High |
| ② scenario-validate.ts / scenario-coverage.ts exist | **FALSE** — zero files on disk; referenced with attributed behavior in both bdd and case | **Critical** — blocks case completion gate |
| ③ bdd vs case GWT consistency | **No contradiction**, but no mechanism for consistency — case's inline rules are an impoverished subset; two independent sources of truth | Medium |
| ④ Chinese triggers vs English body | **Mismatch** — Chinese trigger leads to entirely English content; trigger coverage is narrow | Low |

### Root cause

bdd was designed as a reference skill consumed by case, but:
1. The consumption link was never wired — no `{{BDD_RULES}}` placeholder, no case instruction to read bdd, no PREAMBLE routing to bdd
2. The validator/coverage scripts were described before implementation, and the implementation never followed
3. The GWT rules were duplicated inline in case rather than imported from bdd, creating two independent rule sets
4. The implement reference to `/bdd` is a partial band-aid that only pulls the abstraction-level concept — everything else remains unread
