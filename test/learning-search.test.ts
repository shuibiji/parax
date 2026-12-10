/**
 * @fileoverview 通过隔离子进程验证经验检索的参数解析与筛选语义
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SLUG = "learning-search";
let HOME = "";
let DIR = "";

/**
 * 计算指定天数前的 UTC 时间
 * @param days 距今天数
 * @returns 完整 UTC 时间戳
 */
function daysAgo(days: number): string {
    return new Date(Date.now() - days * 86_400_000).toISOString();
}

/**
 * 运行经验检索并保留退出状态
 * @param args 检索命令参数
 * @returns 子进程状态与输出
 */
function runSearch(...args: string[]): {status: number; stdout: string; stderr: string} {
    const child = Bun.spawnSync(["bun", "bin/parax-learning.ts", "search", ...args], {
        cwd: ROOT,
        env: {...process.env, HOME, TMPDIR: HOME, PARAX_PROJECT_SLUG: SLUG, PARAX_STATE_ROOT: join(HOME, ".parax")},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 在隔离环境中运行经验检索
 * @param args 检索命令参数
 * @returns 解析后的检索结果
 */
function search(...args: string[]): Array<Record<string, unknown>> {
    const child = runSearch(...args);
    expect(child.status, child.stderr).toBe(0);
    return JSON.parse(child.stdout);
}

beforeAll(() => {
    HOME = mkdtempSync(join(tmpdir(), "parax-search-test-"));
    DIR = join(HOME, ".parax", "projects", SLUG);
    mkdirSync(DIR, {recursive: true});
    const rows = [
        {type: "pitfall", key: "race-window", insight: "watcher lags writes by a second", confidence: 9, source: "user-stated", skill: "plan", trusted: true, ts: daysAgo(2)},
        {type: "pattern", key: "batch-probe", insight: "inspect watcher dependencies before editing", confidence: 7, source: "user-stated", skill: "implement", trusted: true, ts: daysAgo(3)},
        {type: "tool", key: "bun-flag", insight: "old wording", confidence: 5, source: "user-stated", trusted: true, ts: daysAgo(40)},
        {type: "tool", key: "bun-flag", insight: "bun test needs explicit dir", confidence: 6, source: "user-stated", trusted: true, ts: daysAgo(1)},
        {type: "operational", key: "stale-obs", insight: "ci cache misses on monday", confidence: 8, source: "observed", trusted: false, ts: daysAgo(60)},
        {type: "architecture", key: "old-guess", insight: "maybe queue backs up", confidence: 7, source: "inferred", trusted: false, ts: daysAgo(90)},
        {type: "tool", key: "dual-voice", insight: "both models flagged it", confidence: 7, source: "cross-model", files: ["scripts/resolvers/gen-outside-voice.ts"], trusted: false, ts: daysAgo(90)},
        {type: "preference", key: "no-source", insight: "tabs over spaces here", confidence: 8, trusted: false, ts: daysAgo(90)},
    ];
    writeFileSync(
        join(DIR, "learnings.jsonl"),
        `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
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
        const hits = search("--query", "lags dependencies");
        expect(hits.map((row) => row.key).sort()).toEqual(["batch-probe", "race-window"]);
    });

    test("combines --type and --query filters", () => {
        const hits = search("--type", "pitfall", "--query", "watcher");
        expect(search("--query", "watcher").map((row) => row.key)).toEqual(["race-window", "batch-probe"]);
        expect(hits.map((row) => row.key)).toEqual(["race-window"]);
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

    test("reports an unreadable project ledger instead of treating it as empty", () => {
        chmodSync(DIR, 0o000);
        try {
            const result = runSearch();
            expect(result.status).not.toBe(0);
            expect(result.stderr).toContain("learning: cannot read ledger");
        } finally {
            chmodSync(DIR, 0o755);
        }
    });

    test("sorts by effective confidence descending", () => {
        const all = search();
        const confidences = all.map((row) => row._effectiveConfidence as number);
        expect(confidences).toEqual([...confidences].sort((a, b) => b - a));
    });
});

describe("learning visibility and score defaults", () => {
    test("selects before filtering and handles sparse scores sources and future dates", () => {
        const file = join(DIR, "learnings.jsonl");
        const original = readFileSync(file, "utf8");
        const timestamp = "2026-01-01T00:00:00.000Z";
        const rows = [
            {type: "tool", key: "updated", insight: "obsolete-only", confidence: 10, ts: timestamp},
            {type: "tool", key: "updated", insight: "current-only", confidence: 6, ts: timestamp},
            {type: "pattern", key: "future", insight: "future", confidence: 8, source: "observed", ts: daysAgo(-60)},
            {type: "tool", key: "missing-score", insight: "missing"},
            {type: "tool", key: "zero-score", confidence: 0},
            {type: "custom", key: "unknown-source", confidence: 8, source: "legacy", ts: daysAgo(365)},
            {type: "tool", key: "default-decay", source: "observed", ts: daysAgo(60)},
            {type: "tool", key: "floor", confidence: 1, source: "inferred", ts: daysAgo(365)},
            {type: "tool", key: "before-period", confidence: 7, source: "observed", ts: daysAgo(29)},
            {type: "tool", key: "newer-tie", confidence: 6, ts: "2026-02-01T00:00:00.000Z"},
            {type: "tool", key: "beyond-limit", confidence: 1},
            {type: "tool", key: "older-tie", confidence: 6, ts: "2026-01-01T00:00:00.000Z"},
        ];
        try {
            writeFileSync(file, rows.map((row) => JSON.stringify(row)).join("\n") + "\ninvalid\n");
            const hits = search("--limit", "100");
            expect(hits).toHaveLength(11);
            expect(search("--query", "obsolete-only")).toEqual([]);
            expect(search("--query", "CURRENT-ONLY")[0]?.key).toBe("updated");
            const scores = Object.fromEntries(hits.map((row) => [row.key, row._effectiveConfidence]));
            expect(scores).toMatchObject({future: 8, "missing-score": 5, "zero-score": 5,
                "unknown-source": 8, "default-decay": 3, floor: 0, "before-period": 7});
            const keys = hits.map((row) => row.key);
            expect(keys.indexOf("newer-tie")).toBeLessThan(keys.indexOf("older-tie"));
            expect(search("--limit", "2")).toEqual(hits.slice(0, 2));
            expect(search()).toEqual(hits.slice(0, 10));
        } finally {
            writeFileSync(file, original);
        }
    });
});

describe("chronological learning timestamps", () => {
    test("selects and ranks equivalent timestamp spellings by time", () => {
        const file = join(DIR, "learnings.jsonl");
        const original = readFileSync(file, "utf8");
        const rows = [
            {type: "tool", key: "same", insight: "older", confidence: 2, source: "user-stated", trusted: true, ts: "2026-05-01T00:00:00Z"},
            {type: "tool", key: "same", insight: "newer", confidence: 9, source: "user-stated", trusted: true, ts: "2026-05-01T00:00:00.001Z"},
            {type: "pattern", key: "older-distinct", insight: "older item", confidence: 7, source: "user-stated", trusted: true, ts: "2026-05-01T00:00:00Z"},
            {type: "pattern", key: "newer-distinct", insight: "newer item", confidence: 7, source: "user-stated", trusted: true, ts: "2026-05-01T00:00:00.001Z"},
            {type: "preference", key: "same-instant", insight: "first spelling", confidence: 3, source: "user-stated", trusted: true, ts: "2026-05-01T00:00:00Z"},
            {type: "preference", key: "same-instant", insight: "later spelling", confidence: 6, source: "user-stated", trusted: true, ts: "2026-05-01T00:00:00.000+00:00"},
        ];
        try {
            writeFileSync(file, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
            const hits = search();
            expect(hits.find((row) => row.key === "same")?.insight).toBe("newer");
            expect(hits.find((row) => row.key === "same-instant")?.insight).toBe("later spelling");
            const keys = hits.map((row) => row.key);
            expect(keys.indexOf("newer-distinct")).toBeLessThan(keys.indexOf("older-distinct"));
            const stats = Bun.spawnSync(["bun", "bin/parax-learning.ts", "stats"], {
                cwd: ROOT, env: {...process.env, HOME, TMPDIR: HOME, PARAX_PROJECT_SLUG: SLUG, PARAX_STATE_ROOT: join(HOME, ".parax")}, stdout: "pipe", stderr: "pipe",
            });
            expect(stats.exitCode, stats.stderr.toString()).toBe(0);
            expect(JSON.parse(stats.stdout.toString())).toMatchObject({rawCount: 6, visibleCount: 4, averageConfidence: 7.3});
        } finally {
            writeFileSync(file, original);
        }
    });
});
