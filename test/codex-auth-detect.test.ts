// codex-auth-detect.test.ts — detectAuthFailure:从 codex stderr 判认证失败。
// 强标记单独命中即真;弱标记(retry/refresh_token)只在带 auth 上下文时算;剥 ANSI;大小写不敏感。
import { describe, expect, test } from "bun:test";
import { detectAuthFailure } from "../lib/external-check.ts";

describe("detectAuthFailure", () => {
  test("强标记 401 Unauthorized 单独命中 → true", () => {
    expect(detectAuthFailure("Failed to refresh token: 401 Unauthorized")).toBe(true);
  });

  test("各强标记均识别", () => {
    for (const s of ["Failed to refresh token", "invalid_grant", "invalid_api_key", "not authenticated"]) {
      expect(detectAuthFailure(`error: ${s} happened`)).toBe(true);
    }
  });

  test("弱标记单独(429 限流/网络)→ false", () => {
    expect(detectAuthFailure("stream error: exceeded retry limit, last status: 429 Too Many Requests")).toBe(false);
  });

  test("弱标记 + auth 上下文(401)→ true", () => {
    expect(detectAuthFailure("exceeded retry limit, last status: 401 Unauthorized")).toBe(true);
  });

  test("refresh_token 单独(无 auth 上下文)→ false", () => {
    expect(detectAuthFailure("rotating refresh_token cache entry")).toBe(false);
  });

  test("ANSI 包裹的强标记 → 仍命中", () => {
    expect(detectAuthFailure("\x1b[31m401 Unauthorized\x1b[0m")).toBe(true);
  });

  test("大小写不敏感", () => {
    expect(detectAuthFailure("401 unauthorized")).toBe(true);
  });

  test("空 / 普通日志 → false", () => {
    expect(detectAuthFailure("")).toBe(false);
    expect(detectAuthFailure("Reading additional input from stdin...")).toBe(false);
  });
});
