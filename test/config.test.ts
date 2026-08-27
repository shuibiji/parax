/**
 * @fileoverview parax-config 自由格式键契约:workspace_root。
 * 闭集键仍走白名单;workspace_root 收任意非空路径 + 字面量 "null",空串拒;
 * 未设时回落默认 ~/conductor/workspaces。纯函数直接 import 测,不碰真配置文件。
 */
import { describe, test, expect } from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync,statSync} from "node:fs";
import { homedir,tmpdir } from "node:os";
import {join} from "node:path";
import { validateSet, resolveGet, isValueValid } from "../bin/parax-config.ts";

const WS_DEFAULT = `${homedir()}/conductor/workspaces`;
const ROOT = join(import.meta.dir,"..");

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

describe("parax-config state root",() => {
  test("reads and writes configuration under PARAX_STATE_ROOT",() => {
    const sandbox = mkdtempSync(join(tmpdir(),"parax-config-root-"));
    const stateRoot = join(sandbox,"state");
    const home = join(sandbox,"home");
    try {
      const set = Bun.spawnSync([
        process.execPath,
        join(ROOT,"bin","parax-config.ts"),
        "set",
        "artifact_scope_default",
        "shared",
      ],{
        cwd: sandbox,
        env: {...process.env,HOME: home,PARAX_STATE_ROOT: stateRoot},
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(set.exitCode,set.stderr.toString()).toBe(0);
      const path = join(stateRoot,"config.json");
      expect(existsSync(path)).toBe(true);
      const before = readFileSync(path,"utf8");
      const inode = statSync(path).ino;
      expect(JSON.parse(before)).toMatchObject({artifact_scope_default: "shared"});
      const repeated = Bun.spawnSync([
        process.execPath,
        join(ROOT,"bin","parax-config.ts"),
        "set",
        "artifact_scope_default",
        "shared",
      ],{
        cwd: sandbox,
        env: {...process.env,HOME: home,PARAX_STATE_ROOT: stateRoot},
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(repeated.exitCode,repeated.stderr.toString()).toBe(0);
      expect(readFileSync(path,"utf8")).toBe(before);
      expect(statSync(path).ino).toBe(inode);
      expect(existsSync(join(home,".parax","config.json"))).toBe(false);
    } finally {
      rmSync(sandbox,{recursive: true,force: true});
    }
  });
});
