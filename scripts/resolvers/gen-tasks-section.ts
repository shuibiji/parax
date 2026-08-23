/**
 * @fileoverview 任务发射 + 任务聚合两段指令的动态构建源。
 *   {{TASKS_SECTION_EMIT:<阶段>}}  — 单个评审阶段发任务(markdown 清单 + 每阶段 JSONL)
 *   {{TASKS_SECTION_AGGREGATE}}    — autoplan 跨阶段汇总,写回 plan.md
 *
 * 评审阶段把发现合成"要写代码的活"清单时,既写进 plan.md 的 ## Implementation Tasks,
 * 又落一份机器可读的 JSONL(每阶段一个文件),供 autoplan 汇总。这两段指令原先手抄在
 * plan-eng-review 的发任务步骤 和 autoplan 的聚合步骤 两处;抽成本文件两个函数后,模板
 * 只留占位符,构建期替换。抽取不改行为:返回值与原手抄段逐字一致(单测 tasks-section
 * 用完整快照守这条底线)。
 *
 * JSONL 每行是 phase-complete metadata 或 task。task 字段:
 *   kind / phase / run_id / branch / commit / source_id / priority / component / files /
 *   title / source_finding / verify
 * plan-review、design-review 与 plan-eng-review 都能发射。聚合先按 metadata 取各 phase 最新 run，
 * 再按 component / sorted files / title 精确去重，并统一重编号为 T1..Tn。聚合结果写回
 * plan.md(不是当面念一遍)——因为 implement 读 Files、plan-case 读 Verify,是下游契约。
 *
 * 消费方(模板写占位符,构建期替换):
 * - plan-review — 发任务(EMIT,阶段填 plan-review)
 * - plan-design-review — 发任务(EMIT,阶段填 design-review)
 * - plan-eng-review — 发任务(EMIT,阶段填 plan-eng-review)
 * - autoplan — 聚合任务(AGGREGATE,无参)
 */

/** 允许发任务的阶段白名单。拼错的阶段名在构建期直接抛错,不静默写错文件。 */
const EMIT_PHASES = ["plan-review", "design-review", "plan-eng-review"] as const;

