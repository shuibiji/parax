# Codegraph Skill — Adversarial Challenge Report

**Date**: 2026-06-28
**Scope**: `skills/codegraph/SKILL.md.tmpl`, `bin/parax-codegraph.ts`, `scripts/generators/gen-codegraph-probe.ts`
**Focus**: (1) call-chain confusion, (2) probe prose vs bin exit semantics, (3) rename residuals

---

## Verdict: PASS with issues (no call-chain confusion)

No confusion about who provides what. No rename residuals. Two real bugs
in generated probe prose: a heading-level structural break and a
duplication in plan's built output.

---

## Finding 1 -- Call-chain: correct separation (PASS)

**Question**: Does any prose reference `parax-codegraph.ts` as providing MCP
tools (explore/search/callers), or is the distinction between "probe = bin"
and "MCP tools = external codegraph MCP" consistently maintained?

**Answer**: Consistently correct. No confusion found.

**Evidence** (confirmed via `grep` over `skills/codegraph/SKILL.md.tmpl`):

Every mention of `parax-codegraph.ts` describes it exclusively as a probe:

| Line | Text | Attribution |
|------|------|-------------|
| 69 | `bin/parax-codegraph.ts -- probe (db existence + freshness + language)` | Module Index |
| 86 | `bin/parax-codegraph.ts    -- probe command` | File Structure |
| 94 | `bin/parax-codegraph.ts spawned on demand` | On-demand Loading (Resources tier) |
| 100 | `Script layer: bin/parax-codegraph.ts + bin/parax-codex.ts (machine judgment)` | Resource Layering |
| 108 | `Probe exit codes (bin/parax-codegraph.ts):` | Script Fallback table |
| 140 | `Run \`bun .../bin/parax-codegraph.ts [root]\`.` | Step 0 instruction |

Every mention of MCP tools (explore, node, callers, callees, impact, search,
files) is attributed to the external codegraph MCP (lines 4-6, 21, 26, 39,
49-54, 77, 104, 112, 130, 134, 149-155, 165-175, 178).

The Resource Layering section (lines 99-105) cleanly separates three layers:
- **Script layer**: `parax-codegraph.ts` (machine judgment -- db/freshness/language)
- **Template layer**: `SKILL.md.tmpl` (LLM guidance -- which tool, how to combine)
- **External dependency**: codegraph MCP (user-installed; parax does not bundle it)

Consumer skills (plan, autoplan, implement) never reference
`parax-codegraph.ts` directly -- they only call `/codegraph` skill, which
internally runs the probe and then uses MCP tools.

**Confirmed**: grep for `parax-codegraph` across all three consumer
SKILL.md.tmpl + SKILL.md returns empty. grep for `parax-codegraph` across
all consumer built SKILL.md also returns empty.

---

## Finding 2 -- Probe prose vs bin exit semantics (2 issues)

### 2a. Heading-level mismatch (real bug)

`genCodegraphProbe()` (scripts/generators/gen-codegraph-probe.ts:6) emits:

```markdown
## Codegraph Probe Rules
```

This `##` (h2) heading is injected via `{{CODEGRAPH_PROBE}}` into three
consumer templates at different structural depths:

| Consumer | Injection context | Heading violation |
|----------|------------------|-------------------|
| plan | Under `## Step 1 -- Code Investigation` (h2) | h2 sibling under h2 -- breaks hierarchy |
| autoplan | Inside numbered list item 3b (no heading) | h2 mid-list -- breaks out of list |
| implement | Inside step 4 indented block (no heading) | h2 mid-block -- breaks context |

**Effect**: In the built `plan/SKILL.md`, `## Step 1 -- Code Investigation`
(h2, line 450) is immediately followed by `## Codegraph Probe Rules` (h2,
line 454). The Codegraph Probe Rules section semantically belongs inside
Step 1, but its heading claims equal rank. In autoplan, the h2 breaks out
of the enclosing numbered list.

**Root cause**: The generator hardcodes `##` regardless of insertion
context. It cannot know the heading depth at the insertion point.

**Confirmed**: Read `plan/SKILL.md:450-479` -- heading structure is
```
## Step 1 -- Code Investigation   (h2)
## Codegraph Probe Rules           (h2)  <-- wrong, should be h3
### Availability                   (h3)
### Degrade path                   (h3)
### Marking                        (h3)
### 1.1 Call /codegraph            (h3)
```

### 2b. Duplication in plan skill (real bug)

The plan template has BOTH:
- `{{CODEGRAPH_PROBE}}` which generates "Call /codegraph (external adapter)..." (line 460-463 of built)
- Hardcoded `### 1.1 Call /codegraph` with "Call /codegraph skill (external adapter...)" (line 481-486 of built)

