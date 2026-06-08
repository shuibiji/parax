// sf-health.ts — 项目健康事实报告:测试/类型/lint + 结构可达性扫描。
// 用法:bun sf-health.ts <slug> [root]
// 消费方契约:stdout 输出 JSON 摘要;报告落盘到 ~/.strictest-father/projects/{slug}/health-report-{pid}.{json,md}。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildHealthReport, renderHealthMarkdown } from "../lib/repo-health.ts";
import { expandTilde } from "../lib/file-helpers.ts";
import { projectDir } from "../lib/paths.ts";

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
  const pid = process.pid;
  const jsonPath = join(dir, `health-report-${pid}.json`);
  const mdPath = join(dir, `health-report-${pid}.md`);
  writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  writeFileSync(mdPath, renderHealthMarkdown(report), "utf8");
  process.stdout.write(JSON.stringify({ json: jsonPath, markdown: mdPath, report }));
}

if (import.meta.main) {main();}
