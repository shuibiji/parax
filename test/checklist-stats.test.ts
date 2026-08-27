/**
 * @fileoverview 验证跨分支清单命中率和自适应门统计
 */
import {describe, test, expect, beforeEach, afterAll} from "bun:test";
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin/parax-checklist-stats.ts");
const SLUG = "zz-test-checklist-stats";

// 隔离主目录和项目台账路径
const FAKE_HOME = mkdtempSync(join(tmpdir(), "parax-stats-test-"));
const DIR = join(FAKE_HOME, ".parax", "projects", SLUG);

/**
 * 写入一份分支评审台账
 * @param branch 分支名称
 * @param records 评审记录
 */
function writeLedger(branch: string, records: unknown[]): void {
    mkdirSync(DIR, {recursive: true});
    const body = records.map((r) => JSON.stringify(r)).join("\n") + "\n";
    writeFileSync(join(DIR, `${branch}-reviews.jsonl`), body);
}

/**
 * 构建一轮清单派发记录
 * @param checklists 清单状态
 * @returns 评审记录
 */
function review(checklists: Record<string, unknown>): unknown {
    return {type: "review", ts: "2026-07-12T00:00:00Z", status: "clean", checklists};
}

/**
 * 运行清单统计命令
 * @param cwd 工作目录
 * @returns 标准输出
 */
function run(cwd = ROOT): string {
    const p = Bun.spawnSync(["bun", BIN, SLUG], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
        env: {...process.env, HOME: FAKE_HOME},
    });
    expect(p.exitCode).toBe(0);
    return p.stdout.toString();
}

beforeEach(() => {
    // 每个用例从空台账起步,不继承上一个用例造的数据。
    rmSync(DIR, {recursive: true, force: true});
});

afterAll(() => {
    rmSync(FAKE_HOME, {recursive: true, force: true});
});

