// sf-codex-detect.ts — 检测 git diff + plan 文件, 建议 codex 模式。
// 用法: bun auto-detect.ts [root]
// stdout: JSON {diff_exists, plan_exists, plan_file, suggested_mode}
// suggested_mode ∈ {"review", "consult", "ask"}:与真实模式对齐(review/challenge/consult);
//   "ask" 表示无建议、让用户选。challenge 不自动建议(对抗是用户主动选择,无法从仓库状态推断)。

import { execSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export interface AutoDetectResult {
  diff_exists: boolean;
  plan_exists: boolean;
  plan_file: string | null;
  suggested_mode: "review" | "consult" | "ask";
}

/** 解析 slug(轻量版,跟 sf-slug.ts 保持一致)。 */
function resolveSlug(root: string): string {
  try {
    const url = execSync("git remote get-url origin", { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const m = url.match(/[:/]([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (m) {return `${m[1]}-${m[2]}`;}
  } catch { /* no remote */ }
  return root.split("/").pop() ?? "unknown";
}

/** 核心逻辑:diffFn/planFn 可注入供测试。 */
export function autoDetectAction(
  diffFn: () => string = () => {
    try {
      return execSync("git diff --stat", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { return ""; }
  },
  planFn: () => string | null = () => {
    const slug = resolveSlug(process.cwd());
    const dir = join(homedir(), ".strictest-father", "projects", slug);
    if (!existsSync(dir)) {return null;}
    const files = readdirSync(dir)
      .filter((f) => f.endsWith("-design-") || f.includes("-design-"))
      .filter((f) => !f.includes("review-restore"))
      .sort()
      .reverse();
    return files[0] ?? null;
  },
): AutoDetectResult {
  let diff_output = "";
  try { diff_output = diffFn(); } catch { /* diff failed → no diff */ }
  const diff_exists = diff_output.trim().length > 0;

  let plan_file: string | null = null;
  try { plan_file = planFn(); } catch { /* plan lookup failed */ }
  const plan_exists = plan_file !== null && plan_file.trim().length > 0;

  // 对齐真实模式:有 diff → review;无 diff 有 plan → consult(开放讨论 plan);都没有 → ask。
  let suggested_mode: AutoDetectResult["suggested_mode"];
  if (diff_exists) { suggested_mode = "review"; }
  else if (plan_exists) { suggested_mode = "consult"; }
  else { suggested_mode = "ask"; }

  return { diff_exists, plan_exists, plan_file, suggested_mode };
}

function main(): void {
  process.stdout.write(JSON.stringify(autoDetectAction()));
  process.exit(0);
}

if (import.meta.main) { main(); }
