// I2 git + I3 records(profile/timeline/learnings 四道闸)测试。
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffNameOnly } from "../lib/git-diff.ts";
import { appendProfile } from "../bin/sf-profile-log.ts";
import { appendTimeline } from "../bin/sf-timeline-log.ts";
import { appendJsonl } from "../lib/file-helpers.ts";

/** 读 jsonl 文件 → 解析后的对象数组(测试侧自给的小工具)。 */
const readLines = (f: string): any[] => readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l));
import { logLearning, type Learning } from "../bin/sf-learnings-log.ts";
import { loadLearnings, effectiveConfidence, searchLearnings, pruneLearnings } from "../skills/learn/scripts/search.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sf-records-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// ── I2 git (D2 graceful degrade) ────────────────────────────────────────
describe("I2 git", () => {
  test("diffNameOnly in non-git → [] (degrade)", () => expect(diffNameOnly("main", dir)).toEqual([]));
});

// ── I3 profile ──────────────────────────────────────────────────────────
describe("I3 profile", () => {
  test("appendProfile writes a parseable jsonl record", () => {
    const f = join(dir, "profile.jsonl");
    appendProfile(f, { date: "2026-06-05", project_slug: "x", session_count: 1, topic: "t", design_doc: "d.md", type: "new", challenged: true });
    const r = readLines(f);
    expect(r).toHaveLength(1);
    expect(r[0].type).toBe("new");
  });
});

// ── I3 timeline (discriminated union) ───────────────────────────────────
describe("I3 timeline", () => {
  test("appendTimeline writes gate-event + review-audit", () => {
    const f = join(dir, "timeline.jsonl");
    appendTimeline(f, { ts: "2026-06-05T00:00:00Z", event: "gate-event", branch: "main", decisions: "d", remaining: "r" });
    appendTimeline(f, { ts: "2026-06-05T00:01:00Z", event: "review-audit", skill: "review", phase: "code-review", mode: "pipeline" });
    const r = readLines(f);
    expect(r).toHaveLength(2);
    expect(r[1].event).toBe("review-audit");
  });
});

// ── I3 learnings (four gates) ───────────────────────────────────────────
describe("I3 learnings", () => {
  const f = () => join(dir, "learnings.jsonl");

  test("logLearning rejects illegal type / bad key / bad confidence", () => {
    expect(() => logLearning(f(), { type: "reference" as any, key: "k", insight: "i", confidence: 5 })).toThrow(RangeError);
    expect(() => logLearning(f(), { type: "pattern", key: "Bad Key", insight: "i", confidence: 5 })).toThrow(RangeError);
    expect(() => logLearning(f(), { type: "pattern", key: "k", insight: "i", confidence: 0 })).toThrow(RangeError);
  });

  test("gate1 dedup: same key+type keeps latest", () => {
    const p = f();
    logLearning(p, { type: "pattern", key: "dup", insight: "old", confidence: 5 });
    logLearning(p, { type: "pattern", key: "dup", insight: "new", confidence: 7 });
    const list = loadLearnings(p);
    expect(list).toHaveLength(1);
    expect(list[0]!.insight).toBe("new");
  });

  test("gate2 decay: observed loses 1pt/30d; user-stated does not", () => {
    const now = new Date("2026-06-05");
    const old: Learning = { type: "pattern", key: "a", insight: "i", confidence: 8, source: "observed", ts: "2026-04-06" }; // ~60d
    const fixed: Learning = { type: "preference", key: "b", insight: "i", confidence: 8, source: "user-stated", ts: "2026-04-06" };
    expect(effectiveConfidence(old, now)).toBe(6); // 8 - 2
    expect(effectiveConfidence(fixed, now)).toBe(8);
  });

  test("gate4 search: type filter + query + limit + sorted by effective confidence", () => {
    const p = f();
    appendJsonl(p, { type: "pattern", key: "alpha", insight: "redis cache", confidence: 9, source: "user-stated", ts: "2026-06-05" });
    appendJsonl(p, { type: "pattern", key: "beta", insight: "redis lock", confidence: 4, source: "user-stated", ts: "2026-06-05" });
    appendJsonl(p, { type: "pitfall", key: "gamma", insight: "redis ttl", confidence: 9, source: "user-stated", ts: "2026-06-05" });
    const r = searchLearnings(p, { query: "redis", type: "pattern", limit: 5, now: new Date("2026-06-05") });
    expect(r.map((x) => x.key)).toEqual(["alpha", "beta"]); // pitfall filtered out; alpha(9) before beta(4)
  });

  test("gate3 prune: removes below min effective confidence, rewrites", () => {
    const p = f();
    appendJsonl(p, { type: "pattern", key: "keep", insight: "i", confidence: 9, source: "user-stated", ts: "2026-06-05" });
    appendJsonl(p, { type: "pattern", key: "drop", insight: "i", confidence: 2, source: "user-stated", ts: "2026-06-05" });
    const res = pruneLearnings(p, { minConfidence: 5, now: new Date("2026-06-05") });
    expect(res).toEqual({ kept: 1, removed: 1 });
    expect(loadLearnings(p).map((x) => x.key)).toEqual(["keep"]);
  });
});
