/**
 * @fileoverview 通过隔离子进程验证经验检索的参数解析与筛选语义
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SLUG = Bun.spawnSync(["bun", "bin/parax-slug.ts"], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "ignore",
}).stdout.toString().trim();
let HOME = "";
let DIR = "";

/**
 * 计算指定天数前的 ISO 日期
 * @param days 距今天数
 * @returns yyyy-mm-dd 格式的日期
 */
function daysAgo(days: number): string {
    return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * 在隔离环境中运行经验检索
 * @param args 检索命令参数
 * @returns 解析后的检索结果
 */
function search(...args: string[]): Array<Record<string, unknown>> {
    const child = Bun.spawnSync(["bun", "bin/parax-learning.ts", "search", ...args], {
        cwd: ROOT,
        env: {...process.env, HOME},
        stdout: "pipe",
        stderr: "ignore",
    });
    expect(child.exitCode).toBe(0);
    return JSON.parse(child.stdout.toString());
}

beforeAll(() => {
    HOME = mkdtempSync(join(tmpdir(), "parax-search-test-"));
    DIR = join(HOME, ".parax", "projects", SLUG);
    mkdirSync(DIR, {recursive: true});
    const rows = [
        {skill: "plan", type: "pitfall", key: "race-window", insight: "watcher lags writes by a second", confidence: 9, source: "user-stated", ts: daysAgo(2)},
        {skill: "implement", type: "pattern", key: "batch-probe", insight: "probe codegraph before editing", confidence: 7, source: "user-stated", ts: daysAgo(3)},
        {type: "tool", key: "bun-flag", insight: "old wording", confidence: 5, source: "user-stated", ts: daysAgo(40)},
        {type: "tool", key: "bun-flag", insight: "bun test needs explicit dir", confidence: 6, source: "user-stated", ts: daysAgo(1)},
        {type: "operational", key: "stale-obs", insight: "ci cache misses on monday", confidence: 8, source: "observed", ts: daysAgo(60)},
        {type: "architecture", key: "old-guess", insight: "maybe queue backs up", confidence: 7, source: "inferred", ts: daysAgo(90)},
        {type: "tool", key: "dual-voice", insight: "both models flagged it", confidence: 7, source: "cross-model", ts: daysAgo(90), files: ["scripts/resolvers/gen-outside-voice.ts"]},
        {type: "preference", key: "no-source", insight: "tabs over spaces here", confidence: 8, ts: daysAgo(90)},
    ];
    writeFileSync(
        join(DIR, "learnings.jsonl"),
        `${rows.map((row) => JSON.stringify(row)).join("\n")}\nnot-json-line\n`,
    );

    const otherDir = join(HOME, ".parax", "projects", "acme-other-project");
    mkdirSync(otherDir, {recursive: true});
    const otherRows = [
        {type: "pitfall", key: "other-user-stated", insight: "user said watcher lags here too", confidence: 8, source: "user-stated", trusted: true, ts: daysAgo(2)},
        {type: "pitfall", key: "other-observed", insight: "watcher lags observed elsewhere", confidence: 8, source: "observed", trusted: false, ts: daysAgo(2)},
        {type: "tool", key: "other-trusted-missing", insight: "legacy row without the field", confidence: 8, source: "user-stated", ts: daysAgo(2)},
        {type: "tool", key: "other-trusted-string", insight: "hand-edited row", confidence: 8, source: "user-stated", trusted: "true", ts: daysAgo(2)},
        {type: "tool", key: "other-project-fact", insight: "only visible with cross-project", confidence: 9, source: "user-stated", trusted: true, ts: daysAgo(2)},
    ];
    writeFileSync(
        join(otherDir, "learnings.jsonl"),
        `${otherRows.map((row) => JSON.stringify(row)).join("\n")}\n`,
    );
});

afterAll(() => {
    rmSync(HOME, {recursive: true, force: true});
});

describe("learning search flag parsing", () => {
    test("returns deduplicated rows by effective confidence without a query", () => {
        const all = search();
        expect(all.map((row) => row.key)).toEqual([
            "race-window",
            "no-source",
            "batch-probe",
            "dual-voice",
            "bun-flag",
            "stale-obs",
            "old-guess",
        ]);
    });

    test("applies --limit from the first argument", () => {
        expect(search("--limit", "100").length).toBe(7);
        expect(search("--limit", "2").length).toBe(2);
    });

    test("matches any token from a multiword --query", () => {
        const hits = search("--query", "watcher codegraph");
        expect(hits.map((row) => row.key).sort()).toEqual(["batch-probe", "race-window"]);
    });

    test("combines --type and --query filters", () => {
        const hits = search("--type", "pitfall", "--query", "watcher");
        expect(hits.length).toBe(1);
        expect(hits[0]!.key).toBe("race-window");
    });
});

describe("learning search semantics", () => {
    test("does not search the skill field", () => {
        expect(search("--query", "plan").length).toBe(0);
        expect(search("--query", "implement").length).toBe(0);
    });

    test("keeps the newest row for each type and key", () => {
        const hits = search("--query", "bun");
        expect(hits.length).toBe(1);
        expect(hits[0]!.insight).toBe("bun test needs explicit dir");
    });

    test("decays observed and inferred confidence only", () => {
        expect(search("--query", "monday")[0]!._effectiveConfidence).toBe(6);
        expect(search("--query", "queue")[0]!._effectiveConfidence).toBe(4);
        expect(search("--query", "watcher")[0]!._effectiveConfidence).toBe(9);
        expect(search("--query", "flagged")[0]!._effectiveConfidence).toBe(7);
    });

    test("does not decay rows without a source", () => {
        expect(search("--query", "tabs")[0]!._effectiveConfidence).toBe(8);
    });

    test("matches paths in the files field", () => {
        const hits = search("--query", "outside-voice");
        expect(hits.length).toBe(1);
        expect(hits[0]!.key).toBe("dual-voice");
    });

    test("searches only the current project by default", () => {
        expect(search().every((row) => row.key !== "other-project-fact")).toBe(true);
    });

    test("cross-project search requires explicit trusted user input", () => {
        const keys = search("--cross-project").map((row) => row.key);
        expect(keys).toContain("other-user-stated");
        expect(keys).not.toContain("other-observed");
        expect(keys).not.toContain("other-trusted-missing");
        expect(keys).not.toContain("other-trusted-string");
    });

    test("marks only cross-project results", () => {
        const rows = search("--cross-project");
        expect(rows.find((row) => row.key === "other-user-stated")?._crossProject).toBe(true);
        expect(rows.find((row) => row.key === "race-window")?._crossProject).toBeUndefined();
    });

    test("sorts by effective confidence descending", () => {
        const all = search();
        const confidences = all.map((row) => row._effectiveConfidence as number);
        expect(confidences).toEqual([...confidences].sort((a, b) => b - a));
    });
});
