#!/usr/bin/env bun
/**
 * @fileoverview diff-scope CLI 入口:从本计划的 tag 提交析出改动域。
 * 用法: bun diff-scope.ts --plan <plan-id> [root]
 * 核心逻辑在 lib/scope-engine.ts。
 */
import { isPlanId } from "../lib/project-paths.ts";
import { computePlanScope } from "../lib/scope-engine.ts";

const args = process.argv.slice(2);
const planIdx = args.indexOf("--plan");
if (planIdx < 0) {
  process.stderr.write("diff-scope: usage: diff-scope.ts --plan <plan-id> [root]\n");
  process.exit(1);
}
const planId = args[planIdx + 1] ?? "";
if (!isPlanId(planId)) {
  process.stderr.write(
    `diff-scope: --plan needs a valid plan-id (USER-BRANCH-YYYYMMDD-HHMMSS), got "${planId}"\n`,
  );
  process.exit(1);
}
const root =
  args.find((a, i) => i !== planIdx && i !== planIdx + 1 && !a.startsWith("--")) ?? process.cwd();
try {
  process.stdout.write(JSON.stringify(computePlanScope(planId, root)));
} catch (err: unknown) {
  process.stderr.write(`diff-scope: ${(err as Error).message}\n`);
  process.exit(1);
}
