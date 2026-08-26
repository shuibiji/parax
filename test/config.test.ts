/**
 * @fileoverview parax-config 自由格式键契约:workspace_root。
 * 闭集键仍走白名单;workspace_root 收任意非空路径 + 字面量 "null",空串拒;
 * 未设时回落默认 ~/conductor/workspaces。纯函数直接 import 测,不碰真配置文件。
 */
import { describe, test, expect } from "bun:test";
import { homedir } from "node:os";
import { validateSet, resolveGet, isValueValid } from "../bin/parax-config.ts";

const WS_DEFAULT = `${homedir()}/conductor/workspaces`;

describe("parax-config workspace_root(自由格式键)", () => {
  test("未设 → 回落默认 ~/conductor/workspaces", () => {
    expect(resolveGet({}, "workspace_root")).toBe(WS_DEFAULT);
  });

  test("任意绝对路径:set 接受 + get 原样返回", () => {
    expect(validateSet("workspace_root", "/srv/parax-workspaces")).toBeNull();
    expect(resolveGet({ workspace_root: "/srv/parax-workspaces" }, "workspace_root")).toBe(
      "/srv/parax-workspaces",
    );
  });

  test('字面量 "null":set 接受 + get 原样返回(next-version 据此关闭扫描)', () => {
    expect(validateSet("workspace_root", "null")).toBeNull();
    expect(resolveGet({ workspace_root: "null" }, "workspace_root")).toBe("null");
  });

  test("空串被拒(空值会静默回落默认,与配置失败无法区分)", () => {
    expect(validateSet("workspace_root", "")).not.toBeNull();
  });

  test("脏值谓词:自由格式键放行非空、拒空串(loadStored 与 validateSet 共用此谓词)", () => {
    expect(isValueValid({ default: "", values: "freeform" }, "/home/x/wt")).toBe(true);
    expect(isValueValid({ default: "", values: "freeform" }, "")).toBe(false);
  });
});

describe("parax-config tui_language", () => {
  test("defaults to system language selection", () => {
    expect(resolveGet({}, "tui_language")).toBe("auto");
  });

  test.each(["auto", "en", "zh-CN"])("accepts %s", (value) => {
    expect(validateSet("tui_language", value)).toBeNull();
  });

  test("rejects unsupported locales", () => {
    expect(validateSet("tui_language", "ja")).not.toBeNull();
  });
});

describe("parax-config 闭集键仍严格 + 未知键仍拒", () => {
  test("闭集键非法值被拒", () => {
    expect(validateSet("codex_reviews", "bogus")).not.toBeNull();
  });

  test("闭集键合法值接受", () => {
    expect(validateSet("codex_reviews", "disabled")).toBeNull();
  });

  test("闭集谓词:白名单内 true / 外 false", () => {
    expect(isValueValid({ default: "a", values: ["a", "b"] }, "a")).toBe(true);
    expect(isValueValid({ default: "a", values: ["a", "b"] }, "z")).toBe(false);
  });

  test("未知键被拒", () => {
    expect(validateSet("nonexistent_key", "x")).not.toBeNull();
  });
});
