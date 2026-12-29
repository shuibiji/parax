/**
 * @fileoverview 构建项目待办的流程规则和格式参考
 */

// 待办规则支持的构建模式
const TODOS_POLICY_MODES = ["read", "add", "review", "failure", "ship"] as const;

// 待办文件读取与状态检查规则
const CHECK = `\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-todos.ts" check
\`\`\`

Treat exit \`0\` as the only canonical state and consume the returned \`content\`, \`open\`, and \`completed\` fields. Do not read the returned \`target\` or root \`TODOS.md\` directly. Exit \`3\` with \`status: "missing"\` is the fixed optional no-data state: skip optional context silently. Any other exit or malformed response: report the diagnostic and skip work that needs those records. Only Ship can reorganize an invalid file from its returned text. Completed records are history, not current work.`;

// 编辑器和命令共用同一份临时输入
const INPUT_PATH = "Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.";

// 只在写入结果未明时核实，保留已确认的结果
const WRITE_FAILURE = `Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass \`check\` as the only argument to the same \`parax-todos.ts\` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, structured \`open\` and \`completed\` items omit \`sourceKey\`, though \`content\` may include an encoded \`parax-todo-source\` comment; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.`;

// 已批准待办的单项新增规则
const ADD = `Handle proposed backlog work one item at a time. An item the user already decided during this run is not asked again. For the same proposal and input, reuse any successful \`add\` receipt from this run (including \`false/completed\`) without writing again. For an undecided item, explain the work, why it is worth tracking, and any known cost or dependency that affects the choice. Then ask once for Add or Skip. Skip writes nothing.

After an explicit Add decision, prepare one temporary JSON file using the fields specified in \`\${PARAX_ROOT}/docs/TODOS-format.md\`. Do not stage formal Markdown. Use a stable \`sourceKey\` derived from the producing Skill, selected Plan or run identity, and finding identity. ${INPUT_PATH}

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"
\`\`\`

Report the returned ID using \`changed\` and \`state\`: \`true/open\` means the open item was created or updated; \`false/open\` means it was already open and unchanged. For \`false/completed\`, keep the Add decision and report the historical ID: this deferral was not recorded as open. Changed content for a completed identity is rejected. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

${WRITE_FAILURE}`;

// 评审阶段的待办交叉核对与处理标记规则
const REVIEW = `For cross-reference, if preparation already ran an applicable \`check\` for this project, reuse its exit status, diagnostic, and any output even if it returned no JSON. Otherwise run:

${CHECK}

When the check returns a canonical snapshot, cross-reference its \`open\` records against the files and evidence under review. Report related items here.

At the caller's TODO disposition step, use the one-item Add/Skip flow below only if the applicable \`check\` returned a canonical snapshot (exit \`0\`) or confirmed \`status: "missing"\` (exit \`3\`). For any other result, retain the diagnostic and existing decisions, report the deferred findings, and continue the review without asking Add/Skip or calling \`add\` for them.

${ADD}

At that same step, when the current change demonstrably fixes an existing open item, use its exact returned \`id\`. If this run already has a successful \`annotate-fixed\` receipt for the same ID, Skill, branch, and UTC date, report that receipt without writing again. Otherwise, follow the \`annotate-fixed\` input in \`\${PARAX_ROOT}/docs/TODOS-format.md\` with the current Skill, branch, and UTC date. ${INPUT_PATH}

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-todos.ts" annotate-fixed "$TODO_INPUT"
\`\`\`

If \`annotate-fixed\` fails or returns no receipt, follow the write failure rules above. On success, report the returned ID: \`changed: true, state: open\` records a new annotation value; \`false/open\` means the same annotation was already present; \`false/completed\` means no annotation was made because the item is already complete. A pending-ship annotation leaves the item open. Only Ship moves an item to \`## Completed\`. If the fix is uncertain or partial, leave the item open. Do not add or change its \`Fixed\` annotation.`;

