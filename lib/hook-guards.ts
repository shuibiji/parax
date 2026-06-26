/**
 * @fileoverview PreToolUse hook 的判定内核:freeze(写越界 deny,fail-closed)+ careful(破坏性命令 ask)。
 * 纯判定 + 决策包装:check* 是核心逻辑,freezeDecision/carefulDecision 是 hook 消费方的一站式入口。
 */

import { isAbsolute, resolve, relative } from "node:path";

/** Claude Code hook decision:空对象 = 放行;deny = 硬拦;ask = 弹确认。 */
type HookDecision = Record<string, never> | { permissionDecision: "deny" | "ask"; message: string };

/** 构建产物目录白名单:rm -rf 这些不拦。 */
const RM_WHITELIST = [
  "node_modules",
  "dist",
  ".next",
  "build",
  "target",
  "coverage",
  "__pycache__",
  ".cache",
  ".turbo",
];

/**
 * freeze hook(Write/Edit):写目标在冻结边界外则硬拦(fail-closed),否则放行。
 * @param boundary 冻结边界绝对路径;null = 未冻结
 * @param filePath 本次写入的目标文件;null = 非文件操作
 * @param stateFile 状态文件自身路径(始终放行,否则无法解冻)
 */
export function freezeDecision(
  boundary: string | null,
  filePath: string | null,
  stateFile?: string,
): HookDecision {
  if (checkFreeze(boundary, filePath, stateFile) !== "DENY") {
    return {};
  }
  const message = filePath
    ? `[freeze] write to "${filePath}" blocked: outside the frozen boundary "${boundary}". Use /unfreeze to lift.`
    : `[freeze] write blocked (fail-closed): frozen boundary "${boundary}" is invalid or the hook payload is malformed. Use /unfreeze to lift.`;
  return { permissionDecision: "deny", message };
}

/** careful hook(Bash):破坏性命令弹确认(软,可继续),否则放行。 */
export function carefulDecision(command: string | null): HookDecision {
  return checkCareful(command) === "ASK"
    ? {
        permissionDecision: "ask",
        message: `[careful] potentially destructive command: ${command}. Confirm to proceed.`,
      }
    : {};
}

/**
 * freeze 判定:写目标在冻结边界外则硬拦(DENY),否则放行(PASS)。fail-closed。
 * @param boundary 冻结边界绝对路径;null = 未冻结
 * @param filePath 本次写入的目标文件;null = 非文件操作
 * @param stateFile 状态文件自身路径(始终放行,否则无法管理冻结)
 */
function checkFreeze(
  boundary: string | null,
  filePath: string | null,
  stateFile?: string,
): "PASS" | "DENY" {
  if (!boundary) {
    // 未冻结,零开销
    return "PASS";
  }
  if (boundary === "/" || !isAbsolute(boundary)) {
    // 边界非法 → 硬拦,不静默放行
    return "DENY";
  }
  if (!filePath) {
    // 非文件操作工具(如 Bash),不拦
    return "PASS";
  }
  if (stateFile && filePath === stateFile) {
    // 状态文件自身,始终可写
    return "PASS";
  }
  // 归一化路径后用 relative 判定包含关系:
  // resolve 消灭 ../ 逃逸;relative 用 .. 起头的相对路径 = 在边界外。
  // 同前缀不同目录(如 /repo 和 /repo2)不会被误判为包含。
  const b = resolve(boundary);
  const f = resolve(filePath);
  if (f === b) {
    return "PASS";
  }
  const rel = relative(b, f);
  const inside = rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
  return inside ? "PASS" : "DENY";
}

/** Bash 命令破坏性判定:命中 → ASK(软拦,用户可继续);否则 PASS。 */
function checkCareful(command: string | null): "PASS" | "ASK" {
  if (!command || command.trim().length === 0) {
    return "PASS";
  }
  const cmd = command;

  // rm:非白名单目标 → 拦。plain rm 只在行首/管道分隔/sudo 后拦截,不误伤 git rm/npm rm。
  if (
    /\brm\s+(-[a-z]*[rf][a-z]*|--recursive|--force)\b/i.test(cmd) ||
    /(?:^|[|&;]\s*|\bsudo\s+)rm\s+[^-]/i.test(cmd)
  ) {
    if (/(&&|\|\||;)/.test(cmd)) {
      // 含 shell 操作符,无法可靠拆目标,保守拦
      return "ASK";
    }
    const targets = cmd
      .replace(/.*\brm\s+(?:-[a-z]*\s+|--recursive\s+)*/i, "")
      .split(/\s+/)
      .filter((t) => t.length > 0 && !t.startsWith("-"));
    for (const t of targets) {
      if (t.includes("..")) {
        // 含 .. 路径遍历,不安全
        return "ASK";
      }
      if (/[$`{}*?~]/.test(t)) {
        // shell 展开符,无法静态判定
        return "ASK";
      }
      const head = t.replace(/^\.?\//, "").split("/")[0]!;
      if (!RM_WHITELIST.includes(head)) {
        // 非白名单目标
        return "ASK";
      }
    }
    // 全是构建产物白名单
    return "PASS";
  }

  // 数据库破坏
  if (/\b(DROP\s+(TABLE|DATABASE)|TRUNCATE)\b/i.test(cmd)) {
    return "ASK";
  }
  // git 强制推送(不含 --force-with-lease)
  if (/\bgit\s+push\b.*(--force\b|(^|\s)-f\b)/i.test(cmd) && !/--force-with-lease/.test(cmd)) {
    return "ASK";
  }
  // git 硬重置
  if (/\bgit\s+reset\s+--hard\b/i.test(cmd)) {
    return "ASK";
  }
  // git 丢弃本地修改
  if (/\bgit\s+(checkout|restore)\s+\.(\s|$)/i.test(cmd)) {
    return "ASK";
  }
  // k8s 删除资源
  if (/\bkubectl\s+delete\b/i.test(cmd)) {
    return "ASK";
  }
  // docker 强制删除/清理
  if (
    /\bdocker\s+(rm\s+-f|container\s+rm|rmi\s+-f|system\s+prune|volume\s+rm|network\s+rm)\b/i.test(
      cmd,
    )
  ) {
    return "ASK";
  }

  return "PASS";
}
