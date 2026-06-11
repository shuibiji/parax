// gen-scope-split.ts — Step 3 拆分判断规则。

export function genScopeSplit(): string {
  return `## Scope Split Judgment

Run during Step 3 conversation. Judge by fixed rules, not feeling.

### Data Source

Step 1 results: module structure, caller relationships, user-described scope.

### Independently Verifiable Sub-component

A sub-component qualifies if it satisfies ALL THREE conditions:

1. **Independent entry**: has a method/class/module that can be called standalone
2. **Independent contract**: input/output does not depend on other sub-components
   being completed first
3. **Independently verifiable**: can be tested/deployed without waiting for others

Per-type mapping:
- **feature** → sub-component = a feature point that can go live independently
- **change** → sub-component = each call chain being modified
- **refactor** → sub-component = each module with ≤2 external callers (from codegraph)

### Threshold

- **≥4 independently verifiable sub-components** → suggest splitting:
  "This scope contains N independently-buildable pieces. I suggest splitting into
  N separate plans. Would you like to pick the first one?"

- **Exactly 3** → LLM judges; if uncertain, ask the user

- **≤2** → do not suggest splitting

### If User Agrees to Split

Record in plan-tasks.jsonl (the ledger, project-level:
~/.strictest-father/projects/{slug}/) — one row per sub-initiative:

\`\`\`
bun \${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts add {slug} '{"id":"I2","title":"mooncocoon-jdbc — migrate to mybatis","dt":"<datetime>","status":"todo","artifacts":{}}'
\`\`\`

- First plan = first item; scope narrows to that sub-component
- On Step 6 write: that row gets \`design_doc\` via set-artifact and advances to planning
- New rows → max id+1, status "todo"
- Decided-not-to-do → close the row (set-status … close)
- After every write/update, validate the ledger (script, not by eye):
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts validate {slug}\`
  (exit 0 = ok; exit 1 = fix the printed errors before proceeding; exit 2 = path unreadable)

### If User Refuses

Continue with a single large design doc — user accepts the risk.`;
}
