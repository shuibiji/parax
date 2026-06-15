/**
 * @fileoverview 安全 hook(freeze/careful)测试。
 * (项目类型判定见 project-type.test.ts;外部声音 codex 走纯 prose,无 TS 包装层。)
 */
import { describe, expect, test } from "bun:test";
import { checkFreeze, checkCareful } from "../lib/hooks.ts";

// ── safety: freeze ───────────────────────────────────────────────────
describe("freeze", () => {
  const B = "/home/u/project/src";
  test("not frozen → PASS", () => expect(checkFreeze(null, "/anything")).toBe("PASS"));
  test("corrupt boundary (/ or relative) → DENY fail-closed", () => {
    expect(checkFreeze("/", "/x")).toBe("DENY");
    expect(checkFreeze("rel/path", "/x")).toBe("DENY");
  });
  test("inside boundary → PASS, outside → DENY", () => {
    expect(checkFreeze(B, "/home/u/project/src/a.ts")).toBe("PASS");
    expect(checkFreeze(B, "/home/u/project/other.ts")).toBe("DENY");
  });
  test("non-file op → PASS; state file self → PASS", () => {
    expect(checkFreeze(B, null)).toBe("PASS");
    expect(checkFreeze(B, "/state/freeze-dir.txt", "/state/freeze-dir.txt")).toBe("PASS");
  });
});

// ── safety: careful ──────────────────────────────────────────────────
describe("careful", () => {
  test("rm -rf build-artifact whitelist → PASS", () => expect(checkCareful("rm -rf node_modules")).toBe("PASS"));
  test("rm -rf real path → ASK", () => expect(checkCareful("rm -rf src")).toBe("ASK"));
  test("rm -rf with .. → ASK", () => expect(checkCareful("rm -rf node_modules/../etc")).toBe("ASK"));
  test("rm -rf with shell operator → ASK", () => expect(checkCareful("rm -rf dist && echo done")).toBe("ASK"));
  test("DROP TABLE → ASK", () => expect(checkCareful("psql -c 'DROP TABLE users'")).toBe("ASK"));
  test("git push --force → ASK; --force-with-lease → PASS", () => {
    expect(checkCareful("git push --force origin main")).toBe("ASK");
    expect(checkCareful("git push --force-with-lease origin main")).toBe("PASS");
  });
  test("git reset --hard → ASK", () => expect(checkCareful("git reset --hard HEAD~1")).toBe("ASK"));
  test("benign command → PASS", () => expect(checkCareful("ls -la && echo hi")).toBe("PASS"));
});
