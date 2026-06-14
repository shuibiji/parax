/**
 * @fileoverview PreToolUse hook 的判定内核:freeze(写越界 deny,fail-closed)+ careful(破坏性命令 ask)。
 * 纯判定 + 决策包装:check* 是核心逻辑,freezeDecision/carefulDecision 是 hook 消费方的一站式入口。
 */

import { isAbsolute, resolve, relative } from "node:path";

/** Claude Code hook decision:空对象 = 放行;deny = 硬拦;ask = 弹确认。 */
export type HookDecision = Record<string, never> | { permissionDecision: "deny" | "ask"; message: string };

/**
 * freeze hook(Write/Edit):写目标在冻结边界外则硬拦(fail-closed),否则放行。
 * @param boundary 冻结边界绝对路径;null = 未冻结
 * @param filePath 本次写入的目标文件;null = 非文件操作
 * @param stateFile 状态文件自身路径(始终放行,否则无法解冻)
 */
export function freezeDecision(boundary: string | null, filePath: string | null, stateFile?: string): HookDecision {
  if (checkFreeze(boundary, filePath, stateFile) !== "DENY") { return {}; }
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

// ── freeze:目录写边界(Write/Edit),硬拦,fail-closed ───────────────────
/**
 * @param boundary 冻结边界绝对路径;null/"" = 未冻结
 * @param filePath 目标文件;null = 非文件操作
 * @param stateFile 状态文件自身路径(始终放行,否则无法管理冻结)
 */
export function checkFreeze(
  boundary: string | null,
  filePath: string | null,
  stateFile?: string,
): "PASS" | "DENY" {
  if (!boundary) {return "PASS";} // 未冻结 = 零开销
  if (boundary === "/" || !isAbsolute(boundary)) {return "DENY";} // 配置损坏/非法 → fail-closed
  if (!filePath) {return "PASS";} // 非文件操作工具
  if (stateFile && filePath === stateFile) {return "PASS";} // 状态文件自身
  // 归一化后用 relative 判定真正的"在边界内"——避免 /repo 误放行 /repo2(同前缀不同目录),
  // 以及 .. 逃逸(resolve 把 ../ 归一化掉)。fail-closed。
  const b = resolve(boundary);
  const f = resolve(filePath);
  if (f === b) {return "PASS";}
  const rel = relative(b, f);
  const inside = rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
  return inside ? "PASS" : "DENY";
}

// ── careful:破坏性命令(每条 Bash),软拦 ask,用户可继续 ─────────────────
const RM_WHITELIST = ["node_modules", "dist", ".next", "build", "target", "coverage", "__pycache__", ".cache", ".turbo"];

/** Bash 命令破坏性判定:命中 → ASK(软,可继续);否则 PASS。 */
export function checkCareful(command: string | null): "PASS" | "ASK" {
  if (!command || command.trim().length === 0) {return "PASS";}
  const cmd = command;

  // rm(含 -f/-rf/--force/--recursive):任何非白名单目标的删除都拦。
  // plain rm 仅在 rm 作为命令时拦(行首/分隔符/sudo 后),不误伤 `git rm`/`npm rm` 这类子命令。
  if (/\brm\s+(-[a-z]*[rf][a-z]*|--recursive|--force)\b/i.test(cmd) ||
      /(?:^|[|&;]\s*|\bsudo\s+)rm\s+[^-]/i.test(cmd)) {
    if (/(&&|\|\||;)/.test(cmd)) {return "ASK";} // 含 shell 操作符,无法可靠拆目标 → 保守
    // 拆出 rm 的目标
    const targets = cmd
      .replace(/.*\brm\s+(?:-[a-z]*\s+|--recursive\s+)*/i, "")
      .split(/\s+/)
      .filter((t) => t.length > 0 && !t.startsWith("-"));
    for (const t of targets) {
      if (t.includes("..")) {return "ASK";} // 含 .. 不安全
      if (/[$`{}*?~]/.test(t)) {return "ASK";} // shell 变量/通配/家目录展开,无法可靠判定 → 保守
      const head = t.replace(/^\.?\//, "").split("/")[0]!;
      if (!RM_WHITELIST.includes(head)) {return "ASK";} // 非白名单目标
    }
    return "PASS"; // 全是构建产物白名单
  }

  // 其余破坏性模式
  if (/\b(DROP\s+(TABLE|DATABASE)|TRUNCATE)\b/i.test(cmd)) {return "ASK";}
  if (/\bgit\s+push\b.*(--force\b|(^|\s)-f\b)/i.test(cmd) && !/--force-with-lease/.test(cmd)) {return "ASK";}
  if (/\bgit\s+reset\s+--hard\b/i.test(cmd)) {return "ASK";}
  if (/\bgit\s+(checkout|restore)\s+\.(\s|$)/i.test(cmd)) {return "ASK";}
  if (/\bkubectl\s+delete\b/i.test(cmd)) {return "ASK";}
  if (/\bdocker\s+(rm\s+-f|container\s+rm|rmi\s+-f|system\s+prune|volume\s+rm|network\s+rm)\b/i.test(cmd)) {return "ASK";}

  return "PASS";
}
