// check-freeze.ts — /freeze 的 PreToolUse hook 脚本。
// 由 hooks/hooks.json 在每次 Write/Edit 时调用,读 hook JSON payload 判是否在冻结边界内。
// 用法: bun skills/freeze/scripts/check-freeze.ts (从 stdin 读 hook JSON)
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { checkFreeze } from "../../../lib/write-guard.ts";

/** freeze 状态文件(~/.strictest-father/freeze-dir.txt)。 */
const FREEZE_STATE = `${homedir()}/.strictest-father/freeze-dir.txt`;

/** 读当前冻结边界(文件不存在 → null)。 */
function readBoundary(): string | null {
  if (!existsSync(FREEZE_STATE)) return null;
  return readFileSync(FREEZE_STATE, "utf8").trim() || null;
}

async function main(): Promise<void> {
  let input: { tool_input?: { file_path?: string } } = {};
  try {
    input = JSON.parse(await Bun.stdin.text());
  } catch {
    // payload 损坏 → 硬拦(fail-closed)
    process.stdout.write(JSON.stringify({
      permissionDecision: "deny",
      message: "[freeze] hook payload is malformed — denying write (fail-closed). Use /unfreeze to lift.",
    }));
    return;
  }

  const boundary = readBoundary();
  const filePath = input.tool_input?.file_path ?? null;

  if (checkFreeze(boundary, filePath, FREEZE_STATE) !== "DENY") {
    process.stdout.write(JSON.stringify({})); // PASS
    return;
  }
  process.stdout.write(JSON.stringify({
    permissionDecision: "deny",
    message: boundary
      ? `[freeze] write to "${filePath}" blocked: outside the frozen boundary "${boundary}". Use /unfreeze to lift.`
      : `[freeze] write blocked (fail-closed): frozen boundary is invalid or payload is malformed. Use /unfreeze to lift.`,
  }));
}

main();
