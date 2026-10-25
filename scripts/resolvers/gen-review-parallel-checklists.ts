/**
 * @fileoverview 生成清单选择与并行审查阶段的注入文本
 */

/**
 * 单个领域清单在编写与评审阶段的选择条件
 */
interface ChecklistRule {
    // 对应 references 目录中的文件名
    name: string;
    // 评审派发时展示的清单名称
    display: string;
    // 编写阶段根据计划文件清单判断的适用条件
    write: string;
    // 评审阶段根据范围信号判断的派发条件
    review: string;
}

// 统一维护编写与评审阶段的清单选择规则
const CHECKLIST_SELECTION: ChecklistRule[] = [
    {name: "testing", display: "Testing", write: "always", review: "always"},
    {name: "maintainability", display: "Maintainability", write: "always", review: "always"},
    {name: "engineering", display: "Engineering", write: "always", review: "always"},
    {
        name: "correctness",
        display: "Correctness",
        write: "the plan touches backend code or an API",
        review: "SCOPE_BACKEND=true OR SCOPE_API=true",
    },
    {
        name: "security",
        display: "Security",
        write: "the plan touches auth, frontend, or a backend change expected to exceed 100 lines",
        review: "SCOPE_AUTH=true OR SCOPE_FRONTEND=true OR (SCOPE_BACKEND=true AND diffLines > 100)",
    },
    {
        name: "performance",
        display: "Performance",
        write: "the plan touches backend or frontend",
        review: "SCOPE_BACKEND=true OR SCOPE_FRONTEND=true",
    },
    {
        name: "data-migration",
        display: "Data Migration",
        write: "the plan touches the database",
        review: "SCOPE_MIGRATIONS=true",
    },
    {
        name: "api-contract",
        display: "API Contract",
        write: "the plan touches an API / public interface",
        review: "SCOPE_API=true",
    },
];

/**
 * 生成编写阶段的清单选择表，供 `checklists` 技能的选择阶段消费
 *
 * @returns 注入 `checklists` 技能的清单选择规则文本
 */
export function genChecklistSelection(): string {
    const rows = CHECKLIST_SELECTION
        .map((rule) => (
            `| \`references/${rule.name}.md\` | ${rule.write} | ${rule.review} |`
        ))
        .join("\n");
    return `| Checklist | write-time LOAD (from the plan's file list) | review-time DISPATCH (from the diff scope) |
|-----------|---------------------------------------------|--------------------------------------------|
${rows}

**Review-time dispatch economics — review only, NEVER applied at write time:**

- Small diff (< 50 changed lines): the subagent round is skipped; the main
  critical pass covers it inline. Force flags (\`--<name>\`,
  \`--all-checklists\`) override this — they exist on the review side only.
- Adaptive gate (conditional checklists only — the always-on three never gate):
  a checklist with 0 findings in 10+ dispatches across the project's whole review
  history is skipped. EXCEPTION: security and data-migration are insurance — never gated.
- Diff base unresolvable → LOAD all 8 defensively.

**Write-time never skips a scoped-in checklist.** Undetermined scope, no file
list, or selection impossible → read ALL 8 (safer to over-read than miss a
security/migration rule — and say so).`;
}

/**
 * 消费阶段在注入文本中引用的步骤编号
 */
interface StepRefs {
    inlinePass: string;
    ledger: string;
}

// 按 Skill 名登记对应的步骤编号
const STEP_REFS = new Map<string, StepRefs>([
    ["review", {inlinePass: "Step 2.3", ledger: "Step 4"}],
    ["ship", {inlinePass: "Step 9 item 3", ledger: "Step 9 item 9"}],
]);

/**
 * 生成并行清单审查阶段文本，供 `review` 技能的清单审查和 `ship` 技能的预合并审查消费
 *
 * @param consumer 当前消费技能名，用于选择对应步骤编号
 * @param hostName 目标宿主名，Codex 宿主不生成这一段
 * @returns 与消费技能和宿主匹配的并行清单审查文本
 */
