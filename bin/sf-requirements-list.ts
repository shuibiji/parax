// sf-requirements-list.ts — 列某项目下所有需求夹的元数据,吐 JSON。
// 用法:bun sf-requirements-list.ts <slug>
// 替代 plan-review/eng-review/autoplan Step 0 的手动 ls + read。
// 退出码:0 = 正常(含空数组);1 = 项目目录不存在。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { projectDir } from "../lib/paths.ts";
import { expandTilde } from "../lib/store.ts";

interface RequirementEntry {
  id: string;
  type: string;
  branch: string;
  title: string | null;
  hasPlan: boolean;
  hasPlanReview: boolean;
  hasEngReview: boolean;
  hasAutoplan: boolean;
  hasScenarios: boolean;
  reviewed: boolean;
}

/** 从 plan.md 取第一行标题(# 后面的文字)。 */
function readTitle(path: string): string | null {
  try {
    const text = readFileSync(path, "utf8");
    const m = text.match(/^# (.+)$/m);
    return m ? m[1]!.trim() : null;
  } catch {
    return null;
  }
}

function main(): void {
  const slug = process.argv[2] ?? "";
  const proj = expandTilde(projectDir(slug));
  if (!existsSync(proj)) {
    process.stderr.write(`sf-requirements-list: project dir not found: "${proj}"\n`);
    process.exit(1);
  }

  const entries: RequirementEntry[] = [];
  const dirs = readdirSync(proj, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const name of dirs) {
    const m = name.match(/^([a-z0-9_]+)-(feature|refactor|fix)-([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-(\d{8}-\d{6})$/);
    if (!m) { continue; }
    const reqDir = `${proj}/${name}`;
    const planPath = `${reqDir}/plan.md`;
    const hasPlan = existsSync(planPath);
    const hasPlanReview = existsSync(`${reqDir}/plan-review.md`);
    const hasEngReview = existsSync(`${reqDir}/eng-review.md`);
    const hasAutoplan = existsSync(`${reqDir}/autoplan.md`);
    const hasScenarios = existsSync(`${reqDir}/scenarios.md`);

    entries.push({
      id: name,
      type: m[2]!,
      branch: m[3]!,
      title: hasPlan ? readTitle(planPath) : null,
      hasPlan,
      hasPlanReview,
      hasEngReview,
      hasAutoplan,
      hasScenarios,
      reviewed: hasAutoplan || hasPlanReview || hasEngReview,
    });
  }

  // 按需求号里的时间倒序(最新的在上面)
  entries.sort((a, b) => b.id.localeCompare(a.id));
  process.stdout.write(JSON.stringify(entries));
}

if (import.meta.main) { main(); }
