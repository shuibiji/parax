/**
 * @fileoverview codex 探活测试(lib/codex-probe.ts 的 probe 核心)。
 */
import { describe, expect, test } from "bun:test";
import {
  probeCodexAuth,
  probeCodexBinary,
  probeCodexVersion,
} from "../lib/codex-probe.ts";
import { CHECK_RESULT, KNOWN_BAD_VERSIONS, type CheckResult } from "../lib/check-result.ts";

describe("probeCodexBinary (CLI 存在性)", () => {
  test("PATH 上有 codex → available", () => {
    // 模拟:Bun.which 找到
    const r = probeCodexBinary(() => "/usr/local/bin/codex");
    expect(r.available).toBe(true);
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });

  test("PATH 上没有 codex → not-installed", () => {
    const r = probeCodexBinary(() => null);
    expect(r.available).toBe(false);
    expect(r.exitCode).toBe(CHECK_RESULT.NOT_INSTALLED);
    expect(r.reason).toContain("not found");
  });
});

describe("probeCodexAuth (认证检测)", () => {
  test("CODEX_API_KEY 有值 → authed, 标注 not live-verified", () => {
    const r = probeCodexAuth({ CODEX_API_KEY: "sk-test" });
    expect(r.available).toBe(true);
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
    expect(r.reason).toContain("not live-verified");
  });

  test("OPENAI_API_KEY 有值 → authed", () => {
    const r = probeCodexAuth({ OPENAI_API_KEY: "sk-test" });
    expect(r.available).toBe(true);
    expect(r.reason).toContain("not live-verified");
  });

  test("auth.json 存在 → authed, 标注 not live-verified", () => {
    const r = probeCodexAuth({}, () => true);
    expect(r.available).toBe(true);
    expect(r.reason).toContain("not live-verified");
  });

  test("全没有 → auth-failed", () => {
    const r = probeCodexAuth({}, () => false);
    expect(r.available).toBe(false);
    expect(r.exitCode).toBe(CHECK_RESULT.AUTH_FAILED);
    expect(r.reason).toContain("auth");
  });
});

describe("probeCodexVersion (版本检查)", () => {
  test("正常版本 → available", () => {
    const r = probeCodexVersion(() => "1.5.0");
    expect(r.available).toBe(true);
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });

  test("已知坏版本 → version-known-bad", () => {
    const r = probeCodexVersion(() => "0.120.0", ["0.120.0"]);
    expect(r.exitCode).toBe(CHECK_RESULT.VERSION_KNOWN_BAD);
    expect(r.reason).toContain("known-bad version");
  });

  test("默认黑名单含 stdin 死锁版本 0.120.0/.1/.2 → 各自 known-bad", () => {
    for (const v of ["0.120.0", "0.120.1", "0.120.2"]) {
      const r = probeCodexVersion(() => v); // 用默认 KNOWN_BAD_VERSIONS
      expect(r.exitCode).toBe(CHECK_RESULT.VERSION_KNOWN_BAD);
    }
  });

  test("干净版本(默认名单)→ available", () => {
    const r = probeCodexVersion(() => "0.137.0");
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
  });

  test("known-bad 提示可执行(提示 codex update)", () => {
    const r = probeCodexVersion(() => "0.120.1");
    expect(r.reason).toContain("codex update");
  });

  test("版本输出无法解析 → warn, 仍 available", () => {
    const r = probeCodexVersion(() => "garbage output");
    expect(r.available).toBe(true);
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
    expect(r.reason).toContain("could not parse version");
  });

  test("版本探测失败(命令报错)→ warn, 仍 available", () => {
    const r = probeCodexVersion(() => null);
    expect(r.available).toBe(true);
    expect(r.exitCode).toBe(CHECK_RESULT.AVAILABLE);
    expect(r.reason).toContain("could not determine version");
  });
});

describe("KNOWN_BAD_VERSIONS", () => {
  test("含 stdin 死锁版本 0.120.0/.1/.2", () => {
    expect(KNOWN_BAD_VERSIONS).toContain("0.120.0");
    expect(KNOWN_BAD_VERSIONS).toContain("0.120.1");
    expect(KNOWN_BAD_VERSIONS).toContain("0.120.2");
  });
});
