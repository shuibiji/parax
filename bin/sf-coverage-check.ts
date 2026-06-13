// sf-coverage-check.ts — 对账:plan.md 的前提/红线 vs scenarios.md 的场景覆盖。
// 用法:bun sf-coverage-check.ts <plan.md路径> <scenarios.md路径>
// 只给 LLM 当参考资料,不判 PASS/FAIL(覆盖够不够由 scenarios Step 4 判)。
// 退出码:0 = 正常;1 = 文件读不了。
import { existsSync, readFileSync } from "node:fs";

interface CoverageInfo {
  premises: { confirmed: number; revised: number; rejected: number; total: number };
  constraints: number;
  scenarios: { happyPath: number; boundary: number; failure: number; invalidInput: number; total: number };
}

/** 从 plan.md 的 ## Premises 段提取 ✅/⚠️/❌ 计数。 */
function countPremises(text: string): CoverageInfo["premises"] {
  let confirmed = 0, revised = 0, rejected = 0;
  for (const line of text.split("\n")) {
    if (/\bconfirmed\b/i.test(line)) { confirmed++; }
    else if (/\brevised\b/i.test(line)) { revised++; }
    else if (/\brejected\b/i.test(line)) { rejected++; }
  }
  return { confirmed, revised, rejected, total: confirmed + revised + rejected };
}

/** 从 plan.md 的 ## Constraints 段提取约束条数(每行 `- ` 开头算一条)。 */
function countConstraints(text: string): number {
  let count = 0;
  for (const line of text.split("\n")) {
    if (/^\s*-\s/.test(line) && !/^\s*-\s*none/i.test(line)) { count++; }
  }
  return count;
}

/** 从 scenarios.md 提取每个段的场景块数(### S<n>:)。 */
function countScenarios(text: string): CoverageInfo["scenarios"] {
  const happyPath = countInSection(text, "## Happy Path");
  const boundary = countInSection(text, "## Boundary");
  const failure = countInSection(text, "## Failure");
  const invalidInput = countInSection(text, "## Invalid Input");
  return {
    happyPath, boundary, failure, invalidInput,
    total: happyPath + boundary + failure + invalidInput,
  };
}

/** 取某 ## 段下面的 ### S<n>: 块数。 */
function countInSection(text: string, header: string): number {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) { return 0; }
  let count = 0;
  for (let i = start + 1; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (/^##\s/.test(t)) { break; } // 到了下一个段
    if (/^###\s+S\d+:/.test(t) && !/none/i.test(t)) { count++; }
  }
  return count;
}

function main(): void {
  const planPath = process.argv[2] ?? "";
  const scenariosPath = process.argv[3] ?? "";
  if (!planPath || !scenariosPath) {
    process.stderr.write("sf-coverage-check: usage: bun sf-coverage-check.ts <plan.md> <scenarios.md>\n");
    process.exit(1);
  }
  if (!existsSync(planPath) || !existsSync(scenariosPath)) {
    process.stderr.write("sf-coverage-check: file not found\n");
    process.exit(1);
  }

  const planText = readFileSync(planPath, "utf8");
  const scenariosText = readFileSync(scenariosPath, "utf8");

  const result: CoverageInfo = {
    premises: countPremises(planText),
    constraints: countConstraints(planText),
    scenarios: countScenarios(scenariosText),
  };

  process.stdout.write(JSON.stringify(result));
}

if (import.meta.main) { main(); }
