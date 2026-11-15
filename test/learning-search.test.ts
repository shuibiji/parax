/**
 * @fileoverview 通过隔离子进程验证经验检索的参数解析与筛选语义
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
let SLUG = "";
let HOME = "";
let DIR = "";
let OTHER_FILE = "";
let OTHER_TEXT = "";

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
        env: {...process.env, HOME, PARAX_STATE_ROOT: join(HOME, ".parax")},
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
    SLUG = Bun.spawnSync(["bun", "bin/parax-slug.ts"], {
        cwd: ROOT,
        env: {...process.env, HOME, PARAX_STATE_ROOT: join(HOME, ".parax")},
        stdout: "pipe",
        stderr: "ignore",
    }).stdout.toString().trim();
    DIR = join(HOME, ".parax", "projects", SLUG);
    mkdirSync(DIR, {recursive: true});
    const rows = [
        {type: "pitfall", key: "race-window", insight: "watcher lags writes by a second", confidence: 9, source: "user-stated", skill: "plan", trusted: true, ts: daysAgo(2)},
        {type: "pattern", key: "batch-probe", insight: "inspect dependencies before editing", confidence: 7, source: "user-stated", skill: "implement", trusted: true, ts: daysAgo(3)},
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

    const otherDir = join(HOME, ".parax", "projects", "acme-other-project");
    mkdirSync(otherDir, {recursive: true});
    const otherRows = [
        {type: "pitfall", key: "other-user-stated", insight: "user said watcher lags here too", confidence: 8, source: "user-stated", trusted: true, ts: daysAgo(2)},
        {type: "pitfall", key: "other-observed", insight: "watcher lags observed elsewhere", confidence: 8, source: "observed", trusted: false, ts: daysAgo(2)},
        {type: "tool", key: "other-project-fact", insight: "only visible with cross-project", confidence: 9, source: "user-stated", trusted: true, ts: daysAgo(2)},
    ];
    OTHER_FILE = join(otherDir, "learnings.jsonl");
    OTHER_TEXT = `${otherRows.map((row) => JSON.stringify(row)).join("\n")}\n`;
    writeFileSync(OTHER_FILE, OTHER_TEXT);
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
        const hits = search("--query", "watcher dependencies");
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
        const legacy = [undefined, "true", 1, null].map((trusted, index) => ({
            type: "tool", key: `not-boolean-true-${index}`, insight: "legacy trust marker",
            confidence: 8, source: "user-stated", trusted, ts: daysAgo(1),
        }));
        writeFileSync(OTHER_FILE, OTHER_TEXT + legacy.map((row) => JSON.stringify(row)).join("\n") + "\n");
        try {
            const keys = search("--cross-project").map((row) => row.key);
            expect(keys).toContain("other-user-stated");
            expect(keys).not.toContain("other-observed");
            for (const row of legacy) {
                expect(keys).not.toContain(row.key);
            }
        } finally {
            writeFileSync(OTHER_FILE, OTHER_TEXT);
        }
    });

    test("skips malformed cross-project lines and keeps trusted records", () => {
        const malformed = `${OTHER_TEXT}not-json\n`;
        expect(malformed, "Cross-project mutation did not change the fixture").not.toBe(OTHER_TEXT);
        writeFileSync(OTHER_FILE, malformed);
        try {
            const result = runSearch("--cross-project");
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout).map((row: {key: string}) => row.key)).toContain("other-user-stated");
        } finally {
            writeFileSync(OTHER_FILE, OTHER_TEXT);
        }
    });

    test("reports failed project discovery and still returns current-project results", () => {
        const projects = join(HOME, ".parax", "projects");
        chmodSync(projects, 0o300);
        try {
            const result = runSearch("--cross-project");
            expect(result.status, result.stderr).toBe(0);
            expect(result.stderr).toContain("learning: cannot list projects");
            expect(result.stderr).toContain(projects);
            const rows = JSON.parse(result.stdout) as Array<{key: string; _crossProject?: boolean}>;
            expect(rows.map((row) => row.key)).toContain("race-window");
            expect(rows.every((row) => row._crossProject === undefined)).toBe(true);
        } finally {
            chmodSync(projects, 0o755);
        }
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

    test("skips entries without a ledger without reporting an error", () => {
        const stray = join(HOME, ".parax", "projects", ".DS_Store");
        writeFileSync(stray, "");
        try {
            const result = runSearch("--cross-project");
            expect(result.status, result.stderr).toBe(0);
            expect(result.stderr).toBe("");
            expect(JSON.parse(result.stdout).map((row: {key: string}) => row.key)).toContain("other-user-stated");
        } finally {
            rmSync(stray, {force: true});
        }
    });

    for (const target of ["ledger", "directory"] as const) {
        test(`keeps readable records when another project's ${target} is unreadable`, () => {
            const readable = join(HOME, ".parax", "projects", "z-readable-project");
            const unreadable = target === "ledger" ? OTHER_FILE : join(OTHER_FILE, "..");
            mkdirSync(readable);
            writeFileSync(join(readable, "learnings.jsonl"), `${JSON.stringify({type: "pattern", key: "readable-peer", insight: "Keep the existing convention", confidence: 8, source: "user-stated", trusted: true, ts: daysAgo(1)})}\n`);
            chmodSync(unreadable, 0o000);
            try {
                const result = runSearch("--cross-project");
                expect(result.status, result.stderr).toBe(0);
                expect(result.stderr).toContain(OTHER_FILE);
                expect(result.stderr).toContain("EACCES");
                const keys = JSON.parse(result.stdout).map((row: {key: string}) => row.key);
                expect(keys).toContain("race-window");
                expect(keys).toContain("readable-peer");
                expect(keys).not.toContain("other-user-stated");
            } finally {
                chmodSync(unreadable, target === "ledger" ? 0o600 : 0o755);
                rmSync(readable, {recursive: true, force: true});
            }
        });
    }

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
            {type: "tool", key: "older-tie", confidence: 6, ts: "2026-01-01T00:00:00.000Z"},
        ];
        try {
            writeFileSync(file, rows.map((row) => JSON.stringify(row)).join("\n") + "\ninvalid\n");
            const hits = search("--limit", "100");
            expect(hits).toHaveLength(10);
            expect(search("--query", "obsolete-only")).toEqual([]);
            expect(search("--query", "CURRENT-ONLY")[0]?.key).toBe("updated");
            const scores = Object.fromEntries(hits.map((row) => [row.key, row._effectiveConfidence]));
            expect(scores).toMatchObject({future: 8, "missing-score": 5, "zero-score": 5,
                "unknown-source": 8, "default-decay": 3, floor: 0, "before-period": 7});
            const keys = hits.map((row) => row.key);
            expect(keys.indexOf("newer-tie")).toBeLessThan(keys.indexOf("older-tie"));
            expect(search("--limit", "2")).toEqual(hits.slice(0, 2));
            expect(search()).toHaveLength(10);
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
                cwd: ROOT, env: {...process.env, HOME, PARAX_STATE_ROOT: join(HOME, ".parax")}, stdout: "pipe", stderr: "pipe",
            });
            expect(stats.exitCode, stats.stderr.toString()).toBe(0);
            expect(JSON.parse(stats.stdout.toString())).toMatchObject({rawCount: 6, visibleCount: 4, averageConfidence: 7.3});
        } finally {
            writeFileSync(file, original);
        }
    });
});

describe("cross-project merge", () => {
    test("drops untrusted rows before keeping the newest row for each type and key across projects", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-search-merge-"));
        try {
            const current = join(home, ".parax", "projects", SLUG);
            const other = join(home, ".parax", "projects", "acme-merge-project");
            mkdirSync(current, {recursive: true});
            mkdirSync(other, {recursive: true});
            writeFileSync(join(current, "learnings.jsonl"), `${JSON.stringify({type: "tool", key: "shared-key", insight: "current older", confidence: 8, source: "user-stated", trusted: true, ts: daysAgo(4)})}\n`);
            writeFileSync(join(other, "learnings.jsonl"), `${[
                {type: "tool", key: "shared-key", insight: "other newer", confidence: 8, source: "user-stated", trusted: true, ts: daysAgo(1)},
                {type: "pitfall", key: "shadowed", insight: "trusted older", confidence: 8, source: "user-stated", trusted: true, ts: daysAgo(5)},
                {type: "pitfall", key: "shadowed", insight: "untrusted newer", confidence: 8, source: "inferred", trusted: false, ts: daysAgo(1)},
            ].map((row) => JSON.stringify(row)).join("\n")}\n`);
            const child = Bun.spawnSync(["bun", "bin/parax-learning.ts", "search", "--cross-project"], {
                cwd: ROOT,
                env: {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(child.exitCode, child.stderr.toString()).toBe(0);
            const rows = JSON.parse(child.stdout.toString()) as Array<{key: string; insight: string}>;
            expect(rows.filter((row) => row.key === "shared-key").map((row) => row.insight)).toEqual(["other newer"]);
            expect(rows.filter((row) => row.key === "shadowed").map((row) => row.insight)).toEqual(["trusted older"]);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("keeps the current project on equal timestamps with different spellings and the last row within each project", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-search-same-day-"));
        try {
            const current = join(home, ".parax", "projects", SLUG);
            const other = join(home, ".parax", "projects", "acme-same-day-project");
            mkdirSync(current, {recursive: true});
            mkdirSync(other, {recursive: true});
            const today = daysAgo(0);
            writeFileSync(join(current, "learnings.jsonl"), `${[
                {type: "tool", key: "same-day", insight: "current first", confidence: 8, source: "user-stated", trusted: true, ts: today.replace("Z", "+00:00")},
                {type: "tool", key: "same-day", insight: "current update", confidence: 8, source: "user-stated", trusted: true, ts: today.replace("Z", "+00:00")},
            ].map((row) => JSON.stringify(row)).join("\n")}\n`);
            writeFileSync(join(other, "learnings.jsonl"), `${JSON.stringify({type: "tool", key: "same-day", insight: "other same day", confidence: 8, source: "user-stated", trusted: true, ts: today})}\n`);
            const child = Bun.spawnSync(["bun", "bin/parax-learning.ts", "search", "--cross-project"], {
                cwd: ROOT,
                env: {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(child.exitCode, child.stderr.toString()).toBe(0);
            const rows = JSON.parse(child.stdout.toString()) as Array<{key: string; insight: string}>;
            expect(rows.filter((row) => row.key === "same-day").map((row) => row.insight)).toEqual(["current update"]);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });
});
