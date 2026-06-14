/**
 * @fileoverview 检测当前仓库有没有"待处理的改动",给光秃秃 /codex 建议模式。
 * 用法: bun sf-codex-detect.ts
 * stdout: JSON {diff_exists, suggested_mode}
 *   suggested_mode ∈ {"review","ask"}:有改动 → review(也可 challenge);没有 → ask(开放 consult)。
 * 只用通用 git,不碰任何流水线产物 —— codex 是独立 skill。
 * challenge 永不自动建议(对抗是用户主动选择,无法从仓库状态推断)。
 */
import { execSync } from "node:child_process";

export interface AutoDetectResult {
  diff_exists: boolean;
  suggested_mode: "review" | "ask";
}

/** 跑一条 git,失败 / 无 git / 非仓库 → 空串(全程不抛)。 */
function git(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** base 分支名:origin 默认分支 → main → master → 兜底 main。 */
function resolveBase(): string {
  const ref = git("git symbolic-ref refs/remotes/origin/HEAD"); // refs/remotes/origin/<name>
  const m = ref.match(/([^/]+)$/);
  if (m) { return m[1]!; }
  for (const b of ["main", "master"]) {
    if (git(`git rev-parse --verify ${b}`)) { return b; }
  }
  return "main";
}

/**
 * 默认 diff 探测:对着 base 两点比(覆盖 已提交 + 已暂存 + 未暂存),origin/<base> 优先、退本地 <base>。
 * 两点 `git diff <base>` = base 提交 vs 当前工作树,一条命令同时覆盖三种状态(未跟踪文件不算待审)。
 */
function defaultDiff(): string {
  const base = resolveBase();
  return git(`git diff origin/${base} --stat`) || git(`git diff ${base} --stat`);
}

/** 核心逻辑:diffFn 可注入供测试。有活 → review,没活 → ask。 */
export function autoDetectAction(diffFn: () => string = defaultDiff): AutoDetectResult {
  let out = "";
  try { out = diffFn(); } catch { /* git 不可用 → 当无改动 */ }
  const diff_exists = out.trim().length > 0;
  return { diff_exists, suggested_mode: diff_exists ? "review" : "ask" };
}

function main(): void {
  process.stdout.write(JSON.stringify(autoDetectAction()));
  process.exit(0);
}

if (import.meta.main) { main(); }
