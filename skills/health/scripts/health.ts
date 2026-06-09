// skills/health/scripts/health.ts — 项目健康事实报告:测试/类型/lint + 结构可达性扫描。
// 用法:bun skills/health/scripts/health.ts <slug> [root]
// 消费方契约:stdout 输出 JSON 摘要;报告落盘到 ~/.strictest-father/projects/{slug}/health-report-{pid}.{json,md}。
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildHealthReport, computeHealthDelta, renderHealthMarkdown, type HealthReport } from "../../../lib/repo-health.ts";
import { expandTilde } from "../lib/file-helpers.ts";
import { projectDir } from "../lib/paths.ts";

/** 读项目库里最新的一份既有 health 报告(本次写入前的"上一份");无或损坏 → null。 */
function loadPreviousReport(dir: string): HealthReport | null {
  let newest: { path: string; mtime: number } | null = null;
  try {
    for (const f of readdirSync(dir)) {
      if (!f.startsWith("health-report-") || !f.endsWith(".json")) {continue;}
      const path = join(dir, f);
      const mtime = statSync(path).mtimeMs;
      if (!newest || mtime > newest.mtime) {newest = { path, mtime };}
    }
    if (!newest) {return null;}
    return JSON.parse(readFileSync(newest.path, "utf8")) as HealthReport;
  } catch {
    return null;
  }
}

function main(): void {
  const slug = process.argv[2] ?? "";
  const root = process.argv[3] ?? process.cwd();
  if (!slug) {
    process.stderr.write("sf-health: missing slug\n");
    process.exit(1);
  }

  const report = buildHealthReport(root);
  const dir = expandTilde(projectDir(slug));
  mkdirSync(dir, { recursive: true });
  // 趋势:先读上一份(写入新报告前),给事实级差异。
  const delta = computeHealthDelta(loadPreviousReport(dir), report);
  const pid = process.pid;
  const jsonPath = join(dir, `health-report-${pid}.json`);
  const mdPath = join(dir, `health-report-${pid}.md`);
  writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  writeFileSync(mdPath, renderHealthMarkdown(report, delta), "utf8");
  process.stdout.write(JSON.stringify({ json: jsonPath, markdown: mdPath, report, delta }));
}

if (import.meta.main) {main();}
