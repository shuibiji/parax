// schema-header.test.ts — 冻结头(YAML frontmatter)解析:plan 一次写入,此后只读。
import { describe, expect, test } from "bun:test";
import {
  parseDesignHeader,
  DESIGN_TYPES,
  TRACK_VALUES,
  SOURCE_MODES,
} from "../lib/design-header.ts";

const doc = (yaml: string): string => `---\n${yaml}\n---\n# Design: x\n\n## Problem & Direction\nbody\n`;

describe("parseDesignHeader（冻结头解析）", () => {
  test("最小头:仅 type → 解析成功,可选字段为 undefined", () => {
    const h = parseDesignHeader(doc("type: feature"));
    expect(h).not.toBeNull();
    expect(h!.type).toBe("feature");
    expect(h!.track).toBeUndefined();
    expect(h!.supersedes).toBeUndefined();
    expect(h!.sourceMode).toBeUndefined();
  });

  test("全字段头:type/track/supersedes/sourceMode 全解析", () => {
    const h = parseDesignHeader(doc("type: refactor\ntrack: non-code\nsupersedes: old-doc.md\nsourceMode: legacy"));
    expect(h).toEqual({ type: "refactor", track: "non-code", supersedes: "old-doc.md", sourceMode: "legacy" });
  });

  test("无 frontmatter → null", () => {
    expect(parseDesignHeader("# Design: x\n\n## Problem & Direction\n")).toBeNull();
    expect(parseDesignHeader("")).toBeNull();
  });

  test("frontmatter 不闭合 → null", () => {
    expect(parseDesignHeader("---\ntype: feature\n# no close")).toBeNull();
  });

  test("type 缺失或越界 → null(头的唯一必填字段)", () => {
    expect(parseDesignHeader(doc("track: code"))).toBeNull();
    expect(parseDesignHeader(doc("type: epic"))).toBeNull();
  });

  test("track 越界 → null;sourceMode 越界 → null(给了就必须合法)", () => {
    expect(parseDesignHeader(doc("type: feature\ntrack: paper"))).toBeNull();
    expect(parseDesignHeader(doc("type: feature\nsourceMode: bogus"))).toBeNull();
  });

  test("未知键(如旧版 status)被忽略,不影响解析", () => {
    const h = parseDesignHeader(doc("type: change\nstatus: planning\nverdicts: {}"));
    expect(h).not.toBeNull();
    expect(h!.type).toBe("change");
    expect((h as unknown as Record<string, unknown>)["status"]).toBeUndefined();
  });

  test("闭集常量:type/track/sourceMode", () => {
    expect([...DESIGN_TYPES]).toEqual(["feature", "change", "refactor"]);
    expect([...TRACK_VALUES]).toEqual(["code", "non-code"]);
    expect([...SOURCE_MODES]).toEqual(["planned", "legacy"]);
  });
});