// 无法解决的真实失败写入待办规则
const FAILURE = `Use this only after triage confirms that a pre-existing failure remains unresolved and the user explicitly chooses Add. Skip writes nothing. If this run already has a successful \`add\` receipt for the same failure and input, use that receipt without writing again. Otherwise, prepare the input below and run \`add\`. Keep the context on a single line: include the actual error, branch, command, and failing case. ${INPUT_PATH}

\`\`\`json
{
  "component": "Tests",
  "title": "<specific unresolved failure>",
  "what": "<observable failure>",
  "why": "<user or release impact>",
  "context": "<actual error excerpt; branch; command; failing case>",
  "effort": "<S|M|L|XL>",
  "priority": "P0",
  "sourceKey": "<stable Skill, Plan or run, and failure identity>"
}
\`\`\`

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"
\`\`\`

Do not create a placeholder, checkbox, or partial formal entry. Treat the pre-existing failure as non-blocking only once its P0 deferral is confirmed open by a new or unchanged receipt, or by the recovery rule below. The test itself still failed. If the receipt says \`completed\`, report the historical ID and the unrecorded open deferral. Keep the Add decision; do not reopen the item or invent another identity.

${WRITE_FAILURE}`;

// Ship 阶段的待办初始化和完成规则
const SHIP = `Run:

${CHECK}

If \`check\` returns the fixed missing state, ask Create or Skip. After an explicit Create, run \`bun "\${PARAX_ROOT}/bin/parax-todos.ts" init\`. \`changed: true\` created the empty file; go straight to stats. \`changed: false\` means a canonical file already exists; get its current open records with \`check\` before comparing them. Do not stage or write formal Markdown. Skip ends this TODO step without writes or stats.

If \`check\` exits \`2\` with \`status: "invalid"\` and raw \`content\`, show the validation error. Use that text to decide whether the documented input can preserve all original content, including notes outside items, without inventing missing facts. If not, explain what would be lost or is unknown, leave the original untouched and continue Ship without stats. Otherwise ask Reorganize or Keep. Keep leaves the file untouched and ends this TODO step without stats. After an explicit Reorganize, retain every open and completed item, its wording and any existing ID, using the input shape in \`\${PARAX_ROOT}/docs/TODOS-format.md\`. ${INPUT_PATH}

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-todos.ts" reorganize "$TODO_INPUT"
\`\`\`

Reorganize returns a status, not a list of items. Use \`check\` to get the current open records and their IDs for the comparison. Reuse a current snapshot if recovery already supplied it.

For a canonical file, compare each returned \`open\` record with the release diff, commits, and scope already collected. Complete only an item whose whole \`what\` the diff and commits clearly prove done; uncertain items stay open. For each proven item prepare \`id\`, the exact \`X.Y.Z\` release version, and UTC \`YYYY-MM-DD\` date. ${INPUT_PATH}

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-todos.ts" complete "$TODO_INPUT"
\`\`\`

An exact completed retry is a no-op. A different version or date for the same completed ID is a conflict: report the diagnostic, leave that item unchanged and do not retry it. Continue with independent proven items and the existing stats step.

For the release summary, report Created or Reorganized only for a \`changed: true\` receipt from init or reorganize, respectively. With \`changed: false\`, report the existing canonical file. Count and list this run's newly completed IDs from \`changed: true\` completion receipts; identify already-completed IDs as unchanged, and report the current state separately when recovery found it without a write receipt. Report zero newly completed only when all outcomes are known; if any remain unknown, give the confirmed count and name those unresolved items. When existing results show the file is canonical, run \`bun "\${PARAX_ROOT}/bin/parax-todos.ts" stats\`; use \`stats.open\` for the remaining total and \`stats.priorities\` for the breakdown. If stats fails, report its diagnostic and keep the confirmed IDs and maintenance results without inventing counts.

${WRITE_FAILURE}

Report a TODO failure and continue the release even if the TODO result is unknown.`;

/**
 * 生成工作流阶段的项目待办规则
 *
 * 供规划、评审、QA 和发布步骤按模式引用；失败分流和完成度审计也复用其中的写入规则
 * @param mode 待办规则模式
 * @returns 当前模式的项目待办规则
 */
export function genTodosPolicy(mode: string | undefined): string {
    switch (mode) {
        case "read":
            return `Run:\n\n${CHECK}\n\nDo not write, annotate, or complete any item in this mode.`;
        case "add":
            return ADD;
        case "review":
            return REVIEW;
        case "failure":
            return FAILURE;
        case "ship":
            return SHIP;
        default:
            throw new Error(`TODOS_POLICY requires ${TODOS_POLICY_MODES.join(" | ")} (got ${mode ?? "missing"})`);
    }
}

/**
 * 生成构建阶段的项目待办格式参考
 *
 * 由 scripts/gen-skill-docs.ts 生成 docs/TODOS-format.md，不直接注入 Skills
 * @returns 固定英文结构的项目待办格式参考
 */
