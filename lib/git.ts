// git.ts — 分支 delta 改动文件列表(sf-diff-scope 用)。git 缺失/非仓库 → 安全默认 [],不抛、不阻断。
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
