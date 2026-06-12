// gen-preamble-project-env.ts — preamble 段:本仓技术栈(TIER3 重型工序+)。
// gstack 对标:generate-preamble-bash 的 repo-mode/project-env 半(瘦身版——SF 无 multi-host)。
export function genPreambleProjectEnv(_tier: number): string {
  return `## Project Environment

TypeScript + Bun. Test command: \`bun test\`. Lint: \`bunx eslint .\`.
Typecheck: \`bunx tsc --noEmit\`. Build skills: \`bun scripts/build-skills.ts\`.

Pre-commit check: \`bun scripts/repo-check.ts\` (covers 13 consistency gates:
tests, typecheck, lint, build reconciliation, dead commands, flow conformance,
comment bans, orphan exports, status lifecycle closure, and more).

Search before building. Verify API behavior, framework defaults, and library
semantics — never from memory.`;
}
