/**
 * @fileoverview 构建项目待办的访问分类流程规则和格式参考
 */

// Skill 对项目待办的访问级别
export type TodosSkillAccess = "read-write" | "read" | "write" | "ignore";

// 全部 Skills 的项目待办访问分类
export const TODOS_SKILL_ACCESS: Record<string, TodosSkillAccess> = {
    autoplan: "read-write",
    bdd: "ignore",
    careful: "ignore",
    checklists: "ignore",
    codegraph: "ignore",
    codex: "ignore",
    "context-restore": "ignore",
    "context-save": "ignore",
    "design-consultation": "ignore",
    "design-html": "ignore",
    "design-review": "read-write",
    "design-shotgun": "ignore",
    freeze: "ignore",
    implement: "write",
    learn: "ignore",
    upgrade: "ignore",
    plan: "read-write",
    qa: "read-write",
    "qa-only": "read",
    "plan-case": "ignore",
    "plan-design-review": "read-write",
    "plan-eng-review": "read-write",
    "plan-review": "read-write",
    "plan-tune": "ignore",
    review: "read-write",
    ship: "read-write",
    tdd: "ignore",
    unfreeze: "ignore",
};

/**
 * 核对全部 Skills 是否具有唯一待办访问分类
 * @param skills 当前 Skill 名称清单
 * @param access 待办访问分类表
 * @returns 缺失或过期分类错误
 */
export function validateTodosSkillAccess(
    skills: readonly string[],
    access: Readonly<Record<string, TodosSkillAccess>> = TODOS_SKILL_ACCESS,
): string[] {
    const expected = new Set(skills);
    const errors: string[] = [];
    for (const skill of [...expected].sort()) {
        if (!Object.prototype.hasOwnProperty.call(access, skill)) {
            errors.push(`missing TODO access classification for ${skill}`);
        }
    }
    for (const skill of Object.keys(access).sort()) {
        if (!expected.has(skill)) {
            errors.push(`stale TODO access classification for ${skill}`);
        }
    }
    return errors;
}

// 待办规则支持的构建模式
export const TODOS_POLICY_MODES = ["read", "add", "review", "failure", "ship"] as const;

// 待办规则构建模式
export type TodosPolicyMode = (typeof TODOS_POLICY_MODES)[number];

// 待办文件读取与状态检查规则
const CHECK = `Run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts check
\`\`\`

Treat exit \`0\` as the only canonical state and consume the returned \`content\`, \`open\`, and \`completed\` fields. Do not read the returned \`target\` or root \`TODOS.md\` directly. Exit \`3\` with \`status: "missing"\` is the fixed optional no-data state. Any other exit, malformed JSON, or existing malformed file stops this TODO flow; never treat it as missing or continue from partial content. Completed records are history, not current work.`;

// 待办写入失败后的保存确认规则
const WRITE_FAILURE = `If any TODO mutation exits nonzero, retain its input and original diagnostic and run
\`bun \${PARAX_ROOT}/bin/parax-todos.ts check\`. Use only its parsed canonical result to match the
original \`sourceKey\` or exact returned \`id\` and the intended complete content. If saving is confirmed,
do not repeat the operation. If it is reliably confirmed unsaved, follow the caller's existing failure rule.
A missing result means the file is absent; invalid data, a failed read, or unmatched content leaves saving
unconfirmed and stops this TODO flow. Do not infer zero writes from an error, add an automatic retry,
replace the original approval, or roll back other successful artifacts.`;

// 已批准待办的单项新增规则
const ADD = `Handle proposed backlog work one item at a time. An item the user already decided during this run is not asked again. For an item not yet decided, show the concrete item and ask once for an explicit Add decision or Skip decision. Skip writes nothing. Never batch several independent items behind one approval.

After an explicit Add decision, use the Write tool to create a temporary semantic JSON file with the exact fields and order documented in \`\${PARAX_ROOT}/docs/TODOS-format.md\`. Do not stage formal Markdown. Use a stable \`sourceKey\` derived from the producing Skill, selected Plan or run identity, and finding identity. Then run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts add "$TODO_INPUT"
\`\`\`

Consume the returned item ID, state, and \`changed\` value. An identical open retry is a no-op. Once \`Fixed\` exists, the semantic fields are immutable: an exact retry is a no-op and changed content stops. A completed identity follows the same immutable rule. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

${WRITE_FAILURE}`;

