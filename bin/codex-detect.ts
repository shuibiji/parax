/**
 * @fileoverview 自动检测 codex 应用模式(review/ask)。stdout=JSON。
 * 用法: bun codex-detect.ts
 */
import { execFileSync } from "node:child_process";

function git(args: string[]): string {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

function main(): void {
  const ref = git(["symbolic-ref", "refs/remotes/origin/HEAD"]);
  let base = ref.match(/([^/]+)$/)?.[1] ?? "";
  if (!base) {
    for (const b of ["main", "master"]) {
      if (git(["rev-parse", "--verify", b])) {
        base = b;
        break;
      }
    }
  }
  if (!base) {
    base = "main";
  }
  const out = git(["diff", `origin/${base}`, "--stat"]) || git(["diff", base, "--stat"]);
  const diff_exists = out.trim().length > 0;
  process.stdout.write(
    JSON.stringify({ diff_exists, suggested_mode: diff_exists ? "review" : "ask" }),
  );
}
if (import.meta.main) { main(); }
