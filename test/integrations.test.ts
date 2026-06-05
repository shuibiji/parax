// I7 detection + I8 safety + I8b codex(探针)+ I8c outside-voice 测试。
import { describe, expect, test } from "bun:test";
import { detectCode } from "../src/bin/sf-detect.ts";
import { checkFreeze, checkCareful } from "../src/safety.ts";
import { probe } from "../src/codex.ts";
import { buildConsensus, disagreements } from "../src/outside-voice.ts";

// ── I7 detection ────────────────────────────────────────────────────────
describe("I7 detection", () => {
  test("code-bearing text → code=true", () => {
    expect(detectCode("implement a TypeScript function with import/export").code).toBe(true);
  });
  test("pure writing (≥2 writing kw, 0 code kw) → code=false", () => {
    expect(detectCode("Write a blog post and a tutorial guide for the changelog").code).toBe(false);
  });
});

// ── I8 safety: freeze ───────────────────────────────────────────────────
describe("I8 freeze", () => {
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

// ── I8 safety: careful ──────────────────────────────────────────────────
describe("I8 careful", () => {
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

// ── I8b codex probe ─────────────────────────────────────────────────────
describe("I8b codex probe", () => {
  test("returns well-formed result; if available, version present", () => {
    const r = probe();
    expect(typeof r.available).toBe("boolean");
    if (r.available) expect(typeof r.version).toBe("string");
    else expect(["no-binary", "auth-failed"]).toContain(r.reason!);
  });
});

// ── I8c outside-voice consensus ─────────────────────────────────────────
describe("I8c outside-voice", () => {
  test("both agree → CONFIRMED; differ → DISAGREE", () => {
    const { rows, degraded } = buildConsensus(
      { arch: "ok", security: "concern" },
      { arch: "ok", security: "fine" },
    );
    expect(degraded).toBe(false);
    expect(rows.find((r) => r.dimension === "arch")!.consensus).toBe("CONFIRMED");
    expect(rows.find((r) => r.dimension === "security")!.consensus).toBe("DISAGREE");
    expect(disagreements(rows).map((r) => r.dimension)).toEqual(["security"]);
  });
  test("codex absent → single-voice degraded", () => {
    const { rows, degraded } = buildConsensus({ arch: "ok" }, null);
    expect(degraded).toBe(true);
    expect(rows[0]!.consensus).toBe("single-voice");
  });
});