describe("checklist hit-rate statistics", () => {
    test("aggregates review ledgers across branches", () => {
        writeLedger("branch-a", [review({security: {dispatched: true, findings: 1}})]);
        writeLedger("branch-b", [review({security: {dispatched: true, findings: 2}})]);

        const out = run();
        expect(out).toContain("CHECKLIST_STATS: 2 reviews analyzed");
        expect(out).toContain("security: 2/2 dispatched, 3 findings");
    });

    test("excludes dispatched false records from the denominator", () => {
        writeLedger("branch-a", [
            review({testing: {dispatched: true, findings: 0}}),
            review({testing: {dispatched: false, reason: "error"}}),
            review({testing: {dispatched: false, reason: "scope"}}),
        ]);

        expect(run()).toContain("testing: 1/3 dispatched, 0 findings");
    });

    test("requires dispatched to be the boolean true", () => {
        writeLedger("branch-a", [
            review({testing: {dispatched: "false", findings: 0}}),
            review({testing: {dispatched: "true", findings: 0}}),
            review({testing: {dispatched: 1, findings: 0}}),
        ]);

        // 三条全是坏数据,一次真派发都没有。
        expect(run()).not.toContain("testing:");
    });

    test("never gates security or data migration after zero findings", () => {
        const zero = {dispatched: true, findings: 0};
        writeLedger("branch-a", Array.from({length: 12}, () => review({
            security: zero,
            "data-migration": zero,
        })));

        const out = run();
        expect(out).toMatch(/security:.*\[NEVER_GATE\]/);
        expect(out).toMatch(/data-migration:.*\[NEVER_GATE\]/);
        // 保险清单绝不能被判成可淘汰。
        expect(out).not.toMatch(/security:.*\[GATE_CANDIDATE\]/);
    });

    test("marks ten zero-finding dispatches as GATE_CANDIDATE", () => {
        writeLedger("branch-a", Array.from({length: 10}, () => review({
            testing: {dispatched: true, findings: 0},
        })));

        expect(run()).toMatch(/testing:.*\[GATE_CANDIDATE\]/);
    });

    test("does not gate fewer than ten dispatches", () => {
        writeLedger("branch-a", Array.from({length: 9}, () => review({
            testing: {dispatched: true, findings: 0},
        })));

        expect(run()).not.toContain("[GATE_CANDIDATE]");
    });

    test("does not gate a checklist that has found an issue", () => {
        const records = Array.from({length: 20}, () => review({
            testing: {dispatched: true, findings: 0},
        }));
        records.push(review({testing: {dispatched: true, findings: 1}}));
        writeLedger("branch-a", records);

        expect(run()).not.toContain("[GATE_CANDIDATE]");
    });

    test("skips malformed ledger rows without aborting statistics", () => {
        mkdirSync(DIR, {recursive: true});
        writeFileSync(
            join(DIR, "branch-a-reviews.jsonl"),
            [
                "null",
                "[1,2,3]",
                '{"type":"review"}',
                JSON.stringify({type: "review", checklists: {testing: null}}),
                JSON.stringify(review({testing: {dispatched: true, findings: 5}})),
            ].join("\n") + "\n",
        );

        // 前四行各有各的毛病,最后一行是好的:统计要活着跑完,并且只认那一行。
        expect(run()).toContain("testing: 1/2 dispatched, 5 findings");
    });

    test("treats invalid finding counts as zero", () => {
        mkdirSync(DIR, {recursive: true});
        writeFileSync(
            join(DIR, "branch-a-reviews.jsonl"),
            [
                JSON.stringify(review({testing: {dispatched: true, findings: -5}})),
                JSON.stringify(review({testing: {dispatched: true, findings: "many"}})),
                // 1e400 是合法 JSON,解析出来是 Infinity——不加 Number.isFinite 就会把
                // 整个统计的发现数变成 Infinity,命中率永远非零,淘汰机制彻底失效。
                '{"type":"review","checklists":{"testing":{"dispatched":true,"findings":1e400}}}',
                JSON.stringify(review({testing: {dispatched: true, findings: 3}})),
            ].join("\n") + "\n",
        );

        // 四次都是真派发,但只有最后那个 3 算数。
        const out = run();
        expect(out).toContain("testing: 4/4 dispatched, 3 findings");
        expect(out).not.toContain("Infinity");
        expect(out).not.toContain("NaN");
    });

    test("sanitizes malicious slugs before reading project ledgers", () => {
        // 在项目桶的上一层放一份真台账。没洗过的 slug "../escaped" 会正好读到它;
        // 洗过的读的是 projects/escaped(不存在)。两边都返回 0 的测试证明不了任何事,
        // 所以这里让"穿越成功"有可观测的后果。
        const escapeTarget = join(FAKE_HOME, ".parax", "escaped");
        mkdirSync(escapeTarget, {recursive: true});
        writeFileSync(
            join(escapeTarget, "branch-x-reviews.jsonl"),
            JSON.stringify(review({secret: {dispatched: true, findings: 42}})) + "\n",
        );

        const p = Bun.spawnSync(["bun", BIN, "../escaped"], {
            cwd: ROOT,
            stdout: "pipe",
            stderr: "pipe",
            env: {...process.env, HOME: FAKE_HOME},
        });
        expect(p.exitCode).toBe(0);
        const out = p.stdout.toString();

        // 穿越成功的话会读到那份台账,打印出 secret 和 42。洗干净了就什么都读不到。
        expect(out).not.toContain("secret");
        expect(out).not.toContain("42");
        expect(out).toContain("0 reviews analyzed");

        rmSync(escapeTarget, {recursive: true, force: true});
    });

    test("shared artifact scope reads the repository review ledger", () => {
        const repo = mkdtempSync(join(FAKE_HOME, "shared-checklist-"));
        try {
            const paraxDir = join(repo, ".parax");
            const reviewsDir = join(paraxDir, "reviews");
            mkdirSync(reviewsDir, {recursive: true});
            writeFileSync(join(paraxDir, "config.json"), JSON.stringify({
                version: 1,
                artifact_scope: "shared",
            }));
            writeFileSync(
                join(reviewsDir, "main-reviews.jsonl"),
                `${JSON.stringify(review({testing: {dispatched: true, findings: 2}}))}\n`,
            );
            const init = Bun.spawnSync(["git", "init", "-q", repo], {stdout: "pipe", stderr: "pipe"});
            expect(init.exitCode, init.stderr.toString()).toBe(0);

            const out = run(repo);
            expect(out).toContain("CHECKLIST_STATS: 1 reviews analyzed");
            expect(out).toContain("testing: 1/1 dispatched, 2 findings");
        } finally {
            rmSync(repo, {recursive: true, force: true});
        }
    });

    test("returns zero when no ledger exists", () => {
        expect(run()).toContain("CHECKLIST_STATS: 0 reviews analyzed");
    });
});
