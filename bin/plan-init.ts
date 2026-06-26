/**
 * @fileoverview 建计划夹 + 发号。stdout=计划号。非法/撞名 → exit 1。
 * 用法: bun plan-init.ts <slug> <branch> [user] [datetime]
 */
import { createPlan } from "../lib/plan-engine.ts";

function main(): void {
  const r = createPlan(
    process.argv[2] ?? "",
    process.argv[3] ?? "",
    process.argv[4] ?? process.env["USER"] ?? "",
    process.argv[5],
  );
  if ("error" in r) {
    process.stderr.write(`plan-init: ${r.error}\n`);
    process.exit(1);
  }
  process.stdout.write(r.id);
}
main();
