export type TodosSkillAccess = "read-write" | "read" | "write" | "ignore";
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
    "parax-upgrade": "ignore",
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

export const TODOS_POLICY_MODES = ["read", "add", "review", "failure", "ship"] as const;
export type TodosPolicyMode = (typeof TODOS_POLICY_MODES)[number];

const CHECK = `Run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts check
\`\`\`

The command returns \`missing\`, \`canonical\`, \`disorganized\`, or \`invalid\`. Read \`TODOS.md\` only when the status is \`canonical\`. Open work is in component sections before \`## Completed\`; completed entries are history, not current work.`;

const ADD = `Handle proposed backlog work one item at a time. Show the concrete item and ask for an explicit Add decision or Skip decision. Skip writes nothing. Never batch several independent items behind one approval.

After an explicit Add decision, create a temporary JSON file outside the repository with the fields documented in \`\${PARAX_ROOT}/docs/TODOS-format.md\`. Use a stable \`sourceKey\` derived from the producing Skill, selected Plan or run identity, and finding identity. Then run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts add < "$TODO_INPUT"
\`\`\`

Report the returned item ID and whether the file changed. An identical rerun is a no-op. Do not hand-edit a checkbox or invent another TODO format. This path never completes an item.`;

const REVIEW = `${CHECK}

Cross-reference relevant open items against the exact files and evidence under review. For each deferred finding, apply the one-item Add/Skip flow below:

${ADD}

When the current change demonstrably fixes an existing open item, copy its exact \`parax-todo-id\` marker into a temporary JSON input containing \`id\`, the current Skill name, branch, and UTC date. Run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts annotate-fixed < "$TODO_INPUT"
\`\`\`

This records the fix as pending ship without moving the item. Only Ship moves an item to \`## Completed\`. If the fix is uncertain or only partial, leave the item open and unannotated.`;

const FAILURE = `Use this only after triage confirms that a real failing test or validation failure remains unresolved and the user explicitly chooses Add. Skip writes nothing. Write one temporary JSON input with full context, then run the shared add command:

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

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts add < "$TODO_INPUT"
\`\`\`

Do not create a placeholder, a checkbox, or a partial entry. After the command returns an item ID, treat the pre-existing failure as non-blocking and continue.`;

const SHIP = `${CHECK}

If the file is missing, ask Create or Skip. Skip writes nothing. After Create, write a separate staged file containing only \`# TODOS\` and \`## Completed\`, then run \`parax-todos.ts replace --staged "$STAGED_TODOS"\`; report the returned result. If the file is \`invalid\`, stop and report the exact validation errors. If it is \`disorganized\`, use this replacement gate in order:

1. Ask for a first confirmation to prepare a reorganization. A decline leaves the original byte-for-byte unchanged.
2. Write a separate staged canonical file that preserves every item and prose block. Do not modify the target.
3. Show the exact old-to-staged diff.
4. Ask for a second confirmation for that concrete replacement. A decline leaves the original byte-for-byte unchanged.
5. Only after the second confirmation, run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts replace --staged "$STAGED_TODOS"
\`\`\`

A staging, diff, validation, or command failure also leaves the original byte-for-byte unchanged.

For a canonical file, compare each open item with the real shipped diff, exact release scope, and pending-ship annotation. Complete only a precisely identified item whose whole \`What\` is satisfied. Uncertain items stay open. For each proven item, write \`id\`, the npm-compatible \`X.Y.Z\` release version, and UTC \`YYYY-MM-DD\` to a temporary JSON input, then run:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-todos.ts complete < "$TODO_INPUT"
\`\`\`

The command is identity-based, so a completed-item rerun is a no-op. Finish with \`parax-todos.ts stats\` and include completed IDs plus remaining priority counts in the release summary.`;

export function genTodosPolicy(mode: string | undefined): string {
    switch (mode) {
        case "read":
            return `${CHECK}\n\nDo not write, annotate, reorganize, or complete any item in this mode.`;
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

export function genTodosFormat(): string {
    return `# TODOS Format

ParaX and the user share one project-root \`TODOS.md\`. ParaX only writes through \`bin/parax-todos.ts\` after the workflow has obtained the required decision.

## Canonical structure

\`\`\`markdown
# TODOS

## <Skill or component>

<!-- parax-todo-id: <stable generated ID> -->
### <Title>

**What:** One-line observable work.

**Why:** Concrete problem or user value.

**Context:** Enough evidence and location detail to resume later.

**Effort:** S | M | L | XL
**Priority:** P0 | P1 | P2 | P3 | P4
**Depends on:** <prerequisites or None>
**Blocked by:** <blockers or None>

## Completed

<!-- parax-todo-id: <same stable ID> -->
### <Title>

<the original item fields>
**Completed:** vX.Y.Z (YYYY-MM-DD)
\`\`\`

\`Depends on\` and \`Blocked by\` are optional. Open items require \`What\`, \`Why\`, \`Context\`, \`Effort\`, and \`Priority\`. ParaX-generated items also require a stable \`parax-todo-id\` marker. Unknown user prose is preserved.

## Commands

- \`check\`: classify the root backlog as missing, canonical, disorganized, or invalid.
- \`add\`: add or update one approved item from JSON stdin. Identical reruns do not change the file.
- \`annotate-fixed\`: record a proven fix as pending ship without completing it.
- \`complete\`: move one exact ID to Completed with an npm-compatible three-part version and UTC date.
- \`replace --staged <path>\`: validate and atomically install a separately approved staged reorganization.
- \`stats\`: report open, completed, and open-priority counts.

All paths stay inside the current Git repository. Automatic writes refuse disorganized and invalid files. Ship is the only workflow that completes items or replaces a disorganized backlog.
`;
}
