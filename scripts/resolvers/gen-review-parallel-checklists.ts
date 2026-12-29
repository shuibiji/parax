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

- Small diff (< 50 changed lines): the main critical pass covers it inline. Run forced domain
  checklists (\`--<name>\`, \`--all-checklists\`) sequentially, not in parallel. A CRITICAL finding
  can still trigger the gap sweep. Force flags apply only at review time.
- Adaptive gate (conditional checklists only — the always-on three never gate):
  a checklist with 0 findings in 10+ dispatches across the project's whole review
  history is skipped. EXCEPTION: security and data-migration are insurance — never gated.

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
    ["ship", {inlinePass: "Step 9 item 4", ledger: "Step 9 item 10"}],
]);

/**
 * 生成并行清单审查阶段文本，供 `review` 技能的清单审查和 `ship` 技能的预合并审查消费
 *
 * @param consumer 当前消费技能名，用于选择对应步骤编号
 * @param hostName 用于选择派发方式的宿主名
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
    const codex = hostName === "codex";
    const agy = hostName === "agy";
    let parallelDispatch: string;
    let gapDispatch: string;
    let readFiles: string;
    if (agy) {
        parallelDispatch = `**Parallel dispatch.** With nonempty \`REPO_ROOT\` and \`DIFF_BASE\`, call \`invoke_subagent\` for each selected checklist with readable material if the line count is unknown or \`diffLines >= 50\`. Launch the whole batch before waiting. Send each reviewer the complete prompt and its result format in a fresh context without ${steps.inlinePass} findings or other reviewers' conclusions. Save each returned subagent ID with its checklist.

Honor user requests to pause, stop or change the review first. On \`send_message\` or an event wake-up, match the subagent ID and collect only its terminal result, regardless of arrival order. Progress, a wait timeout or an unrelated message leaves the task open. Wait for the same task without polling or dispatching a replacement.
If dispatch creates no task, or the task itself fails, times out, is cancelled or ends without a usable final answer, report the actual cause and record that checklist as \`{dispatched:false, reason:"error"}\`. Keep any valid findings. Merge only after every task has finished or its failure has been recorded.`;
        gapDispatch = `If activated, call \`invoke_subagent\` once with the gap prompt below in a fresh context. Save the returned subagent ID for \`gap-sweep\`. Collect its result using the rules under **Parallel dispatch**.

Include the following in the message:`;
        readFiles = "On success, use `read_file` to read every file in the final JSON path list in full, relative to REPO_ROOT. Return only the requested results; leave edits and tests to the parent.";
    } else if (codex) {
        parallelDispatch = `**Parallel dispatch.** With nonempty \`REPO_ROOT\` and \`DIFF_BASE\`, call \`spawn_agent\` for every selected checklist whose material was read successfully if the line count is unknown or \`diffLines >= 50\`. Launch the whole batch before waiting. Set \`fork_turns: "none"\` and pass the complete prompt below as \`message\`, including the result format for that checklist. Leave out the ${steps.inlinePass} findings and other reviewers' conclusions.
Give each checklist a distinct \`task_name\`, such as \`checklist_testing\` or \`checklist_data_migration\`. Save the returned canonical \`task_name\` with the checklist name.

Handle user input first: honor requests to pause, stop or change the review. Otherwise, collect any \`FINAL_ANSWER\` notifications that have already arrived. Match each \`Sender\` to the returned canonical \`task_name\` and use its \`Payload\` as that checklist's result, regardless of arrival order.
For tasks still active, use \`wait_agent\` with \`timeout_ms: 300000\`. A wait timeout, a status summary, an ordinary \`MESSAGE\` or an unrelated update leaves the task open. Keep waiting for the same task without busy-polling or starting a replacement.
If dispatch creates no task, or the task itself fails, times out, is cancelled or ends without a usable final answer, report the actual cause and record that checklist as \`{dispatched:false, reason:"error"}\`. Keep any valid findings. Merge only after every task has finished or its failure has been recorded.`;
        gapDispatch = `If activated, call \`spawn_agent\` once with \`task_name: "checklist_gap_sweep"\` and \`fork_turns: "none"\`. Pass the gap prompt below as \`message\` and save the returned canonical \`task_name\` for \`gap-sweep\`.

Collect its result using the rules under **Parallel dispatch**.

Include the following in the message:`;
        readFiles = "Review the current diff and any necessary source files read-only. Return only findings and recommendations; the parent handles edits and test execution within its existing authorization. On success, use the available read-only file tools or shell to read every file in the final JSON path list in full, relative to REPO_ROOT.";
    } else {
        parallelDispatch = `**Parallel dispatch.** With nonempty \`REPO_ROOT\` and \`DIFF_BASE\`, launch all selected checklist reviewers in one message if the line count is unknown or \`diffLines >= 50\` (multiple Agent tool calls, each with \`run_in_background: false\`).

  **Subagent configuration:**
  - Use \`subagent_type: "general-purpose"\`
  - Pass \`run_in_background: false\` on every checklist Agent call — all checklists must complete
    before merge, and omitting the flag does not guarantee a foreground run
  - Each subagent has fresh context — no prior review bias. Do NOT include the
    ${steps.inlinePass} inline-pass findings or any other prior conclusions in the prompt;
    the subagent applies its checklist independently.
  - If any checklist subagent fails or times out, log and continue; partial results beat none.
    Record that checklist as \`{dispatched:false, reason:"error"}\` (NOT \`dispatched:true, findings:0\`) so a failed run is not counted as a real 0-finding dispatch`;
        gapDispatch = `If activated, launch ONE more subagent via the Agent tool with \`run_in_background: false\`.
It receives:`;
        readFiles = "On success, Read every file listed by the final JSON path list in full, relative to REPO_ROOT.";
    }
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
    const reviewDiffCommand = `Authorized paths: {exact read scope}. For a restricted target, use only the authorized patch and untracked inventory from the parent, read only permitted paths, and omit the repository-wide block below. Report any unreadable part of the authorized target under the same failure rule.
For a repository-wide target: ${agy ? "Use `run_command` for this read-only check. " : ""}Pass the selected REPO_ROOT and DIFF_BASE to this shell as variables, then run:

\`\`\`bash
set -o pipefail
if [ -z "$REPO_ROOT" ] || [ -z "$DIFF_BASE" ]; then
  echo "REVIEW_DIFF_UNRESOLVABLE"
  echo "REPO_ROOT and DIFF_BASE must both be nonempty" >&2
  exit 1
else
  cd -- "$REPO_ROOT" &&
    git diff --no-color --no-ext-diff "$DIFF_BASE" -- &&
    git ls-files --others --exclude-standard -z | bun -e 'console.log(JSON.stringify((await Bun.stdin.text()).split("\\0").slice(0, -1)))' || {
      rc=$?
      echo "REVIEW_DIFF_UNRESOLVABLE"
      exit "$rc"
    }
fi
\`\`\`
${readFiles} For an untracked symlink, read its link text, not the target.
If the command prints \`REVIEW_DIFF_UNRESOLVABLE\` or a listed file cannot be read in full, return exactly one CRITICAL JSON finding and stop this check. Use confidence 10, category \`review-integrity\`, and this checklist's name. Put the failing file or repository in \`path\`, what failed in \`summary\`, and the actual diagnostic and any known exit status in \`evidence\`. If REPO_ROOT or DIFF_BASE is empty, report the missing input and include any diagnostic supplied with the review state. Do not report NO FINDINGS for an unreadable target.`;
    return `### Selection (rules, no script)

**Detect stack and scope.** Run this block only for a repository-wide target. For a restricted review, reuse the parent's base and authorized tracked and untracked evidence for scope and size. Leave unavailable signals unknown, apply the failed-count rule if needed, and identify excluded paths as unreviewed. Pass the exact limits and scoped evidence to every reviewer, including the gap sweep. All references to the full diff below mean the full authorized target.

Use the same merge base for scope detection, line counts and the checklist diff. If the caller has already reported DIFF_BASE for this target, pass that exact value into this shell, even if it is empty, and keep its diagnostic. Otherwise, leave DIFF_BASE unset and pass the detected baseline branch as BASE_BRANCH:

\`\`\`bash
if ! REPO_ROOT=$(git rev-parse --show-toplevel) || ! cd -- "$REPO_ROOT"; then
  printf 'REPO_ROOT: \\nDIFF_BASE: \\nbaseState: unresolvable | diffLines: 0\\n'
  exit 0
fi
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
if [ -f package.json ] && bun -e '
  const script = (await Bun.file("package.json").json()).scripts?.test;
  const words = typeof script === "string"
    ? script.replace(/\\\\ |"[^"]*"|\\x27[^\\x27]*\\x27|(?<=^|[\\s;&|()<>])#.*/g, "_")
    : "";
  const bunTest = /(?:^|[;&|])\\s*(?:\\(\\s*)?(?:[A-Za-z_]\\w*=[^\\s;&|]*\\s+)*bun[ \\t]+test(?:[\\s;&|<>)]|$)/m;
  process.exit(bunTest.test(words) ? 0 : 1);
'; then
  TEST_FW="\${TEST_FW}bun "
fi
echo "TEST_FW: \${TEST_FW:-unknown}"
# Scope detection and line counts use the same base
if [ -z "\${DIFF_BASE+x}" ]; then
  DIFF_BASE=$(git merge-base "refs/remotes/origin/$BASE_BRANCH" HEAD 2>/dev/null || git merge-base "refs/heads/$BASE_BRANCH" HEAD)
fi
if [ -z "$DIFF_BASE" ]; then
  baseState=unresolvable
  diffLines=0
else
  if _scope=$(bun "\${PARAX_ROOT}/bin/parax-diff-scope.ts" "$DIFF_BASE"); then
    printf '%s\\n' "$_scope"
  else
    echo "Scope signals unavailable for this round." >&2
  fi
  # git diff against the merge-base includes committed, staged, and unstaged tracked changes.
  # Untracked files need a separate inventory and contribute their full line count.
  _diff=$(git diff --no-color --no-ext-diff --numstat "$DIFF_BASE" --)
  if [ $? -ne 0 ]; then
    baseState=unresolvable
    diffLines=0
  else
    _has_untracked=no
    _untracked_lines=0
    _count_failed=yes
    while IFS= read -r -d '' _file; do
      if [ -z "$_file" ]; then
        _count_failed=no
        break
      fi
      _has_untracked=yes
      if [ -L "$_file" ]; then
        _lines=$(set -o pipefail; readlink -n "./$_file" | awk 'END { print NR + 0 }')
      else
        _lines=$(awk 'END { print NR + 0 }' < "$_file")
      fi
      if [ $? -ne 0 ]; then
        break
      fi
      _untracked_lines=$((_untracked_lines + _lines))
    done < <(git ls-files --others --exclude-standard -z && printf '\\0')
    _tracked_lines=0
    if [ "$_count_failed" = no ] && [ -n "$_diff" ]; then
      _tracked_lines=$(awk -F '\\t' '{ count += $1 + $2 } END { print count + 0 }' <<< "$_diff") || _count_failed=yes
    fi
    if [ "$_count_failed" = yes ]; then
      baseState=unresolvable
      diffLines=0
    else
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
printf 'REPO_ROOT: %s\\nDIFF_BASE: %s\\n' "$REPO_ROOT" "$DIFF_BASE"
echo "baseState: $baseState | diffLines: $diffLines"
\`\`\`

### Select checklists

**If \`baseState\` is \`unresolvable\`**, keep the original selection diagnostic:
- If \`REPO_ROOT\` or \`DIFF_BASE\` is empty, the parent reports one CRITICAL \`review-integrity\` finding identifying the missing input, with the actual diagnostic and any known exit status in its evidence. Record all eight domain checklists and simplification as \`{dispatched:false, reason:"error"}\`. Do not read checklist material, query learnings, dispatch tasks or activate the gap sweep. Keep the failure for the verdict.
- If both values are present, only the line count failed. LOAD all eight checklists and the simplification material, then run them in parallel. A failed size estimate does not establish that the review target is unreadable.

**Always-on (run on every review with 50+ changed lines):**
${alwaysList}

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
  in ${steps.ledger} only if no checklist was attempted and no error occurred.
- If any checklists are forced on, include \`checklists\`. Record each forced check that completed successfully as \`dispatched:true\`, each failed check as \`{dispatched:false, reason:"error"}\`, and checks skipped for the small diff as \`{dispatched:false, reason:"small-diff"}\`. Use the actual counts for completed checks as described under **Record hit rates**.

**Conditional (dispatch if the matching scope signal is true):**
${conditionalList}

**Simplification (review only, advisory):**
${CHECKLIST_SELECTION.length + 1}. **Simplification** — if the scale is known (\`baseState\` is \`resolved\` or \`worktree-only\`)
and \`diffLines > 100\`. Read \`\${PARAX_ROOT}/skills/checklists/references/simplification.md\`. It looks only for
structure the request did not need; follow that file and the simplification output, display and ASK rules below. Write-time selection never loads it.

### Adaptive gating

Skip this lookup if there is no in-scope checklist that history could remove. Small diffs, forced selections, the three always-on checklists and the two gate exemptions do not need it. For a resolved or worktree-only diff with an eligible candidate, read the project's per-checklist hit rates across all branches:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-checklist-stats.ts"
\`\`\`

If the stats command fails, report its diagnostic and skip historical gating for this run. Keep scope, size, and force decisions. A successful empty history needs no notice.

The command prints one line per checklist with its dispatch count, finding count, hit
rate, and a tag. Apply tags only to in-scope conditional checklists, including simplification,
that the user did not force on:

- Tagged \`[GATE_CANDIDATE]\` (0 findings in 10+ dispatches) → skip it.
  Print: "[name] auto-gated (0 findings in N reviews)."
- Tagged \`[NEVER_GATE]\` → always dispatch regardless of hit rate. Security and
  data-migration are insurance checklists — they run even when silent.

**Force flags:** \`--<name>\` (including \`--simplification\`) or \`--all-checklists\` force-include a checklist regardless
of scope selection and gating. Apply them as the LAST selection step. A force-flagged
checklist also runs when the small-diff rule skipped the round (it runs sequential there
— see Run). Exception: \`no-diff\` — an empty effective diff has nothing to check, so nothing
can be forced against it.

Print the selection: "Running N checklists: [names]. Skipped: [names] (scope). Gated: [names] (0 findings in N+ reviews)." For a small diff, use "Skipped: [names] (small-diff)" and omit the gated list.

If the scope command failed, do not use partial signals or treat them as false. Keep the always-on, size-based, and forced selections under the rules above; scope-based selection uses only known signals.

Pass STACK, TEST_FW, and SCOPE_* signals into each subagent's prompt context so it has full awareness of the tech stack and what scope was detected. Also pass \`REPO_ROOT\`, \`baseState\`, and \`DIFF_BASE\` so it receives the exact review state.

### Run LOADed checklists

Each checklist file lives at
\`\${PARAX_ROOT}/skills/checklists/references/<name>.md\`
(/parax-implement reads the same baseline at write time). The diff scale
(\`baseState\` and \`diffLines\`, computed in the Selection block above)
determines how to run the same LOAD set:

For parallel dispatch, the parent reads each selected checklist in full and includes its full text in the matching reviewer's prompt.
If the parent cannot read a selected checklist, report the read error and record that checklist as \`{dispatched:false, reason:"error"}\`. Skip it and continue with the remaining checklists. The caller's rule for its required core checklist and review target still applies.

For each checklist selected for parallel dispatch, the parent first runs:
\`bun "\${PARAX_ROOT}/bin/parax-learning.ts" search --type pitfall --query "<checklist-name>" --limit 5\`.
Pass only valid records from a successful lookup to that checklist. If none are found, continue silently.
On a failed lookup, report the actual error, discard the partial output, and dispatch the checklist without learnings.

- **\`baseState: unresolvable\`** → follow the missing-input or failed-count rule under Select checklists. For a failed count with both inputs present, pass the diagnostic to the reviewers.
- **\`baseState: no-diff\`** → nothing runs because branch and worktree have no
  effective diff.
- **\`baseState: worktree-only\`** → use the normal \`diffLines\` threshold below;
  uncommitted implementation changes are not a skip condition.
- **\`diffLines < 50\`** (base resolved) → checklists were skipped at Selection, so
  normally nothing runs here; any that were force-flagged on run sequentially in the main review.
  Use the tracked patch from DIFF_BASE in REPO_ROOT and the full contents of untracked files (link text for symlinks).
  Reuse what the main review has already read for this target. For anything missing, follow the corresponding target-read instructions in the reviewer prompt below.
  If the target is unreadable, report the same CRITICAL \`review-integrity\` finding and mark each affected check as \`error\`. Keep the original diagnostic.
  Read each selected checklist in full and apply it to that target. Give the path for each finding and include the line number when available. Use the matching result format below: one JSON object per finding or suggestion, or just \`NO FINDINGS\` if the check succeeds with none. Use the material-read error rule above and send completed results through the same merge and ledger. No subagents.

${parallelDispatch}

  Each subagent's prompt: send the shared text below, then append one result format. Use the simplification format for that checklist and the ordinary findings format for all others.
  "Domain learnings: {valid records supplied by the parent, if any}.
  Review state: {baseState}. Repository root: {REPO_ROOT}. Diff base: {DIFF_BASE}. Selection diagnostic: {actual diagnostic, if any}.
  Apply the full checklist below to the diff.
  ${reviewDiffCommand}
  With a readable target, apply every checklist item to the full diff, including the untracked contents.
  Stack context: {STACK}. Test framework: {TEST_FW}.
  Scope signals: {paste the SCOPE_*=true|false lines printed by the Selection step, verbatim}.

  Output nothing except the requested result.
  CHECKLIST:
  {full checklist text}"

  **Simplification result format:** Follow the Output section of the supplied \`simplification.md\` checklist.

  **Ordinary findings format:**
  Use severity CRITICAL or INFORMATIONAL and output each finding as one JSON object per line. Example:
  \`{"severity":"INFORMATIONAL","confidence":8,"path":"src/report.ts","line":24,"category":"correctness","summary":"An empty report counts as one row.","fix":"Return zero for an empty report.","checklist":"correctness","test_stub":"expect(rowCount([])).toBe(0)"}\`
  Required fields: severity, confidence, path, category, summary, checklist.
  Optional: line, fix, evidence, test_stub.
  If you can write a test that would catch this issue, include the skeleton
  in \`test_stub\` (use the detected test framework TEST_FW — minimal
  describe/it/test blocks, clear intent). OMIT the \`test_stub\` field entirely
  for architectural or design-only findings — do NOT emit it with a null or
  empty value (reclassification keys on the field being PRESENT).
  If no findings, output \`NO FINDINGS\` on a single line and nothing else.
  Output NOTHING else — no preamble, no summary.

  A checklist that returned the one-line review-integrity failure also did not complete: keep that
  CRITICAL finding in the report and record the checklist as \`{dispatched:false, reason:"error"}\`.

### Merge findings

1. Record zero findings only when the checklist succeeded and its entire response is \`NO FINDINGS\`. Otherwise, keep the valid JSON findings and skip non-JSON lines. If there are no valid findings, report any diagnostic and record the checklist as an error. A failed check stays marked as an error even if some findings are usable. Apply the same rule to the gap sweep.
   As the parent reviewer, apply this review's Suppressions before accepting findings from sequential or parallel checks. Use the accepted-shortcut rule and the current decision evidence for simplification suggestions. Leave suppressed suggestions out of the report, line savings, gap-sweep input and Fix-First. Hit rates still reflect what each completed checklist actually returned.
2. Merge reports of the same issue at the same location in this review into one,
   keeping the highest confidence. When the merged
   finding came from 2+ different checklists, tag **MULTI-CHECKLIST CONFIRMED ({checklist names})** and
   add 1 to its confidence (cap 10). Keep each finding's
   \`advisory\` attribute: merging never turns a real defect into a suggestion, and never counts a
   simplification suggestion as a normal finding.
3. Apply the confidence calibration: 9-10 and 7-8 show normally, 5-6 show with a caveat, 3-4 go to
   the appendix only, and 1-2 are reported only when the severity would be P0.
   Apply the Confidence Calibration gate before publishing: without a quote of the motivating source lines, an unverified finding stays at confidence 4 in the appendix even after the multi-checklist +1.

**Output the merged findings** before they enter Fix-First:

\`\`\`
CHECKLIST REVIEW: N findings (X critical, Y informational) from Z checklists

[For each normal finding, in order: CRITICAL first, then INFORMATIONAL, sorted by confidence descending;
 simplification suggestions last, each labeled [ADVISORY] in place of the severity]
[SEVERITY] (confidence: N/10, checklist: name) path[:line] — summary
  Fix: recommended fix
  [If MULTI-CHECKLIST CONFIRMED: show the confirming checklists]

Quality Score: X/10
\`\`\`

Exclude advisory suggestions and \`review-integrity\` failures from N, X, Y and the quality score. Report integrity failures separately as CRITICAL. After the score line:
- If simplification succeeded and returned suggestions, sum only the \`lines_removable\` values from suggestions shown in the report after suppressions and confidence filtering. If none of the displayed suggestions has an estimate, print neither line. Otherwise, print \`net: -N lines possible\`.
- simplification succeeded with only \`NO FINDINGS\` → print \`Simplification: lean already — nothing to cut.\`;
- simplification not selected, or failed (including a review-integrity failure) → print neither line.
Suggestions and their expected line counts never mean the code was changed.

Review cannot approve and Ship stops when the required target is unreadable.
Do not offer a fix or skip for that integrity failure.
For ordinary code findings, checklist results follow the same
AUTO-FIX vs ASK classification — except simplification suggestions, which are always ASK: even a
mechanical one waits for the user's decision; an approved one is changed and verified within the
caller's permissions; an unanswered one stays undecided and is never recorded as fixed or skipped.

### Compute quality score

Compute this at merge time, from THIS checklist round's merged non-advisory findings ONLY. Count code defects; a \`review-integrity\` failure affects the verdict, not this score.
The critical pass, gap sweep, completion-audit, and adversarial review
are separate sources — they feed Fix-First and the verdict gate, never
this score:
\`quality_score = max(0, 10 - (critical_count * 2 + informational_count * 0.5))\`
Cap at 10. Each CRITICAL subtracts 2, each INFORMATIONAL subtracts 0.5.
**No checklist round ran** (small diff with nothing force-flagged,
\`no-diff\`, or nothing selected) → \`quality_score = 10.0\`.
Record this in the review ledger record's \`quality_score\` field.

### Gap sweep (conditional)

**Activation:** Both \`REPO_ROOT\` and \`DIFF_BASE\` must be nonempty. Run the sweep once if \`diffLines > 200\`, any checklist produced a CRITICAL finding, or \`baseState\` is \`unresolvable\` because the line count failed.

${gapDispatch}
1. The absolute path to the gap-sweep checklist at \`\${PARAX_ROOT}/skills/checklists/references/gap-sweep.md\`.
2. The merged normal findings and simplification suggestions from the step above, each with its
   \`advisory\` attribute (so it knows what was already caught).
3. The diff command.

Prompt: "The first N checklists reported:
{merged normal findings and simplification suggestions, with any advisory attributes preserved}
Look for issues they missed. Review state: {baseState}. Repository root: {REPO_ROOT}. Diff base: {DIFF_BASE}. Selection diagnostic: {actual diagnostic, if any}. Read the checklist at CHECKLIST PATH in full.
If the checklist read fails, return the read error instead of findings.
${reviewDiffCommand}
Use \`gap-sweep\` as the checklist name. With a readable target, review the complete tracked and untracked changes for gaps. Focus on
cross-cutting concerns, integration boundary issues, and failure modes that the per-domain
checklists don't cover.

Output findings as JSON objects, one per line — **the same schema the checklist subagents
use**:
\`{"severity":"CRITICAL","confidence":9,"path":"src/import.ts","line":18,"category":"correctness","summary":"The importer commits a partial batch after a write failure.","fix":"Roll back the batch on failure.","checklist":"gap-sweep"}\`
Required fields: severity, confidence, path, category, summary, checklist.
Optional: line, fix, evidence, test_stub.
If no findings, output \`NO FINDINGS\` on a single line and nothing else.

CHECKLIST PATH: {absolute gap-sweep checklist path}"

Merge its findings before Fix-First. Apply this review's Suppressions and the same issue,
location and confidence rules as in the domain round. Gap-sweep findings are tagged
\`"checklist":"gap-sweep"\`.

If the gap sweep succeeded with only \`NO FINDINGS\`, note: "Gap sweep: no additional issues found."
If the reviewer reports a checklist read error, fails, or times out, report the failure, record the gap sweep as
\`{dispatched:false, reason:"error"}\`, and continue; a failed sweep is never a successful NO FINDINGS.

### Record hit rates (for future runs)

After merging, assemble the \`checklists\` object for this round's ledger record
(written when the review record is appended to \`parax.db:parax_reviews\`). Include the gap sweep when it activates, even if its checklist could not be read.
- Each completed checklist (including a completed gap sweep) →
  \`{ "dispatched": true, "findings": N, "critical": N, "informational": N }\`
- Each SKIPped checklist → \`{ "dispatched": false, "reason": "scope" }\` (failed scope selection)
  or \`{ "dispatched": false, "reason": "gated" }\` (auto-gated on 0 findings in 10+ dispatches)
  or \`{ "dispatched": false, "reason": "small-diff" }\` (small diff skipped the step, but another
  checklist was force-flagged on so the object is present — see Select checklists above)
  or \`{ "dispatched": false, "reason": "error" }\` (the checklist material could not be read,
  or the subagent failed, timed out, or returned only the review-integrity failure, so it produced no review result). \`dispatched:false\` entries are skips, not dispatches, so none
  of these affect adaptive hit rates — in particular a failed/timed-out run must NOT be logged as
  \`dispatched:true, findings:0\`, which would wrongly count as a real 0-finding dispatch and could
  auto-gate the checklist later.
- Gap sweep did NOT trigger → omit it from the object entirely (not applicable, not a skip).
- Simplification counts like any other completed checklist: \`findings\` is every suggestion it returned
  this round, each counted as informational. Suggestions do not affect the quality score, but they are
  real hits: zero findings are recorded as zero, never skipped.

\`advisory\` and \`lines_removable\` belong to this round's results only; the formal ledger keeps its
existing fields. When the record's \`findings\` hold actual dispositions, record action, file and
confidence; an undecided suggestion is not recorded as handled.

\`bin/parax-checklist-stats.ts\` reads these records across every branch to derive the
hit rates the next review's gating step applies — no separate stats file.`;
}
