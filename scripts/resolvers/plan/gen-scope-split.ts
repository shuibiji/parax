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

Record in design-tasks.jsonl (project-level: ~/.strictest-father/projects/{slug}/):

\`\`\`jsonl
{"id":"I1","title":"mooncocoon-web — delete directly","design_doc":null}
{"id":"I2","title":"mooncocoon-jdbc — migrate to mybatis","design_doc":null}
\`\`\`

- First plan = first item; scope narrows to that sub-component
- On Step 6 write: update that row's design_doc to the new artifact path
- New rows → max id+1
- Decided-not-to-do → delete the row
- After every write/update, validate the file (script, not by eye):
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/sf-design-tasks-validate.ts <design-tasks.jsonl>\`
  (exit 0 = ok; exit 1 = fix the printed errors before proceeding; exit 2 = path unreadable)

### If User Refuses

Continue with a single large design doc — user accepts the risk.`;
}
