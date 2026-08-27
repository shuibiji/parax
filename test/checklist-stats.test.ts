/**
 * @fileoverview 清单命中率统计的黑盒测试。
 *
 * 这个统计驱动"淘汰一份清单"的决策——一份清单被判成常年空手就再也不跑了,
 * 所以每一条判定规则都得钉死:跨分支累加、dispatched 必须严格为真、
 * 保险清单永不淘汰、够次数且零发现才够格被淘汰、脏行不能让整个统计崩掉。
 *
 * 数据根整个重定向到临时目录(改子进程的 HOME),真实主目录一个字节都不碰——
 * 测试删数据得删自己造的,不能去动用户的台账。
 */
import {describe, test, expect, beforeEach, afterAll} from "bun:test";
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin/parax-checklist-stats.ts");
const SLUG = "zz-test-checklist-stats";

/** 假的家目录。统计 bin 从 HOME 推出数据根,指到这里它就只在临时目录里活动。 */
const FAKE_HOME = mkdtempSync(join(tmpdir(), "parax-stats-test-"));
const DIR = join(FAKE_HOME, ".parax", "projects", SLUG);

/** 造一份分支台账。每条记录就是一轮评审。 */
function writeLedger(branch: string, records: unknown[]): void {
    mkdirSync(DIR, {recursive: true});
    const body = records.map((r) => JSON.stringify(r)).join("\n") + "\n";
    writeFileSync(join(DIR, `${branch}-reviews.jsonl`), body);
}

/** 一轮派了某几份清单的评审记录。 */
function review(checklists: Record<string, unknown>): unknown {
    return {type: "review", ts: "2026-07-12T00:00:00Z", status: "clean", checklists};
}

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

describe("清单命中率统计", () => {
    test("跨分支累加:两个分支的台账合并计数,不是只看当前分支", () => {
        writeLedger("branch-a", [review({security: {dispatched: true, findings: 1}})]);
        writeLedger("branch-b", [review({security: {dispatched: true, findings: 2}})]);

        const out = run();
        expect(out).toContain("CHECKLIST_STATS: 2 reviews analyzed");
        expect(out).toContain("security: 2/2 dispatched, 3 findings");
    });

    test("dispatched:false 不进分母——跑挂的那次不算一次派发", () => {
        writeLedger("branch-a", [
            review({testing: {dispatched: true, findings: 0}}),
            review({testing: {dispatched: false, reason: "error"}}),
            review({testing: {dispatched: false, reason: "scope"}}),
        ]);

        expect(run()).toContain("testing: 1/3 dispatched, 0 findings");
    });

    test("dispatched 必须严格为布尔真:字符串 \"false\" 不能冒充成一次派发", () => {
        writeLedger("branch-a", [
            review({testing: {dispatched: "false", findings: 0}}),
            review({testing: {dispatched: "true", findings: 0}}),
            review({testing: {dispatched: 1, findings: 0}}),
        ]);

        // 三条全是坏数据,一次真派发都没有。
        expect(run()).not.toContain("testing:");
    });

    test("保险清单永不淘汰:security / data-migration 零发现也打 NEVER_GATE", () => {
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

    test("够 10 次派发且一条没查到 → GATE_CANDIDATE", () => {
        writeLedger("branch-a", Array.from({length: 10}, () => review({
            testing: {dispatched: true, findings: 0},
        })));

        expect(run()).toMatch(/testing:.*\[GATE_CANDIDATE\]/);
    });

    test("不够 10 次不淘汰——样本太少不能下结论", () => {
        writeLedger("branch-a", Array.from({length: 9}, () => review({
            testing: {dispatched: true, findings: 0},
        })));

        expect(run()).not.toContain("[GATE_CANDIDATE]");
    });

    test("查到过东西就不淘汰,哪怕派了很多次", () => {
        const records = Array.from({length: 20}, () => review({
            testing: {dispatched: true, findings: 0},
        }));
        records.push(review({testing: {dispatched: true, findings: 1}}));
        writeLedger("branch-a", records);

        expect(run()).not.toContain("[GATE_CANDIDATE]");
    });

    test("台账里的脏行跳过,不让整个统计崩掉", () => {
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

    test("发现数是脏值时当 0:负数、字符串、Infinity、NaN 都不污染分子", () => {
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

    test("恶意 slug 不能穿越出项目桶——桶外真有数据也读不到", () => {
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

    test("没有台账时不报错,输出零", () => {
        expect(run()).toContain("CHECKLIST_STATS: 0 reviews analyzed");
    });
});
