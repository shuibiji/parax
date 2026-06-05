// Regression tests for review findings (2026-06-05 full-codebase review, dual-voice consensus).
// Each test reproduces a bug the review found, then asserts the fix.
import { describe, expect, test } from "bun:test";
import { checkFreeze, checkCareful } from "../src/safety.ts";
import { parseRefs } from "../src/contracts.ts";
import { effectiveConfidence, type Learning } from "../src/bin/sf-learn.ts";
import { upsertSection } from "../src/store.ts";

describe("review-fix HIGH: checkFreeze path-prefix safety", () => {
  test("sibling dir with shared prefix is DENIED (/p/src vs /p/src-evil)", () => {
    expect(checkFreeze("/p/src", "/p/src-evil/x.ts")).toBe("DENY");
  });
  test(".. traversal out of boundary is DENIED", () => {
    expect(checkFreeze("/p/src", "/p/src/../other.ts")).toBe("DENY");
  });
  test("genuine inside path still PASS", () => {
    expect(checkFreeze("/p/src", "/p/src/a/b.ts")).toBe("PASS");
    expect(checkFreeze("/p/src", "/p/src")).toBe("PASS");
  });
});

describe("review-fix MEDIUM: REF_REGEX suffix/underscore boundary", () => {
  test("SC-1abc and x_SC-1 do NOT match", () => {
    expect(parseRefs("SC-1abc here")).toEqual([]);
    expect(parseRefs("foo_SC-1 token")).toEqual([]);
  });
  test("clean SC-1 still matches; SC-10 not split", () => {
    expect(parseRefs("see SC-1 and SC-10")).toEqual(["SC-1", "SC-10"]);
    expect(parseRefs("| Traces | SC-2 | CN-1 |")).toEqual(["SC-2", "CN-1"]);
  });
});

describe("review-fix MEDIUM: checkCareful shell-metachar conservative ASK", () => {
  test("rm -rf with shell var / glob / ~ → ASK even if head looks whitelisted", () => {
    expect(checkCareful("rm -rf node_modules/*")).toBe("ASK");
    expect(checkCareful("rm -rf $TARGET")).toBe("ASK");
    expect(checkCareful("rm -rf ${VAR}/dist")).toBe("ASK");
    expect(checkCareful("rm -rf ~/build")).toBe("ASK");
  });
  test("plain whitelist target still PASS", () => {
    expect(checkCareful("rm -rf node_modules")).toBe("PASS");
  });
});

describe("review-fix LOW: effectiveConfidence guards invalid/future ts", () => {
  test("invalid ts → no decay (not NaN)", () => {
    const r: Learning = { type: "pattern", key: "k", insight: "i", confidence: 7, source: "observed", ts: "not-a-date" };
    expect(effectiveConfidence(r, new Date("2026-06-05"))).toBe(7);
  });
  test("future ts → no negative decay (capped at confidence)", () => {
    const r: Learning = { type: "pattern", key: "k", insight: "i", confidence: 7, source: "observed", ts: "2027-01-01" };
    expect(effectiveConfidence(r, new Date("2026-06-05"))).toBe(7);
  });
});

describe("review-fix LOW: upsertSection no leading blank on empty doc", () => {
  test("empty doc → no leading newline", () => {
    expect(upsertSection("", "## A", "body")).toBe("## A\nbody\n");
  });
});

describe("review-fix round 2: git.diffNameOnly + hook-cli message", () => {
  test("diffNameOnly with bogus base → [] (degraded, no dirty fallback)", async () => {
    const { diffNameOnly } = await import("../src/git.ts");
    expect(diffNameOnly("nonexistent-ref-xyz", process.cwd())).toEqual([]);
  });
  test("freezeDecision corrupt boundary → deny message without literal 'null'", async () => {
    const { freezeDecision } = await import("../src/hook-cli.ts");
    const d = freezeDecision("/", null) as any;
    expect(d.permissionDecision).toBe("deny");
    expect(d.message).not.toContain("null");
    expect(d.message).toContain("fail-closed");
  });
})

describe("skill-review drift fixes: engine backs the skills", () => {
  test("store.remove deletes file, idempotent on missing", async () => {
    const { writeText, remove, readText } = await import("../src/store.ts");
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "sf-rm-"));
    const p = join(dir, "freeze-dir.txt");
    writeText(p, "/x");
    remove(p);
    expect(readText(p)).toBe("");
    remove(p); // no throw on missing
    rmSync(dir, { recursive: true, force: true });
  });
  test("learnings stats + exportMarkdown back the learn skill's modes", async () => {
    const { statsLearnings, exportMarkdown } = await import("../src/bin/sf-learn.ts");
    const { appendJsonl } = await import("../src/store.ts");
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "sf-le-"));
    const f = join(dir, "learnings.jsonl");
    appendJsonl(f, { type: "pattern", key: "a", insight: "x", confidence: 8, source: "observed", ts: "2026-06-05" });
    appendJsonl(f, { type: "pitfall", key: "b", insight: "y", confidence: 6, source: "observed", ts: "2026-06-05" });
    const s = statsLearnings(f);
    expect(s.total).toBe(2);
    expect(s.byType.pattern).toBe(1);
    expect(s.avgConfidence).toBe(7);
    expect(exportMarkdown(f)).toContain("[pattern] a");
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("install-fix: hook-cli CLI entry (real subprocess, as hooks.json calls it)", () => {
  test("careful-check: destructive command on stdin → ask decision", () => {
    const { spawnSync } = require("node:child_process");
    const r = spawnSync("bun", ["src/hook-cli.ts", "careful-check"], {
      input: JSON.stringify({ tool_input: { command: "git push --force origin main" } }),
      encoding: "utf8", cwd: process.cwd(),
    });
    expect(JSON.parse(r.stdout).permissionDecision).toBe("ask");
  });
  test("careful-check: benign command → empty (allow)", () => {
    const { spawnSync } = require("node:child_process");
    const r = spawnSync("bun", ["src/hook-cli.ts", "careful-check"], {
      input: JSON.stringify({ tool_input: { command: "ls -la" } }),
      encoding: "utf8", cwd: process.cwd(),
    });
    expect(JSON.parse(r.stdout)).toEqual({});
  });
});