/** {{TASKS_SECTION_EMIT:<阶段>}} — 单个评审阶段发任务:markdown 清单写入 plan 正文 + JSONL 落盘。 */
export function genTasksSectionEmit(phase?: string): string {
  if (!phase || !EMIT_PHASES.includes(phase as (typeof EMIT_PHASES)[number])) {
    throw new Error(
      `TASKS_SECTION_EMIT needs one of ${EMIT_PHASES.join(", ")} — got ${phase ?? "(none)"}`,
    );
  }
  return `Synthesize findings into build-actionable tasks. Write the markdown list into plan
body AND emit a JSONL artifact that /autoplan can aggregate. Place the section before the
first existing tail heading: \`## Decision Audit Trail\`, \`## PARAX REVIEW REPORT\`, or
\`## PARAX CASE REPORT\`; when none exists, append it at end of file.

**Markdown section** (write into plan body):

\`\`\`markdown
## Implementation Tasks
Synthesized from this review's findings. Each task derives from a specific
finding above. Run with Claude Code or Codex; checkbox as each task lands.

- [ ] **T1 (P1)** — <component> — <imperative title>
  - Surfaced by: <dimension name> — <specific finding text>
  - Files: <paths to touch>
  - Verify: <test command or manual check>
\`\`\`

Rules: P1 blocks ship — /review's completion audit marks an unfinished P1 as
NOT DONE (a blocking finding at its verdict gate), and /ship's plan-completion
audit re-checks it at delivery; P2 should land on this branch; P3 is a
follow-up TODO. If a
finding produced no actionable task, do not invent one. If a section had zero
findings, emit \`_No new tasks from <section>._\`

**JSONL artifact** (always write, even if zero tasks). Every record carries the exact
selected plan basename so \`/autoplan\` cannot mix artifacts from another plan in the same
project. \`/autoplan\` reads this file to aggregate across phases. Build each line with \`jq -nc\` so titles and source
findings containing quotes, newlines, or backslashes serialize cleanly — never use
hand-rolled \`echo\` / \`printf\`.

Compute run identifiers and the exact task count once and run this entire block in one Bash
invocation. Set \`TASK_COUNT\` to the number of task records, then repeat the marked \`jq -nc\`
command once per task. All records first go to a hidden temporary file; only the final \`mv\`
makes the completed run visible to \`/autoplan\`:

\`\`\`bash
set -e
if ! command -v jq >/dev/null 2>&1; then
  echo "TASKS: jq is unavailable; skipping JSONL artifact" >&2
  exit 0
fi
: "\${TASK_COUNT:?set TASK_COUNT to the exact non-negative task count}"
case "$TASK_COUNT" in ''|*[!0-9]*) echo "TASKS: TASK_COUNT must be a non-negative integer" >&2; exit 1 ;; esac
: "\${PLAN_FILE:?set PLAN_FILE to the exact selected plan path}"
PLAN_BASE=$(basename -- "$PLAN_FILE")
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)-$$"
COMMIT=$(git rev-parse HEAD 2>/dev/null || echo unknown)
BRANCH=$(bun \${PARAX_ROOT}/bin/parax-slug.ts branch "$(git branch --show-current 2>/dev/null || echo unknown)")
SLUG=$(bun \${PARAX_ROOT}/bin/parax-slug.ts 2>/dev/null || echo unknown)
TASKS_DIR="$HOME/.parax/projects/$SLUG"
mkdir -p "$TASKS_DIR"
TASKS_FILE="$TASKS_DIR/tasks-${phase}-$(date +%Y%m%d-%H%M%S).jsonl"
TASKS_TMP=$(mktemp "$TASKS_DIR/.tasks-${phase}.XXXXXX")
trap 'rm -f -- "$TASKS_TMP"' EXIT
trap 'exit 130' HUP INT TERM
jq -nc \\
  --arg phase '${phase}' --arg plan "$PLAN_BASE" --arg run_id "$RUN_ID" --arg branch "$BRANCH" --arg commit "$COMMIT" \\
  --argjson task_count "$TASK_COUNT" \\
  '{kind:"phase-complete",phase:$phase,plan:$plan,run_id:$run_id,branch:$branch,commit:$commit,task_count:$task_count}' \\
  >> "$TASKS_TMP"
# PARAX_TASK_RECORD_BEGIN
# Repeat ONE jq invocation per task; substitute the shell vars per task
# (TASK_ID, PRIORITY, COMPONENT, FILES_JSON='["path"]', TITLE, SOURCE_FINDING, VERIFY).
jq -nc \\
  --arg phase '${phase}' \\
  --arg plan "$PLAN_BASE" \\
  --arg run_id "$RUN_ID" \\
  --arg branch "$BRANCH" \\
  --arg commit "$COMMIT" \\
  --arg source_id "$TASK_ID" --arg priority "$PRIORITY" --arg component "$COMPONENT" \\
  --argjson files "$FILES_JSON" --arg title "$TITLE" \\
  --arg source_finding "$SOURCE_FINDING" --arg verify "$VERIFY" \\
  '{kind:"task",phase:$phase,plan:$plan,run_id:$run_id,branch:$branch,commit:$commit,source_id:$source_id,priority:$priority,component:$component,files:$files,title:$title,source_finding:$source_finding,verify:$verify}' \\
  >> "$TASKS_TMP"
# PARAX_TASK_RECORD_END
# With zero tasks, set TASK_COUNT=0 and omit the marked task record block.
mv -- "$TASKS_TMP" "$TASKS_FILE"
trap - EXIT HUP INT TERM
\`\`\`

An interruption before \`mv\` leaves no consumable \`tasks-*.jsonl\`; a SIGKILL may
leave a hidden \`.tasks-*\` file, which the aggregator ignores. The final rename publishes one
phase-complete record plus every task from that run. A completed zero-task run is a one-line
artifact with \`task_count:0\`, so it can supersede an older non-empty run.
\`jq\` not installed → the block warns and skips the JSONL artifact; never hand-roll JSONL.`;
}

/**
 * {{TASKS_SECTION_AGGREGATE}} — autoplan 跨阶段汇总各评审的 JSONL,写回 plan.md(无参)。
 *
 * ## 渲染结果第一行是规模汇总
 *
 * `**Scope:** N tasks · 各优先级各几条 · W files touched` ——
 * **全部从已有字段算出来,一个数都不是估的**。它回答"这堆活多大",不回答"要多久":
 * 后者要本仓自己的实测数据,没有之前不编(参照实现给的是时间估计,但那些数字是
 * 它对自己工作流的实测,照搬等于替本仓编一个)。
 *
 * ## 加汇总行必须同时改 OVERWRITE 闸
 *
 * 那道闸原本判「首行是不是 `- [ ]`」。加了汇总行不一起改,真任务列表会被判成
 * 降级提示 —— plan.md 里的任务清单再也不更新,**而且不报错**。
 * 这类「改了 A 忘了 B」纯散文断言看不出来(两处的字都还在,只是合起来不成立),
 * 所以 `test/tasks-aggregate-run.test.ts` 把这段 bash 抽出来真跑。
 */
