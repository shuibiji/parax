/**
 * @fileoverview 需求登记簿纯逻辑测试:append-only 取最新 + 产物推导 + 完结判定。
 */
import { describe, expect, test, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { loadManifest, appendManifest, deriveStatus, isClosed } from "../lib/manifest.ts";

const projDir = (slug: string): string => join(homedir(), ".strictest-father", "projects", slug);

describe("appendManifest + loadManifest(同 id 取 ts 最新)", () => {
  const slug = `test-mf-${process.pid}`;
  afterEach(() => rmSync(projDir(slug), { recursive: true, force: true }));

  test("多条同 id → 取 ts 最大那条", () => {
    appendManifest(slug, { id: "r1", type: "feature", branch: "b", title: null, status: "plan", supersededBy: null, ts: "20260101-100000" });
    appendManifest(slug, { id: "r1", type: "feature", branch: "b", title: null, status: "plan-review", supersededBy: null, ts: "20260101-110000" });
    appendManifest(slug, { id: "r1", type: "feature", branch: "b", title: null, status: "scenarios", supersededBy: null, ts: "20260101-120000" });
    expect(loadManifest(slug).get("r1")!.status).toBe("scenarios");
  });
  test("重评审:追加更早阶段 → 取最新反映退回", () => {
    appendManifest(slug, { id: "r2", type: "feature", branch: "b", title: null, status: "scenarios", supersededBy: null, ts: "20260101-120000" });
    appendManifest(slug, { id: "r2", type: "feature", branch: "b", title: null, status: "plan-review", supersededBy: null, ts: "20260101-130000" });
    expect(loadManifest(slug).get("r2")!.status).toBe("plan-review");
  });
  test("多 id 各取各的", () => {
    appendManifest(slug, { id: "a", type: "feature", branch: "b", title: null, status: "plan", supersededBy: null, ts: "20260101-100000" });
    appendManifest(slug, { id: "b", type: "feature", branch: "b", title: null, status: "autoplan", supersededBy: null, ts: "20260101-100000" });
    const m = loadManifest(slug);
    expect(m.get("a")!.status).toBe("plan");
    expect(m.get("b")!.status).toBe("autoplan");
  });
});

describe("isClosed(完结判定)", () => {
  test("superseded / dropped / supersededBy 有值 → 完结", () => {
    expect(isClosed({ id: "x", type: "feature", branch: "b", title: null, status: "superseded", supersededBy: "y", ts: "1" })).toBe(true);
    expect(isClosed({ id: "x", type: "feature", branch: "b", title: null, status: "dropped", supersededBy: null, ts: "1" })).toBe(true);
    expect(isClosed({ id: "x", type: "feature", branch: "b", title: null, status: "scenarios", supersededBy: "y", ts: "1" })).toBe(true);
  });
  test("活跃阶段 + 没被顶替 → 不完结", () => {
    expect(isClosed({ id: "x", type: "feature", branch: "b", title: null, status: "scenarios", supersededBy: null, ts: "1" })).toBe(false);
  });
});

describe("deriveStatus(从产物推导)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-mf-derive-"));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("只有 plan.md → plan", () => {
    const d = mkdtempSync(join(tmpdir(), "sf-d-"));
    writeFileSync(join(d, "plan.md"), "x");
    expect(deriveStatus(d)).toBe("plan");
    rmSync(d, { recursive: true, force: true });
  });
  test("有 plan-review 时间戳文件 → plan-review", () => {
    const d = mkdtempSync(join(tmpdir(), "sf-d-"));
    writeFileSync(join(d, "plan.md"), "x");
    writeFileSync(join(d, "plan-review-20260101-100000.md"), "x");
    expect(deriveStatus(d)).toBe("plan-review");
    rmSync(d, { recursive: true, force: true });
  });
  test("有 scenarios.md → scenarios(最靠后)", () => {
    const d = mkdtempSync(join(tmpdir(), "sf-d-"));
    writeFileSync(join(d, "plan.md"), "x");
    writeFileSync(join(d, "plan-review-20260101-100000.md"), "x");
    writeFileSync(join(d, "scenarios.md"), "x");
    expect(deriveStatus(d)).toBe("scenarios");
    rmSync(d, { recursive: true, force: true });
  });
  test("有 review 时间戳文件 → done(压过 scenarios,reindex 不退回)", () => {
    const d = mkdtempSync(join(tmpdir(), "sf-d-"));
    writeFileSync(join(d, "plan.md"), "x");
    writeFileSync(join(d, "scenarios.md"), "x");
    writeFileSync(join(d, "review-20260101-100000.md"), "x");
    expect(deriveStatus(d)).toBe("done");
    rmSync(d, { recursive: true, force: true });
  });
});
