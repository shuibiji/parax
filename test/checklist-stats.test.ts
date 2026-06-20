/**
 * @fileoverview checklist-stats 派生逻辑:评审记录 → 派发列表 → 每清单命中率 + 门控标签。
 * 保险类(security/data-migration)永不门控;派发≥10 且零发现 → GATE_CANDIDATE;否则 ACTIVE。
 */
import { describe, expect, test } from "bun:test";
import { aggregateStats, dispatchesFromReviews } from "../bin/checklist-stats.ts";

const d = (checklist: string, findings: number) => ({ checklist, findings });

describe("aggregateStats", () => {
  test("累加 dispatches 和 findings", () => {
    const agg = aggregateStats([d("testing", 2), d("testing", 1), d("testing", 0)]);
    expect(agg).toHaveLength(1);
    expect(agg[0]).toMatchObject({ checklist: "testing", dispatches: 3, findings: 3, tag: "ACTIVE" });
  });

  test("派发≥10 且零发现 → GATE_CANDIDATE", () => {
    const records = Array.from({ length: 10 }, () => d("maintainability", 0));
    expect(aggregateStats(records)[0]!.tag).toBe("GATE_CANDIDATE");
  });

  test("派发≥10 但有发现 → ACTIVE(没白跑就不门控)", () => {
    const records = [...Array.from({ length: 9 }, () => d("performance", 0)), d("performance", 1)];
    expect(aggregateStats(records)[0]!.tag).toBe("ACTIVE");
  });

  test("派发<10 且零发现 → ACTIVE(样本不够不下结论)", () => {
    const records = Array.from({ length: 9 }, () => d("performance", 0));
    expect(aggregateStats(records)[0]!.tag).toBe("ACTIVE");
  });

  test("保险类清单即便长期零发现也 NEVER_GATE", () => {
    const sec = Array.from({ length: 20 }, () => d("security", 0));
    const mig = Array.from({ length: 20 }, () => d("data-migration", 0));
    expect(aggregateStats(sec)[0]!.tag).toBe("NEVER_GATE");
    expect(aggregateStats(mig)[0]!.tag).toBe("NEVER_GATE");
  });

  test("多清单按名排序输出", () => {
    const agg = aggregateStats([d("testing", 0), d("api-contract", 0), d("security", 0)]);
    expect(agg.map((a) => a.checklist)).toEqual(["api-contract", "security", "testing"]);
  });

  test("空输入 → 空数组", () => {
    expect(aggregateStats([])).toEqual([]);
  });
});

describe("dispatchesFromReviews", () => {
  test("从评审记录的 checklists 字段摊平,只取 dispatched=true", () => {
    const records = [
      { type: "review", checklists: { testing: { dispatched: true, findings: 2 }, security: { dispatched: false } } },
      { type: "review", checklists: { testing: { dispatched: true, findings: 0 } } },
    ];
    expect(dispatchesFromReviews(records)).toEqual([
      { checklist: "testing", findings: 2 },
      { checklist: "testing", findings: 0 },
    ]);
  });

  test("findings 缺失 → 记 0", () => {
    expect(dispatchesFromReviews([{ checklists: { testing: { dispatched: true } } }]))
      .toEqual([{ checklist: "testing", findings: 0 }]);
  });

  test("无 checklists 字段 / 坏形状 → 跳过", () => {
    expect(dispatchesFromReviews([{ type: "review" }, null, "bad", { checklists: null }])).toEqual([]);
  });

  test("端到端:评审记录 → 汇总 + 门控", () => {
    const records = Array.from({ length: 10 }, () => ({ checklists: { performance: { dispatched: true, findings: 0 } } }));
    const agg = aggregateStats(dispatchesFromReviews(records));
    expect(agg[0]).toMatchObject({ checklist: "performance", dispatches: 10, findings: 0, tag: "GATE_CANDIDATE" });
  });
});