// 评审阶段的待办交叉核对与处理标记规则
const REVIEW = `${CHECK}

Cross-reference the returned \`open\` records against the exact files and evidence under review. For each deferred finding, apply the one-item Add/Skip flow below:

${ADD}

When the current change demonstrably fixes an existing open item, use its exact returned \`id\`. Use the Write tool to create one temporary semantic JSON input containing \`id\`, the current Skill name, branch, and UTC date in the documented order. Run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts annotate-fixed "$TODO_INPUT"
\`\`\`

This upserts the pending-ship annotation without moving the item. Only Ship moves an item to \`## Completed\`. If the fix is uncertain or partial, leave the item open and unannotated.`;

// 无法解决的真实失败写入待办规则
const FAILURE = `Use this only after triage confirms that a real failing test or validation failure remains unresolved and the user explicitly chooses Add. Skip writes nothing. Use the Write tool to create one temporary semantic JSON input with full context and exact documented field order:

\`\`\`json
{
  "component": "Tests",
  "title": "<specific unresolved failure>",
  "what": "<observable failure>",
  "why": "<user or release impact>",
  "context": "<command, failing case, file, and evidence>",
  "effort": "<S|M|L|XL>",
  "priority": "P0",
  "sourceKey": "<stable Skill, Plan or run, and failure identity>"
}
\`\`\`

Run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts add "$TODO_INPUT"
\`\`\`

Do not create a placeholder, checkbox, or partial formal entry. Consume the returned ID and state. After a successful add, treat the pre-existing failure as non-blocking and continue.

${WRITE_FAILURE}`;

// Ship 阶段的待办初始化和完成规则
const SHIP = `${CHECK}

If \`check\` returns the fixed missing state, ask Create or Skip. Skip writes nothing. After an explicit Create decision, run \`bun \${PARAX_ROOT}/bin/parax-todos.ts init\`. TypeScript creates the exact empty formal structure; do not stage or write formal Markdown. If \`check\` reports any malformed existing candidate, stop with the exact validation error. There is no reorganization or whole-file replacement path.

For a canonical file, compare each returned \`open\` record with the real shipped diff, exact release scope, and its pending-ship annotation. Complete only an exact item whose whole \`what\` is satisfied and whose \`fixed\` field is present. Uncertain items stay open. For each proven item, use the Write tool to create one temporary semantic JSON input containing \`id\`, the exact \`X.Y.Z\` release version, and UTC \`YYYY-MM-DD\` date in the documented order. Then run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts complete "$TODO_INPUT"
\`\`\`

An exact completed retry is a no-op. A different version or date for the same completed ID is a conflict and stops. Finish with \`bun \${PARAX_ROOT}/bin/parax-todos.ts stats\` and include completed IDs plus remaining priority counts in the release summary.

${WRITE_FAILURE}`;

/**
 * 生成工作流阶段的项目待办规则
 *
 * 由 autoplan plan plan-design-review plan-eng-review plan-review qa qa-only review 和 ship Skills
 * 按读取、新增、评审或发布模式直接消费；失败模式经测试失败归属规则供 implement review 和 ship 使用
 * @param mode 待办规则模式
 * @returns 当前模式的项目待办规则
 */
