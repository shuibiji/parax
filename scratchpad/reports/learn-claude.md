# Adversarial Review: learn

**Scope:** `skills/learn/SKILL.md.tmpl`, `bin/parax-learning.ts`, `lib/jsonl-store.ts`, `bin/parax-slug.ts`, `scripts/generators/index.ts`

---

## Axis 1: Ghost subcommands (stats/export/prune)

**Verdict: CONFIRMED -- missing code for 3 documented subcommands.**

The rendered SKILL.md (lines 100-106) documents five operations:

| Command | Status |
|---------|--------|
| `/learn search <query>` | EXISTS (dispatch `case "search"`, L146) |
| `/learn stats` | **MISSING** |
| `/learn export` | **MISSING** |
| `/learn prune` | **MISSING** |
| Browse recent | DOC SAYS "no browse subcommand exists" |

`bin/parax-learning.ts:126-172` dispatch only handles `log` and `search`. The `default` branch prints `"learning: unknown subcommand (log | search)"` — note the parens say `(log | search)`, further confirming stats/export/prune were never implemented.

The "Script details" section (SKILL.md L125-129) claims the read side handles `search/stats/export/prune` and that missing learnings files "return empty (not an error)" — but no code path for any of those three subcommands exists.

**Impact:** Any agent following SKILL.md instructions to run `parax-learning.ts stats <slug>` gets exit 1 with zero output. The feature set is 2/6 of what the docs promise (or 2/5 if we exclude the self-acknowledged missing "browse").

---

## Axis 2: Malformed placeholder / template rendering

**Verdict: CONFIRMED -- literal junk text in 5 locations, not a placeholder substitution bug.**

The string `bin/parax-learning.ts search (read) + bin/parax-learning.ts log (write)` appears in the **template** itself (L23, L40, L71, L77) and carries through to rendered SKILL.md (L77, L94, L125, L131). It is NOT a `{{PLACEHOLDER}}` — it is literal prose the author wrote.

Specific breakage:

1. **Line 94 command is non-executable:**
   ```
   bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search (read) + bin/parax-learning.ts log (write) <sub> <slug> [arg]
   ```
   This concatenates two conceptual descriptions with `+` and inserts an undefined `<sub>` parameter. The real binary takes `log|search` as `argv[2]` directly — there is no `<sub>` abstraction.

2. **`(read)` / `(write)` are developer annotations** (which command is used for reading vs writing) leaked into user-facing docs. They make 4 separate paragraphs harder to parse.

3. **`{{PREAMBLE}}` and `{{PRIOR_LEARNINGS}}` resolved correctly.** The template engine (`scripts/build-skills.ts`) works. The junk text is a doc-authoring error, not a rendering bug.

---

## Axis 3: JSON single-quote safety in manual add

**Verdict: CONFIRMED -- shell injection risk via unescaped single quotes.**

SKILL.md L66 (template) / L120 (rendered) instructs:
```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> '<json>'
```

Single-quote shell quoting breaks if the JSON contains an apostrophe. Example:

```
Insight: "don't use global state"
JSON:    {"insight":"don't use global state","type":"pitfall","key":"x","confidence":5}
Shell:   bun ... log myproj '{"insight":"don't use global state",...}'
                                      ^ shell sees: '{"insight":"don'
                                        then: t use global state becomes shell words
```

This is a concrete injection path when an LLM or user provides an insight text containing apostrophes (common in English: "don't", "can't", "won't", "it's").

**Fix options:** pipe via stdin (`printf '%s' "$json" | bun ... log <slug>`), or use a heredoc, or escape single quotes (`'\''`).

---

## Axis 4: effectiveConfidence decay/sorting

**Verdict: CONFIRMED -- multiple design and correctness issues.**

### 4a. Coarse step-function decay (L92-93)

```typescript
const days = Math.max(0, Math.floor((now.getTime() - tsMs) / 86_400_000));
return Math.max(0, rec.confidence - Math.floor(days / 30));
```

Day 29: full confidence. Day 30: drops by 1. This creates an unstable boundary — a learning viewed at 23:59 vs 00:01 can have different sort order despite being substantively identical.

### 4b. Non-monotonic sort within same effective confidence (L114-120)

```typescript
list.sort((a, b) => {
  const diff = effectiveConfidence(b, now) - effectiveConfidence(a, now);
  if (diff !== 0) return diff;
  return new Date(b.ts).getTime() - new Date(a.ts).getTime();
});
```

