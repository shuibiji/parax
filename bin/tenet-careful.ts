/**
 * @fileoverview /careful 的 PreToolUse hook 脚本。
 * 由 hooks/hooks.json 在每次 Bash 时调用,读 hook JSON payload 判是否为破坏性命令。
 * 用法: bun bin/tenet-careful.ts (从 stdin 读 hook JSON)
 * 判定与文案走 lib/hook-guards.ts 的 carefulDecision,唯一出处;本壳只管 stdin I/O。
 */
import { carefulDecision } from "../lib/hook-guards.ts";

async function main(): Promise<void> {
  let input: { tool_input?: { command?: string } } = {};
  try {
    input = JSON.parse(await Bun.stdin.text());
  } catch {
    // payload 损坏 → 放行(careful 是软闸:拦错正常命令的代价高于漏问一次)
    process.stdout.write(JSON.stringify({}));
    return;
  }
  process.stdout.write(JSON.stringify(carefulDecision(input.tool_input?.command ?? null)));
}

main().catch((e) => {
  process.stderr.write(`[careful] ${(e as Error).message}\n`);
  // 异常 → 放行(careful 是软闸:拦错正常命令的代价高于漏问一次)
  process.stdout.write(JSON.stringify({}));
});
