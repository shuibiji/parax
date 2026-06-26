/**
 * @fileoverview 自动检测 codex 应用模式:有 diff → review,无 diff → ask。
 * 用法: bun tenet-codex-detect.ts
 */
import { execFileSync } from "node:child_process";

/** 安全调 git:execFileSync arg 数组消除 shell 注入,失败回空串。 */
function git(args: string[]): string {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function main(): void {
  // 取远端默认分支名(origin/HEAD → 末段)
  const ref = git(["symbolic-ref", "refs/remotes/origin/HEAD"]);
  let base = ref.match(/([^/]+)$/)?.[1] ?? "";

  // 回退:试 main/master
  if (!base) {
    for (const b of ["main", "master"]) {
      if (git(["rev-parse", "--verify", b])) {
        base = b;
        break;
      }
    }
  }

  // 最终回退:硬编码 main
  if (!base) {
    base = "main";
  }

  // 试 origin/base diff,失败回退 base diff(本地无远端时)
  const out =
    git(["diff", `origin/${base}`, "--stat"]) ||
    git(["diff", base, "--stat"]);

  const diff_exists = out.trim().length > 0;
  process.stdout.write(
    JSON.stringify({ diff_exists, suggested_mode: diff_exists ? "review" : "ask" }),
  );
}

if (import.meta.main) {
  main();
}