**Both blocks say the same thing**: call /codegraph, degrade on unavailable,
don't re-run the probe. The duplication wastes tokens and creates two
slightly different wordings of the same instruction.

**Confirmed**: `plan/SKILL.md:460-486` -- two "Call /codegraph" blocks, 21
lines apart, with identical semantics.

**Not present in autoplan or implement** -- those templates rely solely on
`{{CODEGRAPH_PROBE}}` without their own hardcoded "Call /codegraph" section.

### 2c. Availability binary collapse (cosmetic gap)

`genCodegraphProbe()` prose maps three exit codes to two states:

| `parax-codegraph.ts` exit | Meaning | Codegraph skill behavior | Probe prose state |
|--------------------------|---------|--------------------------|-------------------|
| 0 | db exists + fresh | may use MCP | "Available" |
| 1 | .codegraph/ missing or db not found | warn; fallback to Read/grep | "Unavailable" |
| 2 | db exists but stale (source newer than index) | warn "run sync"; use WITH CAUTION | "Unavailable" (collapsed) |

Exit 2 is "use with caution," not "unavailable." The codegraph skill itself
correctly handles this distinction in its Script Fallback table (line
112-114 of SKILL.md.tmpl). However, the probe prose in consumers collapses
exit 2 into "Unavailable," telling the caller to degrade when it should
instead use codegraph with caution.

**Severity**: Low. The actual behavior is driven by what the codegraph skill
returns to the caller, not by the probe prose in the caller's template. The
codegraph skill correctly distinguishes exit 1 from exit 2. The probe prose
oversimplification is cosmetic, not behavioral, since the caller's
"Unavailable" path triggers on what `/codegraph` returns, and `/codegraph`
returns "caution, use anyway" for exit 2, not "unavailable."

### 2d. Degrade table omissions (minor gap)

The degrade table in `genCodegraphProbe()` covers only 5 use cases, mapping
to 3 MCP tools (files, explore, callers). Four MCP tools have no explicit
degrade mapping:

| MCP tool | Covered in degrade table? |
|----------|--------------------------|
| explore | Yes (3 rows) |
| files | Yes (1 row) |
| callers | Yes (1 row) |
| callees | **No** |
| impact | **No** (subsumed under "Deep read (refactor)" but not standalone) |
| node | **No** |
| search | **No** |

**Severity**: Low. In practice, callees degrades the same way as callers
(grep), impact degrades like explore (Read files), node is essentially
Read-equivalent, and search is grep by name. The LLM would figure these out.
But the table is incompletely specified.

---

## Finding 3 -- Rename residuals (PASS)

**Confirmed zero hits** for `tenet`, `sf-`, `\bSF\b` in:
- `bin/parax-codegraph.ts`
- `scripts/generators/gen-codegraph-probe.ts`
- `skills/codegraph/SKILL.md.tmpl`
- `skills/codegraph/SKILL.md`
- `skills/codegraph/` (all files in directory)

---

## Summary

| # | Finding | Severity | File | Fix |
|---|---------|----------|------|-----|
| 1 | Call-chain correct | PASS | -- | None needed |
| 2a | `##` heading breaks hierarchy in all 3 consumers | **CRITICAL** | `gen-codegraph-probe.ts:7` | Remove `##` heading; use bold `**Codegraph Probe Rules**` or make heading level a parameter |
| 2b | Duplicate "Call /codegraph" in plan | MEDIUM | `plan/SKILL.md.tmpl:236-243` | Remove hardcoded `### 1.1 Call /codegraph` section OR remove the duplicate from CODEGRAPH_PROBE (pick one) |
| 2c | Exit 2 collapsed to "Unavailable" | LOW | `gen-codegraph-probe.ts:12-13` | Add third state: "Stale (use with caution)" matching bin exit 2 |
| 2d | Degrade table missing 4 tools | LOW | `gen-codegraph-probe.ts:20-25` | Add rows for callees, impact(standalone), node, search |
| 3 | Rename residuals | PASS | -- | None needed |

**Call-chain tracing (confirmed)**:
```
Consumer skill (plan/autoplan/implement)
  → calls /codegraph skill (not parax-codegraph.ts directly)
    → /codegraph Step 0: runs parax-codegraph.ts (probe only)
    → /codegraph Step 1-3: uses codegraph MCP tools (explore/search/callers/...)
  → Consumer degrades on "unavailable" return from /codegraph
```
No link in this chain misattributes MCP capabilities to the probe binary.
