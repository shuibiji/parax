// * @fileoverview 验证学习记录检索与过滤语义
import {describe, test, expect, beforeAll, afterAll} from "bun:test";
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";

const ROOT = join(import.meta.dir, "..");
// 工具自算 slug(对齐 gstack:调用方不传)。cwd=ROOT 有 origin,桶名由 parax-slug 动态推出;
// HOME 沙箱化(此前直写真实 ~/.parax 是脏点),写临时目录不碰真实数据。
const SLUG = Bun.spawnSync(["bun", "bin/parax-slug.ts"], {cwd: ROOT, stdout: "pipe", stderr: "ignore"}).stdout.toString().trim();
let HOME = "";
let DIR = "";

// 距今 days 天前的 ISO 日期(yyyy-mm-dd)。
function daysAgo(days: number): string {
    return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

function search(...args: string[]): Array<Record<string, unknown>> {
    const p = Bun.spawnSync(["bun", "bin/parax-learning.ts", "search", ...args], {
        cwd: ROOT,
        env: {...process.env, HOME},
        stdout: "pipe",
        stderr: "ignore",
    });
    // 先断言进程成功:错误路径的空输出不许伪装成"空结果"
    expect(p.exitCode).toBe(0);
    return JSON.parse(p.stdout.toString());
}

beforeAll(() => {
    HOME = mkdtempSync(join(tmpdir(), "parax-search-test-"));
    DIR = join(HOME, ".parax", "projects", SLUG);
    mkdirSync(DIR, {recursive: true});
    const rows = [
        // skill 字段与正文完全不同词,钉死"skill 不参与匹配"
        {skill: "plan", type: "pitfall", key: "race-window", insight: "watcher lags writes by a second", confidence: 9, source: "user-stated", ts: daysAgo(2)},
        {skill: "implement", type: "pattern", key: "batch-probe", insight: "probe codegraph before editing", confidence: 7, source: "user-stated", ts: daysAgo(3)},
        // 同 type+key 两条,旧的应被最新覆盖
        {type: "tool", key: "bun-flag", insight: "old wording", confidence: 5, source: "user-stated", ts: daysAgo(40)},
        {type: "tool", key: "bun-flag", insight: "bun test needs explicit dir", confidence: 6, source: "user-stated", ts: daysAgo(1)},
        // observed 且 60 天前:有效置信度应衰减 2 点
        {type: "operational", key: "stale-obs", insight: "ci cache misses on monday", confidence: 8, source: "observed", ts: daysAgo(60)},
        // inferred 同样衰减;cross-model 不衰减;files 路径参与匹配
        {type: "architecture", key: "old-guess", insight: "maybe queue backs up", confidence: 7, source: "inferred", ts: daysAgo(90)},
        {type: "tool", key: "dual-voice", insight: "both models flagged it", confidence: 7, source: "cross-model", ts: daysAgo(90), files: ["scripts/resolvers/gen-outside-voice.ts"]},
        // source 缺失且 90 天前:不衰减 —— 无从判断它是观察来的还是用户明说的,不臆断(对齐参照实现)
        {type: "preference", key: "no-source", insight: "tabs over spaces here", confidence: 8, ts: daysAgo(90)},
    ];
    writeFileSync(join(DIR, "learnings.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\nnot-json-line\n");

    // 另一个项目的桶。跨项目检索的信任门只放行 trusted === true 的记录,
    // 这里把会被误放行的几种写法都摆上:缺字段的、字符串 "true" 的、非用户来源的。
    const otherDir = join(HOME, ".parax", "projects", "acme-other-project");
    mkdirSync(otherDir, {recursive: true});
    const otherRows = [
        {type: "pitfall", key: "other-user-stated", insight: "user said watcher lags here too", confidence: 8, source: "user-stated", trusted: true, ts: daysAgo(2)},
        {type: "pitfall", key: "other-observed", insight: "watcher lags observed elsewhere", confidence: 8, source: "observed", trusted: false, ts: daysAgo(2)},
        {type: "tool", key: "other-trusted-missing", insight: "legacy row without the field", confidence: 8, source: "user-stated", ts: daysAgo(2)},
        {type: "tool", key: "other-trusted-string", insight: "hand-edited row", confidence: 8, source: "user-stated", trusted: "true", ts: daysAgo(2)},
        {type: "tool", key: "other-project-fact", insight: "only visible with cross-project", confidence: 9, source: "user-stated", trusted: true, ts: daysAgo(2)},
    ];
    writeFileSync(join(otherDir, "learnings.jsonl"), otherRows.map((r) => JSON.stringify(r)).join("\n") + "\n");
});

afterAll(() => {
    rmSync(HOME, {recursive: true, force: true});
});

describe("search flag parsing", () => {
    test("an empty query returns deduplicated valid records by effective confidence", () => {
        const all = search();
        // 有效置信度:race-window 9 > no-source 8(不衰减)> batch-probe 7 = dual-voice 7 > bun-flag 6 = stale-obs(8-2) 6 > old-guess(7-3) 4
        expect(all.map((r) => r.key)).toEqual(["race-window", "no-source", "batch-probe", "dual-voice", "bun-flag", "stale-obs", "old-guess"]);
    });

    test("--limit works in the first argument position without entering the query", () => {
        expect(search("--limit", "100").length).toBe(7);
        expect(search("--limit", "2").length).toBe(2);
    });

    test("--query uses token OR semantics for multiple terms", () => {
        const hits = search("--query", "watcher codegraph");
        expect(hits.map((r) => r.key).sort()).toEqual(["batch-probe", "race-window"]);
    });

    test("--type combines with --query", () => {
        const hits = search("--type", "pitfall", "--query", "watcher");
        expect(hits.length).toBe(1);
        expect(hits[0]!.key).toBe("race-window");
    });
});

describe("search semantics", () => {
    test("the skill field does not participate in query matching", () => {
        expect(search("--query", "plan").length).toBe(0);
        expect(search("--query", "implement").length).toBe(0);
    });

    test("duplicate type and key pairs keep the newest record", () => {
        const hits = search("--query", "bun");
        expect(hits.length).toBe(1);
        expect(hits[0]!.insight).toBe("bun test needs explicit dir");
    });

    test("observed and inferred records decay while durable sources do not", () => {
        expect(search("--query", "monday")[0]!._effectiveConfidence).toBe(6);   // observed 8-2
        expect(search("--query", "queue")[0]!._effectiveConfidence).toBe(4);    // inferred 7-3
        expect(search("--query", "watcher")[0]!._effectiveConfidence).toBe(9);  // user-stated 原样
        expect(search("--query", "flagged")[0]!._effectiveConfidence).toBe(7);  // cross-model 原样
    });

    test("records without a source do not decay", () => {
        // 90 天前、置信 8。若把"无 source"也算进衰减,会掉到 5 —— 这正是移植时多写的那一支。
        expect(search("--query", "tabs")[0]!._effectiveConfidence).toBe(8);
    });

    test("file paths participate in matching", () => {
        const hits = search("--query", "outside-voice");
        expect(hits.length).toBe(1);
        expect(hits[0]!.key).toBe("dual-voice");
    });

    test("search defaults to the current project", () => {
        expect(search().every((r) => r.key !== "other-project-fact")).toBe(true);
    });

    test("--cross-project admits only user-stated records from other projects", () => {
        // 信任门是白名单:必须严格等于布尔 true 才放行。
        // 只写"不等于 false"会让缺字段的老记录、手改的、别的工具写的全部混进来——
        // 那等于让某个项目里 AI 自己总结的经验去影响另一个项目的评审。
        const keys = search("--cross-project").map((r) => r.key);
        expect(keys).toContain("other-user-stated");
        expect(keys).not.toContain("other-observed");
        expect(keys).not.toContain("other-trusted-missing");
        expect(keys).not.toContain("other-trusted-string");
    });

    test("cross-project results are marked while local results are not", () => {
        const rows = search("--cross-project");
        expect(rows.find((r) => r.key === "other-user-stated")?._crossProject).toBe(true);
        expect(rows.find((r) => r.key === "race-window")?._crossProject).toBeUndefined();
    });

    test("results sort by effective confidence descending", () => {
        const all = search();
        const confs = all.map((r) => r._effectiveConfidence as number);
        expect(confs).toEqual([...confs].sort((a, b) => b - a));
    });
});
