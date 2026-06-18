/**
 * @fileoverview 安全 hook(freeze/careful)测试,经决策入口 freezeDecision/carefulDecision。
 */
import { describe, expect, test } from "bun:test";
import { freezeDecision, carefulDecision } from "../lib/hooks.ts";

/** 决策对象 → 判决字符串:空对象 = 放行;否则取 permissionDecision(deny/ask)。 */
function verdict(d: Record<string, unknown>): string {
  return "permissionDecision" in d ? (d["permissionDecision"] as string) : "pass";
}

// ── safety: freeze ───────────────────────────────────────────────────
describe("freeze", () => {
  const B = "/home/u/project/src";
  test("not frozen → pass", () => expect(verdict(freezeDecision(null, "/anything"))).toBe("pass"));
  test("corrupt boundary (/ or relative) → deny fail-closed", () => {
    expect(verdict(freezeDecision("/", "/x"))).toBe("deny");
    expect(verdict(freezeDecision("rel/path", "/x"))).toBe("deny");
  });
  test("inside boundary → pass, outside → deny", () => {
    expect(verdict(freezeDecision(B, "/home/u/project/src/a.ts"))).toBe("pass");
    expect(verdict(freezeDecision(B, "/home/u/project/other.ts"))).toBe("deny");
  });
  test("non-file op → pass; state file self → pass", () => {
    expect(verdict(freezeDecision(B, null))).toBe("pass");
    expect(verdict(freezeDecision(B, "/state/freeze-dir.txt", "/state/freeze-dir.txt"))).toBe("pass");
  });
});

// ── safety: careful ──────────────────────────────────────────────────
describe("careful", () => {
  test("rm -rf build-artifact whitelist → pass", () => expect(verdict(carefulDecision("rm -rf node_modules"))).toBe("pass"));
  test("rm -rf real path → ask", () => expect(verdict(carefulDecision("rm -rf src"))).toBe("ask"));
  test("rm -rf with .. → ask", () => expect(verdict(carefulDecision("rm -rf node_modules/../etc"))).toBe("ask"));
  test("rm -rf with shell operator → ask", () => expect(verdict(carefulDecision("rm -rf dist && echo done"))).toBe("ask"));
  test("DROP TABLE → ask", () => expect(verdict(carefulDecision("psql -c 'DROP TABLE users'"))).toBe("ask"));
  test("git push --force → ask; --force-with-lease → pass", () => {
    expect(verdict(carefulDecision("git push --force origin main"))).toBe("ask");
    expect(verdict(carefulDecision("git push --force-with-lease origin main"))).toBe("pass");
  });
  test("git reset --hard → ask", () => expect(verdict(carefulDecision("git reset --hard HEAD~1"))).toBe("ask"));
  test("benign command → pass", () => expect(verdict(carefulDecision("ls -la && echo hi"))).toBe("pass"));
});
