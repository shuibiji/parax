// repo-health.ts — 项目健康事实采集:运行时、命令、检查结果、报告渲染。
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { scanOrphanExports, type SymbolReachability } from "./orphan-scan.ts";

export type HealthStatus = "PASS" | "FAIL" | "SKIP";

export interface HealthCheckResult {
  name: "test" | "typecheck" | "lint";
  status: HealthStatus;
  command?: string;
  reason?: string;
  exitCode?: number;
}

export interface HealthReport {
  schemaVersion: 1;
  runtime: string;
  checks: HealthCheckResult[];
  structure: {
    orphanExports: SymbolReachability[];
    testOnlySymbols: SymbolReachability[];
    unknownSymbols: SymbolReachability[];
  };
}

/** 项目运行时检测。第一版优先服务当前 TS/Bun/Node 仓库,其他生态只降级标识。 */
export function detectRuntime(root: string): string {
  if (existsSync(join(root, "package.json"))) {return "node";}
  if (existsSync(join(root, "pyproject.toml")) || existsSync(join(root, "setup.py"))) {return "python";}
  if (existsSync(join(root, "go.mod"))) {return "go";}
  if (existsSync(join(root, "Cargo.toml"))) {return "rust";}
  return "unknown";
}

/** 从 package.json scripts 里读取健康检查命令。缺命令是 SKIP,不猜复杂默认值。 */
export function detectCommands(root: string): Record<HealthCheckResult["name"], string | null> {
  const out: Record<HealthCheckResult["name"], string | null> = { test: null, typecheck: null, lint: null };
  const pkg = join(root, "package.json");
  if (!existsSync(pkg)) {return out;}
  try {
    const json = JSON.parse(readFileSync(pkg, "utf8")) as { scripts?: Record<string, string> };
    out.test = json.scripts?.test ?? null;
    out.typecheck = json.scripts?.typecheck ?? null;
    out.lint = json.scripts?.lint ?? null;
  } catch {
    return out;
  }
  return out;
}

/** 运行单条健康命令。命令缺失记 SKIP;退出码非零只标该项 FAIL,不让整份报告崩掉。 */
export function runHealthCommand(name: HealthCheckResult["name"], command: string | null, root: string): HealthCheckResult {
  if (!command) {return { name, status: "SKIP", reason: "command not detected" };}
  const proc = Bun.spawnSync(["sh", "-lc", command], { cwd: root, stdout: "ignore", stderr: "ignore" });
  const exitCode = proc.exitCode;
  return { name, command, status: exitCode === 0 ? "PASS" : "FAIL", exitCode };
}

/** 构造完整健康报告。结构扫描只把 orphan/test-only/unknown 三类暴露给上层审计。 */
export function buildHealthReport(root: string): HealthReport {
  const runtime = detectRuntime(root);
  const commands = detectCommands(root);
  const checks = (Object.keys(commands) as HealthCheckResult["name"][]).map((name) => runHealthCommand(name, commands[name], root));
  const symbols = runtime === "node" ? scanOrphanExports(root) : [];
  return {
    schemaVersion: 1,
    runtime,
    checks,
    structure: {
      orphanExports: symbols.filter((s) => s.kind === "orphan"),
      testOnlySymbols: symbols.filter((s) => s.kind === "test-only"),
      unknownSymbols: symbols.filter((s) => s.kind === "unknown"),
    },
  };
}

/** 相邻两次 health 的事实级差异(无分数、无加权,只摆变化)。 */
export interface HealthDelta {
  previousFound: boolean;
  checkChanges: { name: string; from: HealthStatus; to: HealthStatus }[];
  structure: {
    orphanExports: [number, number];
    testOnlySymbols: [number, number];
    unknownSymbols: [number, number];
  };
}

/** 计算本次相对上一份报告的事实差异。无上一份时 previousFound=false、旧计数按 0 起。 */
export function computeHealthDelta(prev: HealthReport | null, cur: HealthReport): HealthDelta {
  const checkChanges: HealthDelta["checkChanges"] = [];
  for (const c of cur.checks) {
    const before = prev?.checks.find((p) => p.name === c.name);
    if (before && before.status !== c.status) {
      checkChanges.push({ name: c.name, from: before.status, to: c.status });
    }
  }
  const pair = (a: number | undefined, b: number): [number, number] => [a ?? 0, b];
  return {
    previousFound: prev !== null,
    checkChanges,
    structure: {
      orphanExports: pair(prev?.structure.orphanExports.length, cur.structure.orphanExports.length),
      testOnlySymbols: pair(prev?.structure.testOnlySymbols.length, cur.structure.testOnlySymbols.length),
      unknownSymbols: pair(prev?.structure.unknownSymbols.length, cur.structure.unknownSymbols.length),
    },
  };
}

/** 人读 markdown 报告。保持事实口径,不做分数判断;给了 delta 则附事实级趋势。 */
export function renderHealthMarkdown(report: HealthReport, delta?: HealthDelta): string {
  const lines = ["# Health Report", "", `Runtime: ${report.runtime}`, "", "## Checks"];
  for (const c of report.checks) {
    lines.push(`- ${c.name}: ${c.status}${c.command ? ` (${c.command})` : ""}${c.reason ? ` — ${c.reason}` : ""}`);
  }
  lines.push("", "## Structure");
  lines.push(`- orphan exports: ${report.structure.orphanExports.length}`);
  lines.push(`- test-only symbols: ${report.structure.testOnlySymbols.length}`);
  lines.push(`- unknown symbols: ${report.structure.unknownSymbols.length}`);
  if (delta) {
    lines.push("", "## Trend");
    if (!delta.previousFound) {
      lines.push("- no previous report (first run)");
    } else {
      for (const c of delta.checkChanges) {
        lines.push(`- ${c.name}: ${c.from} → ${c.to}`);
      }
      const struct = (label: string, p: [number, number]): string => `- ${label}: ${p[0]} → ${p[1]}`;
      lines.push(struct("orphan exports", delta.structure.orphanExports));
      lines.push(struct("test-only symbols", delta.structure.testOnlySymbols));
      lines.push(struct("unknown symbols", delta.structure.unknownSymbols));
    }
  }
  return lines.join("\n") + "\n";
}
