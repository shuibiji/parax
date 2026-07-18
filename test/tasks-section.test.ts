/**
 * @fileoverview 任务发射/聚合两个占位符生成器的契约。
 * 抽取自原手抄段,底线是"逐字不改行为"——构建产物字节等价由 skill:check 新鲜度门 +
 * build 后 hash 对比守;这里锁生成器自身的关键不变量:下游读的字段/标题在、阶段名
 * 白名单挡拼错、${CLAUDE_PLUGIN_ROOT} 吐字面量(不被构建机环境提前插值)。
 */
import { describe, test, expect } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { genTasksSectionEmit, genTasksSectionAggregate } from "../scripts/generators/gen-tasks-section.ts";

const FIXTURES = join(import.meta.dir, "fixtures");

describe("TASKS_SECTION_EMIT 生成器", () => {
  const out = genTasksSectionEmit("plan-eng-review");

  test("完整输出逐字等于 ground-truth fixture(原手抄段,守字节等价)", () => {
    const fixture = readFileSync(join(FIXTURES, "tasks-emit-plan-eng-review.txt"), "utf8");
    expect(out).toBe(fixture);
  });

  test("产出 ## Implementation Tasks 标题(implement/plan-case 按名读)", () => {
    expect(out).toContain("## Implementation Tasks");
  });

  test("保留 Files 与 Verify 行(implement 读 Files、plan-case 读 Verify)", () => {
    expect(out).toContain("- Files: <paths to touch>");
    expect(out).toContain("- Verify: <test command or manual check>");
  });

  test("JSONL 含 verify 字段、不含 effort(parax schema,非上游)", () => {
    expect(out).toContain("verify:$verify");
    expect(out).not.toContain("effort");
  });

  test("阶段名注入两处:--arg phase 与文件名", () => {
    expect(out).toContain("--arg phase 'plan-eng-review'");
    expect(out).toContain("tasks-plan-eng-review-$(date");
  });

  test("${CLAUDE_PLUGIN_ROOT} 吐字面量(构建机设了该环境变量也不被提前替换)", () => {
    expect(out).toContain("${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts");
  });

  test("缺阶段名 → 抛错(不静默产出错文件)", () => {
    expect(() => genTasksSectionEmit()).toThrow();
  });

  test("阶段名不在白名单 → 抛错", () => {
    expect(() => genTasksSectionEmit("plan-review")).toThrow();
  });
});

describe("TASKS_SECTION_AGGREGATE 生成器", () => {
  const out = genTasksSectionAggregate();

  test("完整输出逐字等于 ground-truth fixture(原手抄段,守字节等价)", () => {
    const fixture = readFileSync(join(FIXTURES, "tasks-aggregate.txt"), "utf8");
    expect(out).toBe(fixture);
  });

  test("聚合结果写回 plan.md 的 ## Implementation Tasks(不是当面念)", () => {
    expect(out).toContain("## Implementation Tasks");
    expect(out).toContain("delete-old-write-new");
  });

  test("保留坏行容错与不去重语义(jq -Rc fromjson? + 每 phase 最新 run_id)", () => {
    expect(out).toContain("jq -Rc 'fromjson? // empty'");
    expect(out).toContain("max_by(.run_id)");
    expect(out).not.toContain("group_by([.component");
  });

  test("渲染行含 Files 与 Verify(下游 implement/plan-case 按名读)", () => {
    expect(out).toContain("- Files:");
    expect(out).toContain("- Verify:");
  });

  test("${CLAUDE_PLUGIN_ROOT} 吐字面量", () => {
    expect(out).toContain("${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts");
  });
});
