/**
 * @fileoverview 验证清单统计只消费严格解析的跨分支评审台账
 */
import {afterAll, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin/parax-checklist-stats.ts");
const SLUG = "zz-test-checklist-stats";
const FAKE_HOME = mkdtempSync(join(tmpdir(), "parax-stats-test-"));
const DIR = join(FAKE_HOME, ".parax", "projects", SLUG);

/**
 * 构建已派发清单记录
 * @param findings 发现数量
 * @returns 规范清单记录
 */
function dispatched(findings: number): Record<string, unknown> {
    return {
        dispatched: true,
        findings,
        critical: 0,
        informational: findings,
    };
}

/**
 * 构建跳过的清单记录
 * @param reason 跳过原因
 * @returns 规范清单记录
 */
function skipped(reason: "scope" | "gated" | "small-diff" | "error"): Record<string, unknown> {
    return {dispatched: false, reason};
}

/**
 * 构建规范代码评审记录
 * @param checklists 清单状态
 * @returns 评审记录
 */
function review(checklists: Record<string, unknown>): Record<string, unknown> {
    return {
        type: "review",
        ts: "2026-08-29T00:00:00.000Z",
        status: "clean",
        commit: "abcdef0",
        plan: "none",
        issues_found: 0,
        critical: 0,
        informational: 0,
        quality_score: 10,
        checklists: Object.fromEntries(Object.entries(checklists).sort(([left], [right]) => (
            left.localeCompare(right)
        ))),
    };
}

/**
 * 写入一份规范分支评审台账
 * @param branch 分支名称
 * @param records 评审记录
 */
function writeLedger(branch: string, records: Record<string, unknown>[]): void {
    mkdirSync(DIR, {recursive: true});
    const body = `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
    writeFileSync(join(DIR, `${branch}-reviews.jsonl`), body);
}

/**
 * 运行清单统计命令
 * @param cwd 调用目录
 * @param stateRoot 状态目录
 * @returns 命令结果
 */
function runFull(cwd = ROOT, stateRoot = join(FAKE_HOME, ".parax")): {exitCode: number; stdout: string; stderr: string} {
    const processResult = Bun.spawnSync(["bun", BIN], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
        env: {
            ...process.env,
            HOME: FAKE_HOME,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_PROJECT_SLUG: SLUG,
        },
    });
    return {
        exitCode: processResult.exitCode,
        stdout: processResult.stdout.toString(),
        stderr: processResult.stderr.toString(),
    };
}

/**
 * 运行清单统计并返回标准输出
 * @returns 标准输出
 */
function run(): string {
    const result = runFull();
    expect(result.exitCode, result.stderr).toBe(0);
    return result.stdout;
}

beforeEach(() => {
    rmSync(DIR, {recursive: true, force: true});
});

afterAll(() => {
    rmSync(FAKE_HOME, {recursive: true, force: true});
});

describe("checklist hit-rate statistics", () => {
    test("aggregates strictly parsed review ledgers across branches", () => {
        writeLedger("branch-a", [review({security: dispatched(1)})]);
        writeLedger("branch-b", [review({security: dispatched(2)})]);

        const output = run();
        expect(output).toContain("CHECKLIST_STATS: 2 reviews analyzed");
        expect(output).toContain("security: 2/2 dispatched, 3 findings");
    });

    test("reads existing ledgers outside a Git repository", () => {
        writeLedger("main", [review({testing: dispatched(2)})]);
        const result = runFull(FAKE_HOME);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("testing: 1/1 dispatched, 2 findings");
    });

    test("rejects a relative state root before reading records", () => {
        const result = runFull(FAKE_HOME, "relative");
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("state root must be absolute");
        expect(result.stdout).toBe("");
    });

    test("counts skipped checklists in analyzed reviews but not dispatches", () => {
        writeLedger("branch-a", [
            review({testing: dispatched(0)}),
            review({testing: skipped("error")}),
            review({testing: skipped("scope")}),
        ]);

        expect(run()).toContain("testing: 1/3 dispatched, 0 findings");
    });

    test("never gates security or data migration after zero findings", () => {
        writeLedger("branch-a", Array.from({length: 12}, () => review({
            security: dispatched(0),
            "data-migration": dispatched(0),
        })));

        const output = run();
        expect(output).toMatch(/security:.*\[NEVER_GATE\]/);
        expect(output).toMatch(/data-migration:.*\[NEVER_GATE\]/);
        expect(output).not.toMatch(/security:.*\[GATE_CANDIDATE\]/);
    });

    test("marks only ten zero-finding dispatches as a gate candidate", () => {
        writeLedger("branch-a", Array.from({length: 10}, () => review({
            testing: dispatched(0),
        })));
        expect(run()).toMatch(/testing:.*\[GATE_CANDIDATE\]/);

        writeLedger("branch-a", Array.from({length: 9}, () => review({
            testing: dispatched(0),
        })));
        expect(run()).not.toContain("[GATE_CANDIDATE]");
    });

    test("does not gate a checklist that found an issue", () => {
        const records = Array.from({length: 20}, () => review({testing: dispatched(0)}));
        records.push(review({testing: dispatched(1)}));
        writeLedger("branch-a", records);

        expect(run()).not.toContain("[GATE_CANDIDATE]");
    });

    test("malformed ledger records stop statistics instead of producing partial counts", () => {
        mkdirSync(DIR, {recursive: true});
        const file = join(DIR, "branch-a-reviews.jsonl");
        writeFileSync(file, `${JSON.stringify(review({testing: dispatched(5)}))}\nnot-json\n`);

        const result = runFull();
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("invalid JSON");
        expect(result.stderr).toContain(file);
    });


    test("returns zero when no ledger exists", () => {
        expect(run()).toContain("CHECKLIST_STATS: 0 reviews analyzed");
    });
});
