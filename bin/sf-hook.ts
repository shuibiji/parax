// sf-hook.ts — PreToolUse hook 入口(I10)。极轻:只 import safety + node 内置,不拉整引擎
// (每条 Bash/Write/Edit 都 spawn 一次)。解析 hook JSON → 调 safety 判定 → 输出 decision({} = 放行)。
// 由 hooks/hooks.json 调用:`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-hook.ts careful-check|freeze-check`。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { checkFreeze, checkCareful } from "../lib/write-guard.ts";

/** freeze 状态文件绝对路径(与 paths.DATA_ROOT 一致;此处内联避免拉太多 lib 依赖)。 */
const FREEZE_STATE = `${homedir()}/.strictest-father/freeze-dir.txt`;

/** Claude Code hook decision:空对象 = 放行;deny = 硬拦;ask = 弹确认。 */
type HookDecision = Record<string, never> | { permissionDecision: "deny" | "ask"; message: string };

/**
 * freeze hook(Write/Edit):写目标在冻结边界外则硬拦(fail-closed),否则放行。
 * @param boundary 冻结边界绝对路径;null = 未冻结
 * @param filePath 本次写入的目标文件;null = 非文件操作
 * @param stateFile 状态文件自身路径(始终放行,否则无法解冻)
 * @returns 空对象 = 放行;否则 deny + 提示
 */
export function freezeDecision(boundary: string | null, filePath: string | null, stateFile?: string): HookDecision {
  if (checkFreeze(boundary, filePath, stateFile) !== "DENY") {return {};}
  // 区分"边界非法/payload 缺失(fail-closed)" 与 "真越界",避免打出误导性的 "null"。
  const message = filePath
    ? `[freeze] write to "${filePath}" blocked: outside the frozen boundary "${boundary}". Use /unfreeze to lift.`
    : `[freeze] write blocked (fail-closed): frozen boundary "${boundary}" is invalid or the hook payload is malformed. Use /unfreeze to lift.`;
  return { permissionDecision: "deny", message };
}

/** careful hook(Bash):破坏性命令弹确认(软,可继续),否则放行。 */
export function carefulDecision(command: string | null): HookDecision {
  return checkCareful(command) === "ASK"
    ? { permissionDecision: "ask", message: `[careful] potentially destructive command: ${command}. Confirm to proceed.` }
    : {};
}

/** 读当前 freeze 边界(状态文件不存在 → null = 未冻结)。 */
function readBoundary(): string | null {
  if (!existsSync(FREEZE_STATE)) {return null;}
  return readFileSync(FREEZE_STATE, "utf8").trim() || null;
}

/** CLI 入口:`sf-hook.ts <careful-check|freeze-check>`,从 stdin 读 hook JSON,输出 decision。 */
async function main(): Promise<void> {
  const mode = process.argv[2];
  let input: { tool_input?: { command?: string; file_path?: string } } = {};
  try {
    input = JSON.parse(await Bun.stdin.text());
  } catch {
    // payload 损坏:careful 放行(不拦正常命令),freeze 硬拦(fail-closed,不确认的写操作不放行)
    if (mode === "freeze-check") {
      process.stdout.write(JSON.stringify({ permissionDecision: "deny", message: "[freeze] hook payload is malformed — denying write (fail-closed)." }));
      return;
    }
  }
  let decision: HookDecision = {};
  if (mode === "careful-check") {
    decision = carefulDecision(input.tool_input?.command ?? null);
  } else if (mode === "freeze-check") {
    decision = freezeDecision(readBoundary(), input.tool_input?.file_path ?? null, FREEZE_STATE);
  } else {
    process.stderr.write(`sf-hook: unknown mode "${mode}" (careful-check|freeze-check)\n`);
    process.exit(1);
  }
  process.stdout.write(JSON.stringify(decision));
}

if (import.meta.main) {void main();}