export function genTasksSectionAggregate(): string {
  return `1. **Read plan.md** in full. Do NOT touch existing \`## PARAX REVIEW REPORT\` or
   \`## PARAX CASE REPORT\` sections — autoplan neither writes nor deletes them. The next
   standalone plan-review / plan-eng-review / codex run rebuilds the report from the ledger
   through the shared validated replacer. Keep \`## Decision Audit Trail\` immediately before the
   report when present, otherwise immediately before CASE when present, otherwise terminal. It is
   a standalone record of auto-decisions, not part of either generated section.

2. **Aggregate per-phase tasks** into the plan body — rendered as the \`T1 (P1)\`
   markdown task grammar (the same format every task-emitting planning review writes, and the
   format implement's Files fields and plan-case's Verify fields parse). Never
   write raw JSON into plan.md. Run:

\`\`\`bash
BRANCH_KEY=$(bun \${PARAX_ROOT}/bin/parax-slug.ts branch "$(git branch --show-current 2>/dev/null || echo unknown)")
: "\${PLAN_FILE:?set PLAN_FILE to the exact selected plan path}"
PLAN_BASE=$(basename -- "$PLAN_FILE")
# SLUG must be recomputed here — shell state does not persist across Bash calls, so
# the preamble's $SLUG is not visible in this block. Do not simplify this away.
SLUG=$(bun \${PARAX_ROOT}/bin/parax-slug.ts 2>/dev/null || echo unknown)
TASKS_DIR="$HOME/.parax/projects/$SLUG"
# Commit window: last 5 commits on this branch — drops task lists left behind by
# stale standalone runs whose commit is no longer near HEAD.
COMMITS_RECENT=$(git log --format=%H -n 5 2>/dev/null | tr '\\n' '|' | sed 's/|$//')
TASK_FILES=$(find "$TASKS_DIR" -maxdepth 1 -name 'tasks-*.jsonl' 2>/dev/null | sort)
if ! command -v jq >/dev/null 2>&1; then
  AGG="_jq not installed — install jq to aggregate task lists. Skipping._"
elif [ -z "$TASK_FILES" ]; then
  AGG="_No tasks emitted from any review phase._"
else
  # while-read, not xargs: spaces in paths cannot split the list. jq -Rc 'fromjson?'
  # salvages the valid lines of a damaged file, the object filter drops stray JSON
  # scalars, and files_of tolerates a mistyped files field — one bad record must
  # never blank the whole section.
  # Selection, in order: records for this exact plan basename (task files sit at
  # project level, so another plan on the same branch must never mix in) → this
  # branch's records only → inside the recent-commit window → the latest run_id per
  # phase. A re-run supersedes older emissions this way, so stale files are inert
  # and nothing is ever deleted.
  # Count what fromjson drops. Discarding a bad line is right; discarding EVERY
  # line and then saying "no tasks emitted" is not — that reads as "this branch
  # never emitted any", and the user goes looking in the wrong place while the
  # real task list sits unreadable on disk.
  _NONBLANK=$(printf '%s\\n' "$TASK_FILES" | while IFS= read -r f; do
    [ -f "$f" ] && grep -c '[^[:space:]]' "$f" 2>/dev/null || true
  done | awk '{s+=$1} END {print s+0}')
  _PARSED=$(printf '%s\\n' "$TASK_FILES" | while IFS= read -r f; do
    [ -f "$f" ] && jq -Rc 'fromjson? // empty' "$f" 2>/dev/null || true
  done | grep -c . || true)
  _BAD=$(( _NONBLANK - _PARSED ))
  AGG=$(printf '%s\\n' "$TASK_FILES" | while IFS= read -r f; do
    [ -f "$f" ] && jq -Rc 'fromjson? // empty' "$f" 2>/dev/null
  done | jq -rs --arg plan "$PLAN_BASE" --arg branch "$BRANCH_KEY" --arg commits "$COMMITS_RECENT" '
    def oneline: tostring | gsub("[\\r\\n]"; " ");
    def files_of: (.files // []) | if type=="array" then . else [.] end;
    def blank: if type=="string" then (gsub("[ \\t\\r\\n]"; "") == "") else true end;
    map(select(type=="object"))
    | ($commits | split("|")) as $win
    | map(select(
        .plan == $plan and
        .branch == $branch and
        (.commit | IN($win[]))
      ))
    | group_by(.phase)
    | map(
        . as $phase_records
        | ([.[] | select(.kind == "phase-complete")] | max_by(.run_id)) as $latest_meta
        | if $latest_meta then
            [.[] | select(.run_id == $latest_meta.run_id and .kind == "task")]
          else
            (max_by(.run_id) // null) as $latest
            | if $latest then
                [.[] | select(.run_id == $latest.run_id and ((.kind // "task") == "task"))]
              else [] end
          end
      )
    | add // []
    | map(. + {files_normalized:(files_of | map(tostring) | sort)})
    | group_by([.component, .files_normalized, .title])
    | map(sort_by(
        {P1:0,P2:1,P3:2}[(.priority|tostring)] // 99,
        {"plan-review":0,"design-review":1,"plan-eng-review":2}[(.phase|tostring)] // 99
      ) | .[0])
    | sort_by(
        {P1:0,P2:1,P3:2}[(.priority|tostring)] // 99,
        {"plan-review":0,"design-review":1,"plan-eng-review":2}[(.phase|tostring)] // 99
      )
    | if length == 0 then "_No tasks emitted from any review phase for this branch._"
      elif any(.[]; ((.source_id // .id)|blank) or (.component|blank) or (.title|blank) or (.priority|blank))
        then "_MALFORMED task record(s) in tasks-*.jsonl (missing source_id/component/title/priority) — refusing to overwrite ## Implementation Tasks. Inspect the JSONL and re-run the review._"
      else
        # Scope summary: counts derived from the records themselves — no estimates.
        ((length|tostring) + " tasks · "
         + ([.[]|select((.priority|tostring)=="P1")]|length|tostring) + " P1 / "
         + ([.[]|select((.priority|tostring)=="P2")]|length|tostring) + " P2 / "
         + ([.[]|select((.priority|tostring)=="P3")]|length|tostring) + " P3 · "
         + ([.[]|files_of[]]|map(tostring)|unique|length|tostring) + " files touched"
        ) as $scope
        | (to_entries | map("- [ ] **T\\(.key + 1) (\\(.value.priority|oneline))** — \\(.value.component|oneline) — \\(.value.title|oneline)\\n  - Surfaced by: \\(.value.phase|oneline) — \\(.value.source_finding|oneline)\\n  - Files: \\(.value|files_of | map(oneline) | join(", "))\\n  - Verify: \\(.value.verify|oneline)") | join("\\n")) as $body
        | "**Scope:** " + $scope + "\\n\\n" + $body
      end')
  # Nothing survived parsing, yet the files hold non-blank lines: the list is not
  # absent, it is unreadable. Say which — the two need opposite next steps (run the
  # reviews vs. inspect the files). Only override the "no tasks" note; a real list
  # or another degradation note stands.
  if [ "$_PARSED" -eq 0 ] && [ "$_BAD" -gt 0 ]; then
    AGG="_CORRUPT task list: $_BAD unreadable line(s) in \\\`$TASKS_DIR/tasks-*.jsonl\\\`, 0 readable. This is NOT 'no tasks emitted' — inspect those files before re-running the reviews._"
  fi
fi

# Guard: overwrite only when $AGG is a real task list (first line \`**Scope:**\` or,
# if the renderer ever drops the summary, \`- [ ]\`). Any
# degradation/empty note (\`_..._\`) leaves the existing ## Implementation Tasks
# section untouched — it was written by the latest standalone planning review and is the most
# trustworthy content; autoplan has no better info here (same "do not touch" stance
# it takes toward ## PARAX REVIEW REPORT above). Quotes keep \`[ ]\` literal, not a
# glob character class. Unexpected/empty AGG falls to OVERWRITE=0 — fail toward
# keeping data, never toward silently overwriting it.
case "$AGG" in
  "**Scope:**"*) OVERWRITE=1 ;;
  "- [ ]"*)      OVERWRITE=1 ;;
  *)             OVERWRITE=0 ;;
esac
\`\`\`

   Act on \`$OVERWRITE\`:

   - **\`OVERWRITE=0\`** (AGG is a degradation/empty note) — leave any existing
     \`## Implementation Tasks\` section exactly as-is; do NOT delete or rewrite it. It
     was written by the latest standalone planning review and is the most trustworthy content. Only
     if the plan body has NO \`## Implementation Tasks\` section at all (no task-emitting review
     ran) write \`$AGG\` as a placeholder section before the first existing of
     \`## Decision Audit Trail\`, \`## PARAX REVIEW REPORT\`, or \`## PARAX CASE REPORT\`
     (none present → append at end), so implement's gate does not misread the plan as gutted. If \`$AGG\` is the MALFORMED note (a
     corrupt task record was found), also tell the user plainly — that is a data
     problem to fix, not a normal "no tasks" outcome.

   - **\`OVERWRITE=1\`** (AGG is a real task list) — Write \`$AGG\` verbatim as the body of
     the \`## Implementation Tasks\` section. First delete every existing section from its
     heading up to, but not including, the next \`## \` heading or end of file. Then write
     exactly one fresh section before the first existing of \`## Decision Audit Trail\`,
     \`## PARAX REVIEW REPORT\`, or \`## PARAX CASE REPORT\`; when none exists, append it at
     end. Never delete or move the audit trail, review report, or CASE headings.`;
}
