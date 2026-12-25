/**
 * @fileoverview 验证评审台账、发布准入和清单命中率的业务接线
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库内文件
 * @param relativePath 仓库内相对路径
 * @returns 文件正文
 */
const read = (relativePath: string): string =>
    readFileSync(join(ROOT, relativePath), "utf8");

describe("Ship code review handoff", () => {
    test("runs its own pre-landing review regardless of prior clearance", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toContain("prior clearance never replaces the current pre-landing review");
        expect(text).toContain("Never skip the pre-landing review");
    });
});

describe("review staleness detection", () => {
    test("compares a stored commit with HEAD and counts later commits", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/git rev-list --count <stored-commit>\.\.<returned-head>/);
        expect(text).toMatch(/may be stale — \{N\} commits since review/);
    });

    test("checks commit drift only for rows with a review record", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/For each row with a review record, compare its `commit`/);
        expect(text).not.toContain("has no commit tracking");
    });

    test("suppresses staleness noise when every record matches HEAD", () => {
        expect(read("skills/ship/SKILL.md"))
            .toMatch(/matches the current HEAD, display no staleness notes/);
    });
});

describe("review and ship field agreement", () => {
    test("keeps writer-owned fields out of the Review producer payload", () => {
        const text = read("skills/review/SKILL.md");
        const start = text.indexOf("Set `REVIEW_RECORD`");
        const end = text.indexOf('parax-review-log.ts" write', start);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        const write = text.slice(start, end);
        for (const field of ['`type:"review"`', "`plan`", '`status:"clean"`']) {
            expect(write, `Review ledger write omits ${field}`).toContain(field);
        }
        expect(write).not.toMatch(/["`](?:ts|commit)["`:]/);
        expect(write).toContain('`status:"clean"` for zero remaining or `"issues_found"` otherwise');
        expect(read("lib/services/review-log.ts")).toContain("WRITER_OWNED_FIELDS");
    });

    test("prints the HEAD trailer used by ship", () => {
        expect(read("bin/parax-review-log.ts")).toContain('"\\n---HEAD---\\n"');
    });
});

describe("review ledger round trip", () => {
    let home = "";

    beforeEach(() => {
        home = mkdtempSync(join(tmpdir(), "parax-clearance-"));
    });

    afterEach(() => {
        rmSync(home, {recursive: true, force: true});
    });

    /**
     * 执行隔离 HOME 下的生产命令
     * @param args Bun 命令参数
     * @param stdin 可选标准输入
     * @returns 命令标准输出
     */
    const run = (args: string[], stdin?: string): string => {
        const process = Bun.spawnSync(["bun", ...args], {
            cwd: ROOT,
            stdin: stdin === undefined ? undefined : Buffer.from(stdin),
            env: {...globalThis.process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: join(home, "state")},
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(process.exitCode, process.stderr.toString()).toBe(0);
        return process.stdout.toString();
    };

    /**
     * 写入一条已派发安全清单的评审记录
     */
    function seedReview(): void {
        const record = {
            type: "review",
            plan: "none",
            status: "clean",
            issues_found: 0,
            critical: 0,
            informational: 0,
            quality_score: 10,
            checklists: {
                security: {
                    dispatched: true,
                    findings: 0,
                    critical: 0,
                    informational: 0,
                },
            },
        };
        run(["bin/parax-review-log.ts", "write"], JSON.stringify(record));
    }

    test("reads back all review fields with the HEAD trailer", () => {
        seedReview();
        const output = run(["bin/parax-review-log.ts", "read"]);
        expect(output).toContain("---HEAD---");
        for (const field of ["plan", "status", "commit", "checklists"]) {
            expect(output, `Round trip omitted ${field}`).toContain(field);
        }
    });

    test("aggregates review checklist data through the stats command", () => {
        seedReview();
        const output = run(["bin/parax-checklist-stats.ts"]);
        expect(output).toMatch(/CHECKLIST_STATS: 1 reviews analyzed/);
        expect(output).toMatch(/security: 1\/1 dispatched/);
    });
});

describe("checklist statistics share one contract", () => {
    test("reads statistics from the strict Review Ledger parser", () => {
        const source = read("bin/parax-checklist-stats.ts");
        expect(source).toContain("readAllProjectReviewRecords");
        expect(source).not.toMatch(/writeFileSync|appendFileSync|appendJsonl|readJsonl/);
    });

    test("uses zero findings across ten dispatches as the adaptive gate", () => {
        const text = read("skills/review/sections/quality-checks.md");
        expect(text).toContain("bin/parax-checklist-stats.ts");
        expect(text).toMatch(/\[GATE_CANDIDATE\]\\?`? \(0 findings in 10\+ dispatches\)/);
    });

    test("aggregates statistics across branches", () => {
        expect(read("skills/review/sections/quality-checks.md")).toMatch(
            /per-checklist hit rates across all branches/,
        );
    });

    test("never gates insurance checklists", () => {
        const text = read("skills/review/sections/quality-checks.md");
        expect(text).toMatch(/\[NEVER_GATE\]\\?`? → always dispatch regardless of hit rate/);
        expect(text).toMatch(/insurance checklists — they run even when silent/);
    });
});