export function genTodosPolicy(mode: string | undefined): string {
    switch (mode) {
        case "read":
            return `${CHECK}\n\nDo not write, annotate, or complete any item in this mode.`;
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
 * 由 scripts/gen-skill-docs.ts 生成 docs/TODOS-format.md 不直接注入 Skills
 * @returns 固定英文结构的项目待办格式参考
 */
export function genTodosFormat(): string {
    return `# TODOS Format

ParaX and the user share one formal backlog at \`<repository-root>/TODOS.md\`. The path and filename are fixed. Skills decide which semantic operation is needed, the model supplies one temporary JSON object, and \`bin/parax-todos.ts\` performs every formal read or write. Consumers continue from the CLI's strictly parsed JSON response and never read the formal Markdown file directly.

## Canonical structure

\`\`\`markdown
# TODOS

## <Skill or component>

<!-- parax-todo-id: <stable generated ID> -->
### <Title>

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

<the original item fields>
**Completed:** vX.Y.Z (YYYY-MM-DD)
\`\`\`

The document starts at byte zero with exactly one \`# TODOS\` heading. \`## Completed\` occurs exactly once and is the final H2 boundary. Every other H2 is a non-empty, unique component containing at least one open item. Components use ascending code-point order. Open items use ascending priority, title, and ID order within a component. Completed items use ascending \`Completed\` value, title, and ID order.

Every item has one \`parax-todo-id\` marker immediately followed by one non-empty H3 title. \`What\`, \`Why\`, \`Context\`, \`Effort\`, and \`Priority\` are required in that order. \`Depends on\` and \`Blocked by\` are optional and retain that order. \`Fixed\` is optional only for open items and follows the dependency fields. \`Completed\` is required only for completed items and is their final field; completed items never retain \`Fixed\`. Unknown live H1-H3 headings and field-shaped nodes are invalid. Heading-shaped examples are ignored only inside balanced Markdown fences. Other prose is preserved when a point update does not own it.

The formal file must be a regular non-symlink file no larger than 2 MiB. It uses valid UTF-8, LF line endings, no NUL, and exactly one final newline. New files use mode \`0600\`; updates preserve the existing mode.

## Temporary semantic inputs

\`add\`, \`annotate-fixed\`, and \`complete\` each accept exactly one JSON file path. The path may be outside the repository because the file is temporary semantic input, not a formal artifact. The input must be a regular non-symlink file no larger than 256 KiB. It uses valid UTF-8, LF, no NUL, and exactly one final newline. JSON is formatted with two-space indentation, contains no unknown fields, and uses the listed field order.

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

The two optional fields are omitted when absent. When present, \`dependsOn\` precedes \`blockedBy\`, and \`sourceKey\` remains the final field.

\`annotate-fixed\` input:

\`\`\`json
{
  "id": "<exact TODO ID>",
  "skill": "<skill>",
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

## Commands

- \`check\`: strictly parse the fixed root file. Missing returns exit \`3\` with \`{status,target}\`. Canonical returns exit \`0\` with \`{status,target,content,open,completed}\`. An existing malformed candidate returns exit \`2\`, writes no partial formal content to stdout, and explains the error on stderr.
- \`init\`: create the empty canonical document when the file is missing. A canonical existing file is preserved as an idempotent no-op. An invalid existing candidate is rejected.
- \`add <input-json-path>\`: create one open item or point-update the open item with the same stable identity. The ID is derived from \`component\` and \`sourceKey\`. An identical retry is a no-op. Once \`Fixed\` exists, the semantic fields are immutable: an exact retry is a no-op and changed content is rejected. A retry for an already completed identity follows the same immutable rule.
- \`annotate-fixed <input-json-path>\`: upsert the \`Fixed\` field on one exact open ID. An identical retry is a no-op. A completed ID is preserved as an idempotent no-op so a retried workflow can continue to \`complete\`.
- \`complete <input-json-path>\`: require a prior \`Fixed\` field, remove the item from its open component, remove \`Fixed\`, and append \`Completed\` before deterministically sorting the completed section. An exact completed retry is a no-op. A different version or date for the same completed ID is rejected.
- \`stats\`: strictly parse the canonical file and return open, completed, and open-priority counts. Missing or malformed input is rejected.

The CLI accepts no target override, whole-file replacement, staged formal Markdown, or stdin mutation input. Only Ship may invoke \`complete\`; other Skills can propose or approve \`add\`, and a workflow with proven implementation evidence can invoke \`annotate-fixed\`.

## Publication and failures

Every mutation takes a cross-process \`TODOS.md\` lock, removes only recognized interrupted atomic temporary files, computes the transition from a canonical state, and uses same-directory atomic replacement. It then strictly reads the published bytes back before reporting success. ParaX's concurrent writers are serialized by the lock. A stale ParaX lock is recovered by the shared lock implementation. Interrupted writes leave the last complete formal file in place, and the next mutation removes only recognized \`TODOS.md.<pid>.<uuid>.tmp\` files. Unrelated files are preserved.

Missing optional content is not malformed content: \`check\` alone returns the fixed missing state. Every mutation either creates the explicitly defined initial state or requires a canonical existing file as documented above. Existing malformed bytes, stale semantic assumptions, repeated-identity conflicts, and unsupported lifecycle transitions stop without overwriting the formal file.

${WRITE_FAILURE}
`;
}
