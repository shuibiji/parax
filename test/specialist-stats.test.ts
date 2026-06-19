/**
 * @fileoverview aggregateStats:派发记录 → 每专家命中率汇总 + 门控标签。
 * 保险类(security/data-migration)永不门控;派发≥10 且零发现 → GATE_CANDIDATE;否则 ACTIVE。
 */
import { describe, expect, test } from "bun:test";
import { aggregateStats } from "../bin/specialist-stats.ts";

const ts = "2026-06-19T00:00:00Z";
const rec = (specialist: string, findings: number) => ({ specialist, findings, ts });

describe("aggregateStats", () => {
  test("累加 dispatches 和 findings", () => {
    const agg = aggregateStats([rec("testing", 2), rec("testing", 1), rec("testing", 0)]);
    expect(agg).toHaveLength(1);
    expect(agg[0]).toMatchObject({ specialist: "testing", dispatches: 3, findings: 3, tag: "ACTIVE" });
  });

  test("派发≥10 且零发现 → GATE_CANDIDATE", () => {
    const records = Array.from({ length: 10 }, () => rec("maintainability", 0));
    expect(aggregateStats(records)[0]!.tag).toBe("GATE_CANDIDATE");
  });

  test("派发≥10 但有发现 → ACTIVE(没白跑就不门控)", () => {
    const records = [...Array.from({ length: 9 }, () => rec("performance", 0)), rec("performance", 1)];
    expect(aggregateStats(records)[0]!.tag).toBe("ACTIVE");
  });

  test("派发<10 且零发现 → ACTIVE(样本不够不下结论)", () => {
    const records = Array.from({ length: 9 }, () => rec("performance", 0));
    expect(aggregateStats(records)[0]!.tag).toBe("ACTIVE");
  });

  test("保险类专家即便长期零发现也 NEVER_GATE", () => {
    const sec = Array.from({ length: 20 }, () => rec("security", 0));
    const mig = Array.from({ length: 20 }, () => rec("data-migration", 0));
    expect(aggregateStats(sec)[0]!.tag).toBe("NEVER_GATE");
    expect(aggregateStats(mig)[0]!.tag).toBe("NEVER_GATE");
  });

  test("多专家按名排序输出", () => {
    const agg = aggregateStats([rec("testing", 0), rec("api-contract", 0), rec("security", 0)]);
    expect(agg.map((a) => a.specialist)).toEqual(["api-contract", "security", "testing"]);
  });

  test("空输入 → 空数组", () => {
    expect(aggregateStats([])).toEqual([]);
  });
});
