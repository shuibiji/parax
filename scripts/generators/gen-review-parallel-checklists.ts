/**
 * @fileoverview 并行清单审查——注入到 review 的清单审查步。
 * 脚本先确定性选清单(scope + 命中率),再按 diff 大小决定顺序/并行跑选中清单,
 * 合并去重,补漏扫一遍(gap sweep),最后把本轮清单命中写入评审记录的 checklists 字段。
 */
export function genReviewParallelChecklists(): string {
  return `### Selection (rules, no script)

**Detect stack and scope** (for precise checklist selection):

\`\`\`bash
# Stack detection
STACK=""
[ -f package.json ] && STACK="\${STACK}node "
{ [ -f requirements.txt ] || [ -f pyproject.toml ]; } && STACK="\${STACK}python "
[ -f Gemfile ] && STACK="\${STACK}ruby "
[ -f go.mod ] && STACK="\${STACK}go "
[ -f Cargo.toml ] && STACK="\${STACK}rust "
echo "STACK: \${STACK:-unknown}"
# Test framework detection
TEST_FW=""
{ [ -f jest.config.ts ] || [ -f jest.config.js ]; } && TEST_FW="\${TEST_FW}jest "
[ -f vitest.config.ts ] && TEST_FW="\${TEST_FW}vitest "
{ [ -f spec/spec_helper.rb ] || [ -f .rspec ]; } && TEST_FW="\${TEST_FW}rspec "
{ [ -f pytest.ini ] || [ -f conftest.py ]; } && TEST_FW="\${TEST_FW}pytest "
[ -f go.mod ] && TEST_FW="\${TEST_FW}go-test "
echo "TEST_FW: \${TEST_FW:-unknown}"
# Scope detection — classify what changed
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-diff-scope.ts <base> 2>/dev/null || true
# Diff scale — computed HERE so selection/run never depend on a later step
DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")
if [ -n "$DIFF_BASE" ] && [ "$DIFF_BASE" != "$(git rev-parse HEAD)" ]; then
  baseResolved=true
  diffLines=$(git diff "$DIFF_BASE" | grep '^[+-]' | grep -v '^[+-]\\{3\\}' | wc -l)
else
  baseResolved=false
  diffLines=0
fi
echo "baseResolved: $baseResolved | diffLines: $diffLines"
\`\`\`

### Select checklists

**Always-on (run on every review with 50+ changed lines):**
1. **Testing** — read \`\${CLAUDE_PLUGIN_ROOT}/skills/code-checklist/references/testing.md\`
2. **Maintainability** — read \`\${CLAUDE_PLUGIN_ROOT}/skills/code-checklist/references/maintainability.md\`

**If \`baseResolved\` is false** (base unresolved — \`diffLines\` is a fake 0): do NOT take the
small-diff path. Scope is unknown, so LOAD all checklists and run parallel defensively (see the
\`baseResolved: false\` branch under Run below). The \`diffLines < 50\` rule does NOT apply here.

**Else if \`diffLines < 50\`** (base resolved — a genuine small diff): Skip all checklists
(unless a checklist is force-flagged on — see Force flags below) — the main reviewer's critical
pass (Step 2.3) covers a small diff inline. Print: "Small diff — running inline; checklists skipped (except any force-flagged on)."
Ledger record for this branch:
- **No checklist runs** (nothing force-flagged) → OMIT the \`checklists\` object entirely
  (Step 4 "omit if none ran"): no per-checklist round happened.
- **A checklist is force-flagged on and DOES run** → the object is present, so record the forced
  one normally (\`dispatched:true\`) and record each checklist skipped for the small diff as
  \`{dispatched:false, reason:"small-diff"}\`.

**Conditional (dispatch if the matching scope signal is true):**
3. **Security** — if SCOPE_AUTH=true, OR if SCOPE_BACKEND=true AND diffLines > 100
4. **Performance** — if SCOPE_BACKEND=true OR SCOPE_FRONTEND=true
5. **Data Migration** — if SCOPE_MIGRATIONS=true
6. **Correctness** — if SCOPE_BACKEND=true OR SCOPE_API=true
7. **API Contract** (\`api-contract\`) — if SCOPE_API=true
8. **Engineering** — always (code structure/patterns review)

### Adaptive gating

Read the ledger to compute per-checklist hit rates (for each checklist, how many past dispatches found at least one finding):
\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read <slug>
\`\`\`

For each checklist that passed scope selection:
- If 0 findings in 10+ dispatches: skip it ("auto-gated").
- **NEVER gate:** security and data-migration — insurance, run even when silent.

**Force flags:** \`--<name>\` force-on, \`--no-<name>\` force-off, \`--all-checklists\` force-all.

Print the selection: "Running N checklists: [names]. Skipped: [names] (scope). Gated: [names] (0 findings in N+ reviews)."

Pass STACK, TEST_FW, and SCOPE_* signals into each subagent's prompt context so it has full awareness of the tech stack and what scope was detected.

### Run LOADed checklists

Each checklist file lives at
\`\${CLAUDE_PLUGIN_ROOT}/skills/code-checklist/references/<name>.md\`
(/implement reads the same baseline at write time). The diff scale
(\`baseResolved\` and \`diffLines\`, computed in the Selection block above)
determines how to run the same LOAD set:

- **\`baseResolved: false\`** → the branch diff is unresolvable (not diverged
  from base), \`diffLines\` is an unreliable \`0\`. Selection already chose
  LOAD-all (scope unknown); run parallel (treat as large diff).
  Warn: "branch not diverged from base — running full parallel review defensively."
- **\`diffLines < 50\`** (base resolved) → checklists were skipped at Selection, so
  normally nothing runs here; any that were force-flagged on run sequential: Read each
  full checklist, check every item against the diff, cite file:line. No subagents.
- **\`diffLines >= 50\`** (base resolved) → parallel: launch all LOADed
  checklist subagents in one message (multiple Agent tool calls, foreground).

  **Subagent configuration:**
  - Use \`subagent_type: "general-purpose"\`
  - Do NOT use \`run_in_background\` — all checklists must complete before merge
  - If any checklist subagent fails or times out, log and continue; partial results beat none.
    Record that checklist as \`{dispatched:false, reason:"error"}\` (NOT \`dispatched:true, findings:0\`) so a failed run is not counted as a real 0-finding dispatch

  Each subagent's prompt:
	  "Load past learnings for this checklist's domain (<checklist-name>):
	  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> <checklist-name> --type pitfall --limit 5\`
	  If learnings found, read and incorporate them — past pitfalls inform what to check.


	  Apply the review checklist below to the diff. Run
	  \`DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null) && git diff "$DIFF_BASE"\`
	  (all commits on this branch), then check the diff against every item.
	  Stack context: STACK. Test framework: TEST_FW.

		  Main reviewer Step 2.3 risk briefing from the critical + informational pass
		  (include the reviewer's observations, high-risk files/flows, or
		  "no findings recorded — apply the full checklist independently"):


	  For each finding output one JSON object per line:
	  \`{\"severity\":\"CRITICAL|INFORMATIONAL\",\"confidence\":N,\"path\":\"file\",\"line\":N,\"category\":\"...\",\"summary\":\"...\",\"fix\":\"...\",\"fingerprint\":\"path:line:category\",\"checklist\":\"<name>\",\"test_stub\":\"<skeleton test code or null>\"}\`
	  Required fields: severity, confidence, path, category, summary, checklist.
	  Optional: line, fix, fingerprint, evidence, test_stub.
	  If you can write a test that would catch this issue, include the skeleton
	  in \`test_stub\` (use the detected test framework TEST_FW — minimal
	  describe/it/test blocks, clear intent). Skip for architectural-only findings.
	  If no findings, output \`NO FINDINGS\` on a single line and nothing else.
	  Output NOTHING else — no preamble, no summary.
  CHECKLIST: {checklist file content}"

  Subagent fails/times out → log and continue; partial results beat none. Record it
  \`{dispatched:false, reason:"error"}\` (see Record hit rates) — never \`dispatched:true, findings:0\`.

### Merge findings

1. Parse each checklist's JSON lines; skip \`NO FINDINGS\` and non-JSON lines.
2. Compute fingerprint: use \`fingerprint\` field, or \`path:line:category\` if absent.
3. Same fingerprint across 2+ checklists → keep highest confidence, tag
   **MULTI-CHECKLIST CONFIRMED ({checklist names})**, confidence +1 (cap 10).
4. Apply confidence calibration gate: 7+ present, 5-6 caveat, 3-4 appendix, 1-2 suppress.

Merged findings enter the Fix-First loop alongside findings from other sources.

### Gap sweep (conditional)

Triggers when \`baseResolved\` is false (diff scale unknown — run one to be safe)
OR \`diffLines > 200\` OR any checklist produces a CRITICAL finding.
Launch one more subagent (foreground): give it the merged findings list + diff.
Ask it to find what the checklists missed (cross-cutting concerns, integration
boundaries, failure modes), output JSON. Tag findings with
\`"source":"gap-sweep"\` — use the \`source\` field, NOT \`checklist\` (that
namespace is reserved for real checklist files). Merge its findings.
No findings → note. Failure → silently skip.

### Compute quality score

Compute this AFTER the gap sweep above, so every finding merged this round is counted
(critical pass + checklists + gap sweep):
\`quality_score = max(0, 10 - (critical_count * 2 + informational_count * 0.5))\`
Cap at 10. Each CRITICAL subtracts 2, each INFORMATIONAL subtracts 0.5. Count the critical
pass, checklists, and gap sweep findings (plus any scope-drift / completion-audit findings
already surfaced). The always-run Adversarial Review comes later and feeds the verdict gate,
not this score. Record this in the review ledger record's \`quality_score\` field.

### Record hit rates (for future runs)

After merging, assemble the \`checklists\` object for this round's ledger record
(written when the review record is appended to {branch}-reviews.jsonl):
- Each LOADed checklist → \`{ "dispatched": true, "findings": N, "critical": N, "informational": N }\`
- Each SKIPped checklist → \`{ "dispatched": false, "reason": "scope" }\` (failed scope selection)
  or \`{ "dispatched": false, "reason": "gated" }\` (auto-gated on 0 findings in 10+ dispatches)
  or \`{ "dispatched": false, "reason": "small-diff" }\` (small diff skipped the step, but another
  checklist was force-flagged on so the object is present — see Select checklists above)
  or \`{ "dispatched": false, "reason": "forced-off" }\` (user disabled it with \`--no-<name>\`
  while other checklists ran)
  or \`{ "dispatched": false, "reason": "error" }\` (dispatched but the subagent failed or timed
  out, so it produced no result). \`dispatched:false\` entries are skips, not dispatches, so none
  of these affect adaptive hit rates — in particular a failed/timed-out run must NOT be logged as
  \`dispatched:true, findings:0\`, which would wrongly count as a real 0-finding dispatch and could
  auto-gate the checklist later.

The next review's selection step derives hit rates from this record — no
separate file.`;
}
