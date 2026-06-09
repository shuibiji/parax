// track.test.ts — header 的 track 字段(可选,默认 code)+ gate code-ness 推导。
import { describe, expect, test } from "bun:test";
import {
  parseDesignHeader,
  upsertYamlHeader,
  deriveCode,
  TRACK_VALUES,
} from "../lib/design-header.ts";

const HEAD = (extra: string): string =>
  `---\nstatus: reviewed\ntype: feature\n${extra}verdicts: {}\nartifacts: {}\n---\n## Approach Assessment\nok\n`;

describe("track field parse/serialize (SC-1)", () => {
  test("声明 track:non-code → 解析出 non-code,回写保留", () => {
    const h = parseDesignHeader(HEAD("track: non-code\n"));
    expect(h).not.toBeNull();
    expect(h!.track).toBe("non-code");
    expect(upsertYamlHeader(HEAD("track: non-code\n"), {})).toContain("track: non-code");
  });

  test("无 track 行仍解析成功(track 为 undefined)", () => {
    const h = parseDesignHeader(HEAD(""));
    expect(h).not.toBeNull();
    expect(h!.track).toBeUndefined();
  });

  test("track 越界值 → 整头判 null", () => {
    expect(parseDesignHeader(HEAD("track: paper\n"))).toBeNull();
  });

  test("upsert 写入 track", () => {
    const r = upsertYamlHeader(HEAD(""), { track: "non-code" });
    expect(parseDesignHeader(r)!.track).toBe("non-code");
  });

  test("TRACK_VALUES 闭集", () => {
    expect([...TRACK_VALUES]).toEqual(["code", "non-code"]);
  });
});

describe("deriveCode: gate code-ness 推导 (SC-3, D1)", () => {
  test("track=code → true", () => {
    expect(deriveCode(parseDesignHeader(HEAD("track: code\n")), false)).toBe(true);
  });
  test("track=non-code → false(无需 --code)", () => {
    expect(deriveCode(parseDesignHeader(HEAD("track: non-code\n")), false)).toBe(false);
  });
  test("--code override 强制 code,即便 track=non-code", () => {
    expect(deriveCode(parseDesignHeader(HEAD("track: non-code\n")), true)).toBe(true);
  });
  test("无 track + 无 flag → fail-safe 取 code(true)", () => {
    expect(deriveCode(parseDesignHeader(HEAD("")), false)).toBe(true);
  });
  test("无头(null)+ 无 flag → fail-safe 取 code(true)", () => {
    expect(deriveCode(null, false)).toBe(true);
  });
});
