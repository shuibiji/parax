// git.ts — git 存在性检测 + 条件优雅降级(I2,D2)。git 缺失/非仓库 → 返回安全默认,不抛、不阻断。
import { spawnSync } from "node:child_process";

/** 跑一条 git 命令;成功返回 stdout(trim),失败/无 git → null。 */
function git(args: string[], cwd?: string): string | null {
  try {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  } catch {
    return null; // git 二进制不存在
  }
}

/** 是否在 git 工作树内。 */
export function isGitRepo(cwd?: string): boolean {
  return git(["rev-parse", "--is-inside-work-tree"], cwd) === "true";
}

/** 当前分支;不可用 → "unknown"(D2 降级)。 */
export function currentBranch(cwd?: string): string {
  return git(["branch", "--show-current"], cwd) || "unknown";
}

/** base...HEAD(分支 delta,从 merge-base)改动文件列表;失败 → [](降级,不回退到脏工作树)。
 *  用 -z + \0 分隔,正确处理含换行的路径。 */
export function diffNameOnly(base: string, cwd?: string): string[] {
  const out = git(["diff", "-z", "--name-only", `${base}...HEAD`], cwd);
  return out ? out.split("\0").filter((l) => l.length > 0) : [];
}

/** 短 SHA;不可用 → "NO_GIT"。 */
export function shortSha(cwd?: string): string {
  return git(["rev-parse", "--short", "HEAD"], cwd) || "NO_GIT";
}
