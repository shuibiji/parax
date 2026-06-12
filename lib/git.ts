// git.ts — git 物证层:分支 diff / 工作区净检 / 带号提交查询(diff-scope + 提交闸共用)。git 缺失/非仓库 → 安全默认 [],不抛、不阻断。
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

/**
 * base...HEAD(分支 delta,从 merge-base)的改动文件列表。用 -z + \0 分隔,正确处理含换行的路径。
 * @param base 基准 ref(如 main)
 * @param cwd 可选工作目录
 * @returns 改动文件路径数组;git 不可用/失败 → [](降级,不回退到脏工作树)
 */
export function diffNameOnly(base: string, cwd?: string): string[] {
  const out = git(["diff", "-z", "--name-only", `${base}...HEAD`], cwd);
  return out ? out.split("\0").filter((l) => l.length > 0) : [];
}

/**
 * 工作区是否干净(无未提交改动,含未跟踪文件)。提交闸用:盖 done / 领新任务的前置。
 * fail-closed:git 不可用/非仓库 → false(没有物证就不放行,与 diffNameOnly 的降级方向相反)。
 */
export function worktreeClean(cwd?: string): boolean {
  const out = git(["status", "--porcelain"], cwd);
  return out !== null && out.length === 0;
}

/**
 * 历史里是否存在提交信息含指定标记(如 `[需求号-T001]`)的提交。done 闸的提交物证。
 * --fixed-strings:标记按字面匹配,方括号不会被当正则。fail-closed:git 不可用 → false。
 */
export function hasCommitWithToken(token: string, cwd?: string): boolean {
  const out = git(["log", "--oneline", "--fixed-strings", `--grep=${token}`], cwd);
  return out !== null && out.length > 0;
}