export function genTodosFormat(): string {
    return `# TODOS Format

ParaX and the user share one formal backlog at \`<repository-root>/TODOS.md\`. The path and filename are fixed. Skills choose the operation. Only \`add\`, \`annotate-fixed\`, \`complete\`, and \`reorganize\` take the path to a temporary JSON file prepared by the model. Skills use \`bin/parax-todos.ts\` for every formal TODO read or write. Consumers continue from the CLI's strictly parsed JSON response and never read the formal Markdown file directly.

## Canonical structure

\`\`\`markdown
# TODOS

## <Skill or component>

<!-- parax-todo-id: <stable generated ID> -->
### <Title>
<!-- parax-todo-source: <encoded component>:<encoded sourceKey> -->

**What:** One-line observable work

**Why:** Concrete problem or user value

**Context:** Evidence and location detail needed to resume

**Effort:** S | M | L | XL
**Priority:** P0 | P1 | P2 | P3 | P4
**Depends on:** <prerequisites>
**Blocked by:** <blockers>
**Fixed:** <skill> on <branch> (YYYY-MM-DD), pending ship

## Completed

<!-- parax-todo-id: <same stable ID> -->
### <Title>
<!-- parax-todo-source: <encoded component>:<encoded sourceKey> -->

<the original item fields>
**Completed:** vX.Y.Z (YYYY-MM-DD)
\`\`\`

The document starts at byte zero with exactly one \`# TODOS\` heading. \`## Completed\` occurs exactly once and is the final H2 boundary. Every other H2 is a unique component whose name is non-empty and has no surrounding whitespace. Components are sorted by name in ascending UTF-16 code unit order. Open items use ascending priority, title, and ID order within a component. Completed items use ascending \`Completed\` value, title, and ID order.

Every item has one \`parax-todo-id\` marker with a unique ID of 8 to 64 lowercase letters, digits, or hyphens that starts with a letter or digit, immediately followed by one non-empty H3 title without surrounding whitespace. \`What\`, \`Why\`, \`Context\`, \`Effort\`, and \`Priority\` are required in that order. \`Depends on\` and \`Blocked by\` are optional and retain that order. Each field appears at most once and has a non-empty value. \`Fixed\` is optional only for open items and follows the dependency fields. \`Completed\` is required only for completed items and is their final field; completed items never retain \`Fixed\`. Markdown fences must be closed, and headings or fields inside them are ignored as examples. Any H1 other than \`# TODOS\`, any H2 after \`## Completed\`, any H3 without its marker, and any unknown field inside an item are invalid. Other prose is preserved when a point update does not own it.

For items created with a \`sourceKey\`, the CLI writes a \`parax-todo-source\` comment after the title. It encodes the full \`component\` and \`sourceKey\` separately with \`encodeURIComponent\` and joins them with a colon. The comment stays with the item when it moves to \`## Completed\`.

Priority meanings:

- **P0** — Blocking: must be done before the next release.
- **P1** — Critical: should be done this cycle.
- **P2** — Important: do it once P0 and P1 are clear.
- **P3** — Nice to have: revisit after usage data.
- **P4** — Someday: a good idea with no urgency.

The formal file must be a regular non-symlink file containing valid UTF-8 text. CRLF line endings are accepted, and every write uses LF line endings. New files use mode \`0600\`; updates preserve the existing mode.

## Temporary semantic inputs

\`add\`, \`annotate-fixed\`, \`complete\`, and \`reorganize\` each accept exactly one JSON file path. The path may be outside the repository because the file is temporary semantic input, not a formal artifact. The input must be valid UTF-8 JSON. Include every required field and no unknown fields. Field order, indentation and line endings do not matter. Each text value must fit on one non-empty line.

\`add\` input:

\`\`\`json
{
  "component": "<component>",
  "title": "<title>",
  "what": "<what>",
  "why": "<why>",
  "context": "<context>",
  "effort": "S | M | L | XL",
  "priority": "P0 | P1 | P2 | P3 | P4",
  "dependsOn": "<optional prerequisites>",
  "blockedBy": "<optional blockers>",
  "sourceKey": "<stable workflow identity>"
}
\`\`\`

\`Completed\` is reserved for the final section; use a component name other than \`Completed\` in add and reorganize inputs. Omit \`dependsOn\` and \`blockedBy\` when they do not apply.

\`annotate-fixed\` input:

\`\`\`json
{
  "id": "<exact TODO ID>",
  "skill": "<lowercase Skill name>",
  "branch": "<branch>",
  "date": "YYYY-MM-DD"
}
\`\`\`

\`complete\` input:

\`\`\`json
{
  "id": "<exact TODO ID>",
  "version": "X.Y.Z",
  "date": "YYYY-MM-DD"
}
\`\`\`

\`reorganize\` input lists every open and completed item after reorganization:

\`\`\`json
{
  "open": [
    {
      "component": "<component>",
      "title": "<title>",
      "what": "<what>",
      "why": "<why>",
      "context": "<context>",
      "effort": "S | M | L | XL",
      "priority": "P0 | P1 | P2 | P3 | P4",
      "dependsOn": "<optional prerequisites>",
      "blockedBy": "<optional blockers>",
      "id": "<existing TODO ID>",
      "fixed": {
        "skill": "<lowercase Skill name>",
        "branch": "<branch>",
        "date": "YYYY-MM-DD"
      }
    }
  ],
  "completed": [
    {
      "component": "<component>",
      "title": "<title>",
      "what": "<what>",
      "why": "<why>",
      "context": "<context>",
      "effort": "S | M | L | XL",
      "priority": "P0 | P1 | P2 | P3 | P4",
      "sourceKey": "<stable workflow identity>",
      "version": "X.Y.Z",
      "date": "YYYY-MM-DD"
    }
  ]
}
\`\`\`

Use the \`add\` fields with exactly one of \`id\` or \`sourceKey\`. Keep an existing ID as \`id\` and omit \`sourceKey\`; this writes no source comment. If that would lose a recorded source, leave the file untouched. For an item without an ID, supply \`sourceKey\` so the CLI generates the ID and source comment. An open item that already has a \`Fixed\` line carries \`fixed\`; every completed item carries \`version\` and \`date\`.

## Commands

- \`check\`: strictly parse the fixed root file. Missing returns exit \`3\` with \`{status,target}\`. Canonical returns exit \`0\` with \`{status,target,content,open,completed}\`. An existing malformed candidate returns exit \`2\` with \`{status,target,content}\`, where \`content\` is the unparsed original text, and explains the error on stderr; a candidate that cannot be read as text returns exit \`2\` with the error on stderr only.
- \`init\`: create the empty canonical document when the file is missing. A canonical existing file is preserved as an idempotent no-op. An invalid existing candidate is rejected.
- \`add <input-json-path>\`: create one open item or point-update the open item with the same stable identity, keeping its \`Fixed\` field. A missing file is created with this item. The ID is derived from \`component\` and \`sourceKey\`. If that ID already exists, \`add\` checks both values against the \`parax-todo-source\` comment on the open or completed item. If the source is missing or differs, \`add\` rejects the write and leaves the file unchanged. With a matching source, an identical retry is a no-op and any change to a completed item is rejected.
- \`annotate-fixed <input-json-path>\`: upsert the \`Fixed\` field on one exact open ID. An identical retry is a no-op. A completed ID is left unchanged as a no-op.
- \`complete <input-json-path>\`: remove the item from its open component, drop its \`Fixed\` field when present, and append \`Completed\` before deterministically sorting the completed section. A component left without items or notes is removed. An exact completed retry is a no-op. A different version or date for the same completed ID is rejected.
- \`reorganize <input-json-path>\`: for a malformed existing file only. Rewrite the whole file in the canonical structure from the input. Items with \`id\` keep it; the others derive their ID from \`component\` and \`sourceKey\`. Only the listed items are written. Use the returned original text, including notes outside items: if the input cannot preserve it without inventing missing facts, leave the file untouched. A file that is already canonical is left unchanged, and a missing file is rejected.
- \`stats\`: strictly parse the canonical file and return open, completed, and open-priority counts. Missing or malformed input is rejected.

\`reorganize\` is the only whole-file rewrite and takes semantic JSON. Only Ship may invoke \`complete\` and \`reorganize\`. Each Skill follows its own workflow and authorization for \`add\` and \`annotate-fixed\`, including the required approval or implementation evidence.

## Failures

Missing optional content is not malformed content: \`check\` alone returns the fixed missing state. Every mutation except \`reorganize\` either creates the explicitly defined initial state or requires a canonical existing file as documented above. Existing malformed bytes (outside \`reorganize\`), repeated-identity conflicts, and unsupported lifecycle transitions stop without overwriting the formal file.

${WRITE_FAILURE}
`;
}
