// health.test.ts — /health 的确定性事实采集与结构扫描。
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildHealthReport, computeHealthDelta, detectCommands, detectRuntime, renderHealthMarkdown, type HealthReport } from "../lib/repo-health.ts";
import { classifySymbolReachability, extractExports, scanOrphanExports } from "../lib/orphan-scan.ts";

function report(over: Partial<HealthReport> = {}): HealthReport {
  return {
    schemaVersion: 1, runtime: "node",
    checks: [{ name: "test", status: "PASS" }, { name: "typecheck", status: "PASS" }, { name: "lint", status: "SKIP" }],
    structure: { orphanExports: [], testOnlySymbols: [], unknownSymbols: [] },
    ...over,
  } as HealthReport;
}

describe("health factual trend (no score)", () => {
  test("无上一份 → previousFound false, 计数从 0 起", () => {
    const d = computeHealthDelta(null, report());
    expect(d.previousFound).toBe(false);
    expect(d.checkChanges).toEqual([]);
  });

  test("检查状态变化被记录 (PASS→FAIL)", () => {
    const prev = report();
    const cur = report({ checks: [{ name: "test", status: "FAIL" }, { name: "typecheck", status: "PASS" }, { name: "lint", status: "SKIP" }] });
    const d = computeHealthDelta(prev, cur);
    expect(d.previousFound).toBe(true);
    expect(d.checkChanges).toContainEqual({ name: "test", from: "PASS", to: "FAIL" });
    expect(d.checkChanges.find((c) => c.name === "typecheck")).toBeUndefined();
  });

  test("结构计数变化:orphan 0→2", () => {
    const cur = report({ structure: { orphanExports: [{} as never, {} as never], testOnlySymbols: [], unknownSymbols: [] } });
    const d = computeHealthDelta(report(), cur);
    expect(d.structure.orphanExports).toEqual([0, 2]);
  });

  test("无变化 → checkChanges 空, 计数相等", () => {
    const d = computeHealthDelta(report(), report());
    expect(d.checkChanges).toEqual([]);
    expect(d.structure.orphanExports).toEqual([0, 0]);
  });

  test("trend 渲进 markdown(事实, 无分数)", () => {
    const cur = report({ checks: [{ name: "test", status: "FAIL" }, { name: "typecheck", status: "PASS" }, { name: "lint", status: "SKIP" }] });
    const md = renderHealthMarkdown(cur, computeHealthDelta(report(), cur));
    expect(md).toContain("Trend");
    expect(md).toContain("test: PASS → FAIL");
    expect(md).not.toMatch(/\b\d+\/10\b/); // 不出现 N/10 分数
  });
});

function tmpRepo(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "sf-health-"));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("repo health command detection", () => {
  test("package scripts 检测 test/typecheck/lint", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "true", typecheck: "true", lint: "true" } }), "utf8");
      expect(detectRuntime(dir)).toBe("node");
      expect(detectCommands(dir)).toEqual({ test: "true", typecheck: "true", lint: "true" });
    } finally { cleanup(); }
  });

  test("缺命令 → health item SKIP", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "true" } }), "utf8");
      const report = buildHealthReport(dir);
      expect(report.checks.find((c) => c.name === "lint")?.status).toBe("SKIP");
      expect(report.checks.find((c) => c.name === "lint")?.reason).toContain("command not detected");
    } finally { cleanup(); }
  });

  test("命令失败 → 单项 FAIL,报告仍生成", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "false" } }), "utf8");
      const report = buildHealthReport(dir);
      expect(report.checks.find((c) => c.name === "test")?.status).toBe("FAIL");
      expect(renderHealthMarkdown(report)).toContain("test: FAIL");
    } finally { cleanup(); }
  });
});

describe("orphan scan", () => {
  test("导出符号只被测试引用 → test-only", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      mkdirSync(join(dir, "lib"));
      mkdirSync(join(dir, "test"));
      writeFileSync(join(dir, "lib", "format.ts"), "export function formatHealthReport() { return 'ok'; }\n", "utf8");
      writeFileSync(join(dir, "test", "format.test.ts"), "import { formatHealthReport } from '../lib/format';\nformatHealthReport();\n", "utf8");
      const [sym] = extractExports(join(dir, "lib", "format.ts"), dir);
      expect(classifySymbolReachability(dir, sym!).kind).toBe("test-only");
    } finally { cleanup(); }
  });

  test("动态字符串引用 → unknown,不算 orphan", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      mkdirSync(join(dir, "lib"));
      writeFileSync(join(dir, "lib", "scan.ts"), "export function dynamicEntry() { return 'ok'; }\n", "utf8");
      writeFileSync(join(dir, "consumer.ts"), "const name = 'dynamicEntry';\n", "utf8");
      const result = scanOrphanExports(dir).find((s) => s.name === "dynamicEntry");
      expect(result?.kind).toBe("unknown");
    } finally { cleanup(); }
  });

  // 真生产调用 + 测试文件里把符号当字符串提及:动态计数只算生产域,不应把真用到的符号拖成 unknown
  test("生产里真调用 + 测试里字符串提及 → 仍 prod-used", () => {
    const { dir, cleanup } = tmpRepo();
    try {
      mkdirSync(join(dir, "lib"));
      mkdirSync(join(dir, "test"));
      writeFileSync(join(dir, "lib", "core.ts"), "export function realUse() { return 1; }\n", "utf8");
      // 生产里恰好 1 次真引用;测试里把名字当字符串提 1 次。
      // 旧逻辑:concreteProd = max(0, 1 - 1) = 0 → 误判 unknown。
      writeFileSync(join(dir, "consumer.ts"), "realUse();\n", "utf8");
      writeFileSync(join(dir, "test", "core.test.ts"), "const label = 'realUse';\n", "utf8");
      const result = scanOrphanExports(dir).find((s) => s.name === "realUse");
      expect(result?.kind).toBe("prod-used");
    } finally { cleanup(); }
  });
});