export function genReviewParallelChecklists(
    consumer: string,
    hostName = "claude",
): string {
    const steps = STEP_REFS.get(consumer);
    if (!steps) {
        throw new Error(
            `REVIEW_PARALLEL_CHECKLISTS rendered into unregistered skill "${consumer}" — `
            + `add its step numbers to STEP_REFS in gen-review-parallel-checklists.ts. `
            + `The block cites step numbers, so an unregistered consumer would silently ship `
            + `another skill's.`,
        );
    }
    if (hostName === "codex") {
        return "";
    }
    const executorChecklistRead = "On Claude, the subagent MUST call the `Read` tool on that exact path itself, with no offset or limit, before reviewing; a parent summary or excerpt does not satisfy this step.";
    const parentChecklistRead = `Before any checklist dispatch, the parent review session MUST read every LOADed checklist at its exact path in full. The matching reviewer must independently read the same exact path in full before reviewing, so pass that exact path in the matching dispatch prompt.
On Claude, the parent MUST call the \`Read\` tool on each exact checklist path before dispatch. A Bash/shell read, subagent read, file listing, or existence check does not satisfy this step.
${executorChecklistRead}`;
    const gapChecklistRead = `When the gap sweep activates, the parent review session MUST read its exact checklist path in full itself before dispatch. The matching reviewer must independently read the same exact path in full before reviewing, so pass that exact path in the matching dispatch prompt.
On Claude, the parent MUST call the \`Read\` tool on the exact gap-sweep path before dispatch. A Bash/shell read, subagent read, file listing, or existence check does not satisfy this step.
${executorChecklistRead}`;
    const parallelDispatch = `- **\`diffLines >= 50\`** (base resolved) → parallel: launch all LOADed
  checklist subagents in one message (multiple Agent tool calls, each with \`run_in_background: false\`).

  **Subagent configuration:**
  - Use \`subagent_type: "general-purpose"\`
  - Pass \`run_in_background: false\` on every checklist Agent call — all checklists must complete
    before merge, and omitting the flag does not guarantee a foreground run
  - Each subagent has fresh context — no prior review bias. Do NOT include the
    ${steps.inlinePass} inline-pass findings or any other prior conclusions in the prompt;
    the subagent applies its checklist independently.
  - If any checklist subagent fails or times out, log and continue; partial results beat none.
    Record that checklist as \`{dispatched:false, reason:"error"}\` (NOT \`dispatched:true, findings:0\`) so a failed run is not counted as a real 0-finding dispatch`;
    const gapDispatch = `If activated, launch ONE more subagent via the Agent tool with \`run_in_background: false\`.
It receives:`;
    const alwaysRules = CHECKLIST_SELECTION.filter((rule) => rule.review === "always");
    const conditionalRules = CHECKLIST_SELECTION.filter((rule) => rule.review !== "always");
    const alwaysList = alwaysRules
        .map((rule, index) => (
            `${index + 1}. **${rule.display}** — read \`\${PARAX_ROOT}/skills/checklists/references/${rule.name}.md\``
        ))
        .join("\n");
    const conditionalList = conditionalRules
        .map((rule, index) => (
            `${alwaysRules.length + index + 1}. **${rule.display}** — if ${rule.review}. Read \`\${PARAX_ROOT}/skills/checklists/references/${rule.name}.md\``
        ))
        .join("\n");
    const reviewDiffCommand = `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo ""); if [ -z "$DIFF_BASE" ]; then echo "REVIEW_DIFF_UNRESOLVABLE"; elif ! git diff "$DIFF_BASE"; then echo "REVIEW_DIFF_UNRESOLVABLE"; elif ! git ls-files --others --exclude-standard; then echo "REVIEW_DIFF_UNRESOLVABLE"; fi`;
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
# bun test needs no config file, so key off a bun-shaped test script first, with the
# lockfile as fallback. Without this parax itself detects TEST_FW=unknown and the
# subagent writes a test stub for a framework this repo does not use.
# \`.*\` not \`[^\\n]*\`: grep is line-oriented already, and inside a bracket expression
# ERE reads \`\\n\` as the letter n — excluding "n" is not what this means to say.
{ grep -qE '"test":.*bun test' package.json 2>/dev/null || [ -f bun.lock ] || [ -f bun.lockb ]; } && TEST_FW="\${TEST_FW}bun "
echo "TEST_FW: \${TEST_FW:-unknown}"
# Scope detection — classify what changed
bun \${PARAX_ROOT}/bin/parax-diff-scope.ts <base> 2>/dev/null || true
# Diff scale — computed HERE so selection/run never depend on a later step
DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")
if [ -z "$DIFF_BASE" ]; then
  baseState=unresolvable
  diffLines=0
else
  # git diff against the merge-base includes committed, staged, and unstaged tracked changes.
  # Untracked files need a separate inventory and contribute their full line count.
  _diff=$(git diff "$DIFF_BASE")
  if [ $? -ne 0 ] || ! git ls-files --others --exclude-standard -z >/dev/null; then
    baseState=unresolvable
    diffLines=0
  else
    _has_untracked=no
    _untracked_lines=0
    _untracked_failed=no
    while IFS= read -r -d '' _file; do
      _has_untracked=yes
      _lines=$(awk 'END { print NR + 0 }' < "$_file")
      if [ $? -ne 0 ]; then
        _untracked_failed=yes
        break
      fi
      _untracked_lines=$((_untracked_lines + _lines))
    done < <(git ls-files --others --exclude-standard -z)
    if [ "$_untracked_failed" = yes ]; then
      baseState=unresolvable
      diffLines=0
    else
      _tracked_lines=$(printf '%s\\n' "$_diff" | awk '/^diff / { in_hunk = 0 } /^@@ / { in_hunk = 1; next } in_hunk && /^[+-]/ { count++ } END { print count + 0 }')
      diffLines=$((_tracked_lines + _untracked_lines))
      if [ -z "$_diff" ] && [ "$_has_untracked" = no ]; then
        baseState=no-diff
      elif [ "$DIFF_BASE" = "$(git rev-parse HEAD)" ]; then
        baseState=worktree-only
      else
        baseState=resolved
      fi
    fi
  fi
fi
echo "baseState: $baseState | diffLines: $diffLines"
\`\`\`

### Select checklists

**Always-on (run on every review with 50+ changed lines):**
${alwaysList}

**If \`baseState\` is \`unresolvable\`** (merge-base or effective diff read failed — scope
unknown, \`diffLines\` is a fake 0): do NOT take the small-diff path. LOAD all eight checklists and the
simplification material, and run
parallel defensively (see
the \`unresolvable\` branch under Run below). The \`diffLines < 50\` rule does NOT apply here.

**If \`baseState\` is \`no-diff\`** (branch and worktree have no effective diff):
dispatch NOTHING (force flags included) and OMIT the \`checklists\` object.

**If \`baseState\` is \`worktree-only\`**: staged, unstaged, or untracked changes are the
implementation under review. Apply the same size, scope, force, and dispatch rules as a resolved
branch diff.

**Else if \`diffLines < 50\`** (base resolved — a genuine small diff): Skip all checklists
(unless a checklist is force-flagged on — see Force flags below) — the main critical
pass (${steps.inlinePass}) covers a small diff inline. Print: "Small diff — running inline; checklists skipped (except any force-flagged on)."
Ledger record for this branch:
- **No checklist runs** (nothing force-flagged) → OMIT the \`checklists\` object entirely
  (${steps.ledger} "omit if none ran"): no per-checklist round happened.
- **A checklist is force-flagged on and DOES run** → the object is present, so record the forced
  one normally (\`dispatched:true\`) and record each checklist skipped for the small diff as
  \`{dispatched:false, reason:"small-diff"}\`.

**Conditional (dispatch if the matching scope signal is true):**
${conditionalList}

**Simplification (review only, advisory):**
${CHECKLIST_SELECTION.length + 1}. **Simplification** — if the scale is known (\`baseState\` is \`resolved\` or \`worktree-only\`)
and \`diffLines > 100\`. Read \`\${PARAX_ROOT}/skills/checklists/references/simplification.md\`. It looks only for
structure the request did not need; see Simplification advice below. Write-time selection never loads it.

### Adaptive gating

Read per-checklist hit rates across the whole project's review history (all branches,
not just this one — a single branch never accumulates enough dispatches to judge):

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-checklist-stats.ts
\`\`\`

The command prints one line per checklist with its dispatch count, finding count, hit
rate, and a tag. Apply the tags to the **conditional** checklists and simplification that passed
scope selection (the always-on three are never gated — they run every round):

- Tagged \`[GATE_CANDIDATE]\` (0 findings in 10+ dispatches) → skip it.
  Print: "[name] auto-gated (0 findings in N reviews)."
- Tagged \`[NEVER_GATE]\` → always dispatch regardless of hit rate. Security and
  data-migration are insurance checklists — they run even when silent.

**Force flags:** \`--<name>\` (including \`--simplification\`) or \`--all-checklists\` force-include a checklist regardless
of scope selection and gating. Apply them as the LAST selection step. A force-flagged
checklist also runs when the small-diff rule skipped the round (it runs sequential there
— see Run). Exception: \`no-diff\` — an empty effective diff has nothing to check, so nothing
can be forced against it.

Print the selection: "Running N checklists: [names]. Skipped: [names] (scope). Gated: [names] (0 findings in N+ reviews)."

Pass STACK, TEST_FW, and SCOPE_* signals into each subagent's prompt context so it has full awareness of the tech stack and what scope was detected. Also pass \`baseState\` and \`DIFF_BASE\` so it receives the exact review state.

### Run LOADed checklists

Each checklist file lives at
\`\${PARAX_ROOT}/skills/checklists/references/<name>.md\`
(/implement reads the same baseline at write time). The diff scale
(\`baseState\` and \`diffLines\`, computed in the Selection block above)
determines how to run the same LOAD set:

${parentChecklistRead}

- **\`baseState: unresolvable\`** → merge-base or effective diff read failed, so
  \`diffLines\` is an unreliable \`0\`. Selection already chose LOAD-all (scope unknown);
  run parallel (treat as large diff), including simplification.
  Warn: "effective review diff unresolvable — running full parallel review defensively."
- **\`baseState: no-diff\`** → nothing runs because branch and worktree have no
  effective diff.
- **\`baseState: worktree-only\`** → use the normal \`diffLines\` threshold below;
  uncommitted implementation changes are not a skip condition.
- **\`diffLines < 50\`** (base resolved) → checklists were skipped at Selection, so
  normally nothing runs here; any that were force-flagged on run sequential: Read each
  full checklist, check every item against the diff, cite file:line. No subagents.
${parallelDispatch}

  Each subagent's prompt:
	  "Load past learnings for this checklist's domain (<checklist-name>):
	  \`bun \${PARAX_ROOT}/bin/parax-learning.ts search --type pitfall --query "<checklist-name>" --limit 5\`
	  The command must exit zero before any returned record is used. On a non-zero exit,
	  STOP this checklist and output one CRITICAL \`review-integrity\` finding naming the
	  learning parser error. Malformed or partial learning rows must not influence checklist selection
	  or the review result. If valid learnings are found, read and incorporate them — past pitfalls
	  inform what to check.


	  Review state: {baseState}. Diff base: {DIFF_BASE}.
	  Apply the review checklist at the exact path below to the diff. Before reviewing,
	  ${executorChecklistRead}
	  Run \`${reviewDiffCommand}\`.
	  If the review state is \`unresolvable\` or the command printed
	  \`REVIEW_DIFF_UNRESOLVABLE\`, output exactly one line —
	  \`{"severity":"CRITICAL","confidence":10,"path":"<repo>","category":"review-integrity","summary":"effective review diff unresolvable — this checklist could not read the complete review target","checklist":"<name>"}\`
	  — and nothing else. Never report NO FINDINGS off a diff you could not obtain.
	  Otherwise check the diff against every item. The diff includes committed, staged, and
	  unstaged tracked changes. Read every file listed by \`git ls-files --others
	  --exclude-standard\` in full so untracked implementation is not omitted. If any listed
	  file cannot be read in full, treat that as a review-integrity failure, output the same
	  one-line CRITICAL shape, and do not report NO FINDINGS.
	  Stack context: {STACK}. Test framework: {TEST_FW}.
	  Scope signals: {paste the SCOPE_*=true|false lines printed by the Selection step, verbatim}.

	  When this checklist is \`simplification\`, report only structure the request did not need: an
	  abstraction with one implementation, an extra wrapper, configuration nobody sets, a hand-written
	  copy of a standard library or platform capability, or code that can be shortened without changing
	  behavior. Name the exact location, what can be removed and what replaces it; name the real
	  standard library function or platform capability. Categories: \`delete\` (dead code, unused
	  extension points or speculative features that need no replacement), \`stdlib\`, \`native\`,
	  \`speculative\` (a one-implementation abstraction, configuration nobody sets, or a layer with one
	  caller), \`shrink\` (the same behavior in at least five fewer lines; show the shorter form). Keep
	  tests, error paths, boundary handling, input validation, security measures and accessibility
	  guarantees; necessary smoke tests, self-checks and explicitly required structure are not
	  deletion targets. Harmless duplication that helps reading, pure style unification and anything
	  this diff already resolved follow the existing suppressions. This checklist is advisory only:
	  it reports structure suggestions, never defects; functional, security, compatibility and data
	  defects belong to the other checklists. Output NO FINDINGS when there is no suggestion. Output
	  each suggestion as one JSON line:
	  \`{\\"severity\\":\\"INFORMATIONAL\\",\\"confidence\\":N,\\"path\\":\\"file\\",\\"line\\":N,\\"category\\":\\"delete|stdlib|native|speculative|shrink\\",\\"summary\\":\\"...\\",\\"fix\\":\\"...\\",\\"lines_removable\\":N,\\"advisory\\":true,\\"checklist\\":\\"simplification\\"}\`
	  Required fields: severity (always INFORMATIONAL), confidence, path, category, summary,
	  advisory (always true), checklist (always simplification). Optional: line, fix,
	  fingerprint, evidence, lines_removable (the expected net lines removed if adopted, not a
	  change already made).

	  For every other checklist, output each finding as one JSON object per line:
	  \`{\\"severity\\":\\"CRITICAL|INFORMATIONAL\\",\\"confidence\\":N,\\"path\\":\\"file\\",\\"line\\":N,\\"category\\":\\"...\\",\\"summary\\":\\"...\\",\\"fix\\":\\"...\\",\\"fingerprint\\":\\"path:line:category\\",\\"checklist\\":\\"<name>\\",\\"test_stub\\":\\"<skeleton test code>\\"}\`
	  Required fields: severity, confidence, path, category, summary, checklist.
	  Optional: line, fix, fingerprint, evidence, test_stub.
	  If you can write a test that would catch this issue, include the skeleton
	  in \`test_stub\` (use the detected test framework TEST_FW — minimal
	  describe/it/test blocks, clear intent). OMIT the \`test_stub\` field entirely
	  for architectural or design-only findings — do NOT emit it with a null or
	  empty value (reclassification keys on the field being PRESENT).
	  If no findings, output \`NO FINDINGS\` on a single line and nothing else.
	  Output NOTHING else — no preamble, no summary.
  CHECKLIST PATH: {exact absolute checklist path read by parent}"

  Subagent fails/times out → log and continue; partial results beat none. Record it
  \`{dispatched:false, reason:"error"}\` (see Record hit rates) — never \`dispatched:true, findings:0\`.
  A checklist that returned the one-line review-integrity failure also did not complete: keep that
  CRITICAL finding in the report and record the checklist as \`{dispatched:false, reason:"error"}\`.

### Merge findings

1. Parse each checklist's JSON lines; skip \`NO FINDINGS\` and non-JSON lines.
2. Compute each finding's fingerprint — the cross-review dedup step reads these back
   next round, so both ends must use the SAME rule:
   - If the \`fingerprint\` field is present, use it as-is.
   - Otherwise: \`path:line:category\` when \`line\` is present, or \`path:category\`
     when it is not (\`line\` is an optional field — a finding without one still needs
     a stable fingerprint).
3. Merge findings that share a fingerprint into one, keeping the highest confidence. When the merged
   finding came from 2+ different checklists, tag **MULTI-CHECKLIST CONFIRMED ({checklist names})** and
   add 1 to its confidence (cap 10). Keep each finding's
   \`advisory\` attribute: merging never turns a real defect into a suggestion, and never counts a
   simplification suggestion as a normal finding.
4. Apply the confidence calibration: 9-10 and 7-8 show normally, 5-6 show with a caveat, 3-4 go to
   the appendix only, and 1-2 are reported only when the severity would be P0.

**Output the merged findings** before they enter Fix-First:

\`\`\`
CHECKLIST REVIEW: N findings (X critical, Y informational) from Z checklists

[For each normal finding, in order: CRITICAL first, then INFORMATIONAL, sorted by confidence descending;
 simplification suggestions last, each labeled [ADVISORY] in place of the severity]
[SEVERITY] (confidence: N/10, checklist: name) path:line — summary
  Fix: recommended fix
  [If MULTI-CHECKLIST CONFIRMED: show the confirming checklists]

Quality Score: X/10
\`\`\`

N, X, Y and the quality score count only normal (non-advisory) findings. After the score line:
- simplification completed with suggestions → sum their actual \`lines_removable\` values and print
  \`net: -N lines possible\`;
- simplification completed with no suggestions → print \`Simplification: lean already — nothing to cut.\`;
- simplification not selected, or failed (including a review-integrity failure) → print neither line.
Suggestions and their expected line counts never mean the code was changed.

Merged findings then enter the Fix-First loop alongside findings from other sources.
The Fix-First heuristic applies identically — checklist findings follow the same
AUTO-FIX vs ASK classification — except simplification suggestions, which are always ASK: even a
mechanical one waits for the user's decision; an approved one is changed and verified within the
caller's permissions; an unanswered one stays undecided and is never recorded as fixed or skipped.

### Compute quality score

Compute this at merge time, from THIS checklist round's merged non-advisory findings ONLY.
The critical pass, gap sweep, scope-drift, completion-audit, and adversarial
review are separate sources — they feed Fix-First and the verdict gate, never
this score:
\`quality_score = max(0, 10 - (critical_count * 2 + informational_count * 0.5))\`
Cap at 10. Each CRITICAL subtracts 2, each INFORMATIONAL subtracts 0.5.
**No checklist round ran** (small diff with nothing force-flagged,
\`no-diff\`, or nothing selected) → \`quality_score = 10.0\`.
Record this in the review ledger record's \`quality_score\` field.

### Gap sweep (conditional)

**Activation:** \`diffLines > 200\` OR any checklist produced a CRITICAL finding
OR \`baseState\` is \`unresolvable\`.

That last one is not an extra trigger — it is the fake-zero guard every \`diffLines\` rule in
this file needs. When the merge-base or effective diff read failed, \`diffLines\` is set to a
fake \`0\` (see the Selection block), so \`0 > 200\` is false and the sweep would never fire —
precisely when the scope is unknown and Selection has already decided to LOAD everything
defensively. The \`diffLines < 50\` rule is disabled in that state for the same reason.

${gapDispatch}
${gapChecklistRead}
1. The gap-sweep checklist at \`\${PARAX_ROOT}/skills/checklists/references/gap-sweep.md\`
   — read the file, pass its exact absolute path, and require the gap reviewer to read it in full.
2. The merged normal findings and simplification suggestions from the step above, each with its
   \`advisory\` attribute (so it knows what was already caught).
3. The diff command.

Prompt: "The code has already been reviewed by N checklists
which found the following issues: {merged findings summary}. Your job is to find what they
MISSED. Review state: {baseState}. Diff base: {DIFF_BASE}. Before reviewing,
${executorChecklistRead}
Run \`${reviewDiffCommand}\`.
If the review state is \`unresolvable\` or the command printed
\`REVIEW_DIFF_UNRESOLVABLE\`, report one CRITICAL finding
(\`"category":"review-integrity"\`, \`"checklist":"gap-sweep"\`) and do NOT report NO FINDINGS
off a diff you could not obtain. Otherwise the diff includes committed, staged, and unstaged
tracked changes; Read every file listed by \`git ls-files --others --exclude-standard\` in full.
If any listed file cannot be read in full, treat that as a review-integrity failure, report the
same one-line CRITICAL shape, and do not report NO FINDINGS. Then look for gaps. Focus on
cross-cutting concerns, integration boundary issues, and failure modes that the per-domain
checklists don't cover.

Output findings as JSON objects, one per line — **the same schema the checklist subagents
use**:
\`{\\"severity\\":\\"CRITICAL|INFORMATIONAL\\",\\"confidence\\":N,\\"path\\":\\"file\\",\\"line\\":N,\\"category\\":\\"...\\",\\"summary\\":\\"...\\",\\"fix\\":\\"...\\",\\"fingerprint\\":\\"path:line:category\\",\\"checklist\\":\\"gap-sweep\\"}\`
Required fields: severity, confidence, path, category, summary, checklist.
Optional: line, fix, fingerprint, evidence, test_stub.
If no findings, output \`NO FINDINGS\` on a single line and nothing else.

CHECKLIST PATH: {exact absolute gap-sweep path read by parent}"

Merge its findings into the findings list before Fix-First, using the same fingerprint
and confidence rules as the checklist round. Gap-sweep findings are tagged
\`"checklist":"gap-sweep"\`.

If the completed gap sweep returns NO FINDINGS, note: "Gap sweep: no additional issues found."
If the subagent fails or times out, report the failure, record the gap sweep as
\`{dispatched:false, reason:"error"}\`, and continue; a failed sweep is never a successful NO FINDINGS.

### Record hit rates (for future runs)

After merging, assemble the \`checklists\` object for this round's ledger record
(written when the review record is appended to {branch}-reviews.jsonl). Include the
gap sweep as an entry when it ran — it is dispatched and produces findings like any
other checklist, and its hit rate belongs in the same history:
- Each LOADed checklist (and the gap sweep when it ran) →
  \`{ "dispatched": true, "findings": N, "critical": N, "informational": N }\`
- Each SKIPped checklist → \`{ "dispatched": false, "reason": "scope" }\` (failed scope selection)
  or \`{ "dispatched": false, "reason": "gated" }\` (auto-gated on 0 findings in 10+ dispatches)
  or \`{ "dispatched": false, "reason": "small-diff" }\` (small diff skipped the step, but another
  checklist was force-flagged on so the object is present — see Select checklists above)
  or \`{ "dispatched": false, "reason": "error" }\` (dispatched but the subagent failed or timed
  out, or returned only the review-integrity failure, so it produced no review result). \`dispatched:false\` entries are skips, not dispatches, so none
  of these affect adaptive hit rates — in particular a failed/timed-out run must NOT be logged as
  \`dispatched:true, findings:0\`, which would wrongly count as a real 0-finding dispatch and could
  auto-gate the checklist later.
- Gap sweep did NOT trigger → omit it from the object entirely (not applicable, not a skip).
- Simplification counts like any other completed checklist: \`findings\` is every suggestion it returned
  this round, each counted as informational. Suggestions do not affect the quality score, but they are
  real hits: zero findings are recorded as zero, never skipped.

\`advisory\` and \`lines_removable\` belong to this round's results only; the formal ledger keeps its
existing fields. When the record's \`findings\` hold actual dispositions, follow the existing action,
fingerprint, file, file_sha and confidence rules; an undecided suggestion is not recorded as handled.

\`bin/parax-checklist-stats.ts\` reads these records across every branch to derive the
hit rates the next review's gating step applies — no separate stats file.`;
}
