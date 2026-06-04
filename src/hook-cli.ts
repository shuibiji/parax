// hook-cli.ts — PreToolUse hook 入口(I10)。极轻:只 import safety,不拉整引擎(每条命令都 spawn)。
// 解析 hook JSON → 调 safety 判定 → 返回 Claude Code 期望的 decision 对象({} = 放行)。
import { checkFreeze, checkCareful } from "./safety.ts";

/** Claude Code hook decision:空对象 = 放行;deny = 硬拦;ask = 弹确认。 */
type HookDecision = Record<string, never> | { permissionDecision: "deny" | "ask"; message: string };

/** freeze hook(Write/Edit):边界外硬拦(fail-closed),否则放行。 */
export function freezeDecision(boundary: string | null, filePath: string | null, stateFile?: string): HookDecision {
  return checkFreeze(boundary, filePath, stateFile) === "DENY"
    ? { permissionDecision: "deny", message: `[freeze] write blocked: "${filePath}" is outside the frozen boundary "${boundary}". Use /unfreeze to lift.` }
    : {};
}

/** careful hook(Bash):破坏性命令弹确认(软,可继续),否则放行。 */
export function carefulDecision(command: string | null): HookDecision {
  return checkCareful(command) === "ASK"
    ? { permissionDecision: "ask", message: `[careful] potentially destructive command: ${command}. Confirm to proceed.` }
    : {};
}
