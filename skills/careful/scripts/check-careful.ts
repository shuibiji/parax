// check-careful.ts — /careful 的 PreToolUse hook 脚本。
// 由 hooks/hooks.json 在每次 Bash 时调用,读 hook JSON payload 判是否为破坏性命令。
// 用法: bun skills/careful/scripts/check-careful.ts (从 stdin 读 hook JSON)
import { checkCareful } from "../../../lib/write-guard.ts";

async function main(): Promise<void> {
  let input: { tool_input?: { command?: string } } = {};
  try {
    input = JSON.parse(await Bun.stdin.text());
  } catch {
    // payload 损坏 → 放行(不拦正常命令)
    process.stdout.write(JSON.stringify({}));
    return;
  }

  const command = input.tool_input?.command ?? null;
  if (checkCareful(command) !== "ASK") {
    process.stdout.write(JSON.stringify({})); // PASS
    return;
  }
  process.stdout.write(JSON.stringify({
    permissionDecision: "ask",
    message: `[careful] "${command}" looks destructive. Proceed? (use /unfreeze to lift)`,
  }));
}

main();
