// health.test.ts — /health 的确定性事实采集与结构扫描。
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildHealthReport, detectCommands, detectRuntime, renderHealthMarkdown } from "../lib/repo-health.ts";
import { classifySymbolReachability, extractExports, scanOrphanExports } from "../lib/orphan-scan.ts";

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