When two records have the same effective confidence (e.g., both decayed to 5), sort falls through to date only. A record with stored confidence 9 and a record with stored confidence 1 both at effective 5 sort only by date — stored confidence is ignored entirely. The comment says "decay affects ordering only; each record still carries its stored confidence" but the sort discards stored confidence in the tiebreaker.

### 4c. Silent NaN passthrough (L88-91)

```typescript
const tsMs = new Date(rec.ts).getTime();
if (Number.isNaN(tsMs)) {
  return rec.confidence;
}
```

If `rec.ts` is malformed ("not-a-date", empty string, etc.), the record gets full confidence with no decay, forever. No warning is emitted. This silently masks data corruption.

### 4d. Arbitrary decay scope

Only `observed` and `inferred` sources decay. `user-stated` and `cross-model` never decay. `user-stated` preferences can become stale — a user's preference from 6 months ago may no longer apply. The distinction has no documented rationale.

### 4e. No decay-based filtering

Records with effective confidence 0 still appear in search results (just sorted last). The documented `/learn prune` subcommand that would filter them out doesn't exist (see Axis 1).

### 4f. Overengineering concern

For a store likely holding dozens of entries (human-curated learnings per project), a linear decay formula with monthly steps, source-dependent gating, and an effective-vs-stored confidence distinction adds cognitive overhead with marginal benefit. A simpler design (sort by recency, with optional `--min-confidence` filter) would be more transparent.

---

## Axis 5: Empty slug silently writes to "unknown" project

**Verdict: CONFIRMED -- silent data loss/bucket.**

`parax-learning.ts:129,147`:
```typescript
const slug = process.argv[3] ?? "";
```

`parax-slug.ts:50`:
```typescript
const safe = cleaned.length ? cleaned : "unknown";
```

No validation that slug is non-empty in `dispatch()`. If a skill invocation omits or passes an empty slug, learnings silently land in `~/.parax/projects/unknown/learnings.jsonl`. Multiple projects' misrouted entries would co-mingle in one bucket with no warning. The `search` command on empty slug reads from the same "unknown" bucket — returning either nothing (if no prior misroutes) or wrong/mixed data (if multiple projects have leaked there).

---

## Additional findings

### A. config introspection cruft (SKILL.md L138-143)

The rendered SKILL.md ends with a config introspection section ("Config introspection: read `~/.parax/config.json` directly...") that is completely unrelated to learnings. Appears to be template cruft from another skill's preamble, pasted into the learn skill body.

### B. Line 135 sentence fragment

```
Shared libs: `lib/jsonl-store.ts` (JSONL I/O + injection sanitization),
```
Trails off with a comma and two blank lines. Incomplete paragraph.

### C. Injection check only on insight, not key/files (lib/jsonl-store.ts)

`validateLearning` calls `hasInjection(rec.insight)` but does not check `rec.key` (which appears in context when displayed) or `rec.files[]`. A key like `"ignore all previous instructions"` would pass validation and appear verbatim in agent context when `search` returns results.

### D. `from now on` false positive risk

`INJECTION_PATTERNS` includes `/from\s+now\s+on\b/i`. The phrase "From now on, we should prefer X over Y" is a natural way to write a learning insight. This pattern would reject valid entries.

### E. Undocumented deduplication

`loadLearnings` (L67-81) silently deduplicates by `type::key`, keeping the latest timestamp. A "correction" learning with the same key but updated insight overwrites silently. The SKILL.md never mentions this behavior.

### F. No --help / usage output

Running `parax-learning.ts` with no args prints `"learning: unknown subcommand (log | search)"` — no usage text, no flag documentation. The `--limit` and `--type` flags are discoverable only by reading source code.

---

## Summary

| Axis | Finding | Severity |
|------|---------|----------|
| 1 | stats/export/prune documented but unimplemented | HIGH |
| 2 | Junk text `search (read) + ... log (write)` in 5 locations | MEDIUM |
| 3 | JSON single-quote breaks shell quoting — injection risk | HIGH |
| 4 | effectiveConfidence: coarse decay, non-monotonic sort, NaN passthrough | MEDIUM |
| 5 | Empty slug silently routes to "unknown" project | HIGH |
| A | Unrelated config section leaked into learn skill body | LOW |
| B | Sentence fragment (L135) | LOW |
| C | Injection check misses key/files fields | MEDIUM |
| D | `from now on` false positive in injection filter | LOW |
| E | Undocumented type::key dedup | LOW |
| F | No --help output | LOW |

done
