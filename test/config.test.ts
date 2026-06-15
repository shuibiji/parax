/**
 * @fileoverview 全局偏好纯逻辑测试:默认回落 + 闭集校验(非法拒绝)+ list 来源标注。
 */
import { describe, expect, test } from "bun:test";
import { isKnownKey, validateSet, resolveGet, resolveList, CONFIG_KEYS } from "../lib/config.ts";

describe("已知 key + 默认值", () => {
  test("codex_reviews 默认 enabled", () => {
    expect(CONFIG_KEYS["codex_reviews"]!.default).toBe("enabled");
  });
  test("未知 key → 不认", () => {
    expect(isKnownKey("bogus")).toBe(false);
  });
});

describe("validateSet(闭集校验)", () => {
  test("合法值 → 通过(null)", () => {
    expect(validateSet("codex_reviews", "disabled")).toBeNull();
  });
  test("非法值 → 拒绝(返回错误串)", () => {
    expect(validateSet("codex_reviews", "yes")).toContain("illegal value");
  });
  test("未知 key → 拒绝", () => {
    expect(validateSet("bogus", "x")).toContain("unknown key");
  });
});

describe("resolveGet(默认回落)", () => {
  test("已设 → 用存的", () => {
    expect(resolveGet({ codex_reviews: "disabled" }, "codex_reviews")).toBe("disabled");
  });
  test("未设 → 走默认", () => {
    expect(resolveGet({}, "explain_level")).toBe("default");
  });
  test("未知 key → null", () => {
    expect(resolveGet({}, "bogus")).toBeNull();
  });
});

describe("resolveList(来源标注)", () => {
  test("已设标 set,未设标 default,覆盖全部已知 key", () => {
    const rows = resolveList({ web_search: "off" });
    expect(rows).toHaveLength(Object.keys(CONFIG_KEYS).length);
    expect(rows.find((r) => r.key === "web_search")).toEqual({ key: "web_search", value: "off", source: "set" });
    expect(rows.find((r) => r.key === "codex_reviews")!.source).toBe("default");
  });
});
