/**
 * @fileoverview /freeze 的 PreToolUse hook 脚本。
 * 由 hooks/hooks.json 在每次 Write/Edit 时调用,读 hook JSON payload 判是否在冻结边界内。
 * 用法: bun bin/parax-freeze.ts (从 stdin 读 hook JSON)
 * 本壳只管 I/O 层的两种损坏(payload 坏 / 状态文件坏),都硬拦;
 * 正常判定与文案走 lib/hook-guards.ts 的 freezeDecision,唯一出处。
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { freezeDecision } from "../lib/hook-guards.ts";

/** freeze 状态文件(~/.tenet/freeze-dir.txt)。 */
const FREEZE_STATE = `${homedir()}/.tenet/freeze-dir.txt`;

/**
 * 读冻结状态。三态:文件不存在 = 未冻结;有内容 = 冻结中(边界);
 * 存在但空 = 冻结过、边界损坏 —— 必须区分,折叠成"未冻结"会让截断的状态文件静默解除冻结。
 */
function readFreezeState(): { frozen: boolean; boundary: string | null } {
  if (!existsSync(FREEZE_STATE)) {
    return { frozen: false, boundary: null };
  }
  const b = readFileSync(FREEZE_STATE, "utf8").trim();
  return { frozen: true, boundary: b.length > 0 ? b : null };
}

async function main(): Promise<void> {
  let input: { tool_input?: { file_path?: string } } = {};
  try {
    input = JSON.parse(await Bun.stdin.text());
  } catch {
    // payload 损坏 → 硬拦(fail-closed)
    process.stdout.write(
      JSON.stringify({
        permissionDecision: "deny",
        message:
          "[freeze] hook payload is malformed — denying write (fail-closed). Use /unfreeze to lift.",
      }),
    );
    return;
  }

  const { frozen, boundary } = readFreezeState();
  if (!frozen) {
    // 未冻结 = 零开销放行(不输出 permissionDecision,宿主依约放行)
    process.stdout.write(JSON.stringify({}));
    return;
  }
  if (boundary === null) {
    // 冻结过但状态文件内容为空(截断/损坏)→ 硬拦,不当"未冻结"放行
    process.stdout.write(
      JSON.stringify({
        permissionDecision: "deny",
        message:
          "[freeze] freeze state file exists but is empty (corrupted) — denying write (fail-closed). Use /unfreeze to lift.",
      }),
    );
    return;
  }
  const filePath = input.tool_input?.file_path ?? null;
  process.stdout.write(JSON.stringify(freezeDecision(boundary, filePath, FREEZE_STATE)));
}

main().catch((e) => {
  process.stderr.write(`[freeze] ${(e as Error).message}\n`);
  process.stdout.write(
    JSON.stringify({
      permissionDecision: "deny",
      message: "[freeze] unexpected error — denying write (fail-closed).",
    }),
  );
});
