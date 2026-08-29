/**
 * @fileoverview 验证评审台账、发布准入和清单命中率的业务接线
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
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

/**
 * 提取 Ship 的准入判决规则
 * @returns 准入判决正文
 */
function clearanceBlock(): string {
    const text = read("skills/ship/SKILL.md");
    const from = text.indexOf("Judge from the raw records you parsed above");
    const to = text.indexOf("**Staleness detection:**", from);
    return text.slice(from, to);
}

describe("clearance requires all three conditions", () => {
    const block = clearanceBlock();

    test("extracts a substantive decision block", () => {
        expect(block.length).toBeGreaterThan(400);
    });

    test("requires clean status, a seven-day window, and current HEAD", () => {
        expect(block).toMatch(/status: "clean"/);
        expect(block).toMatch(/within 7 days/);
        expect(block).toMatch(/`commit` matches the current HEAD/);
    });

    test("explains every NOT CLEARED reason", () => {
        expect(block).toMatch(/no `review` record for this plan/);
        expect(block).toMatch(/is `issues_found`/);
        expect(block).toMatch(/older than 7 days/);
        expect(block).toMatch(/`commit` is not the current HEAD/);
    });

    test("explains why an older commit cannot clear later commits", () => {
        expect(block).toMatch(
            /A clean review of an older commit does not\s*clear the commits that followed it/,
        );
    });

    test("never grants plan-scoped clearance from standalone review", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/Standalone reviews grant no plan-scoped clearance/);
        expect(text).toMatch(/`plan: "none"`[\s\S]{0,120}never produces CLEARED/);
        expect(text).toMatch(/no plan-scoped review on this\s*branch/);
    });

    test("runs a pre-landing review when no clean review exists", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/No prior code review found — ship will run its own pre-landing review/);
    });
});

describe("review staleness detection", () => {
    test("compares a stored commit with HEAD and counts later commits", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/git rev-list --count <stored-commit>\.\.HEAD/);
        expect(text).toMatch(/may be stale — \{N\} commits since review/);
    });

    test("requires commit-backed staleness for every shown record", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/For each shown row, compare its `commit`/);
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
        const start = text.indexOf('{"type":"review"');
        const write = text.slice(start, start + 400);
        for (const field of ['"plan"', '"status"']) {
            expect(write, `Review ledger write omits ${field}`).toContain(field);
        }
        expect(write).not.toMatch(/"(?:ts|commit)":/);
        expect(write).toMatch(/"status":"clean\|issues_found"/);
        expect(read("bin/parax-review-log.ts")).toContain("WRITER_OWNED_FIELDS");
    });

    test("prints the HEAD trailer used by ship", () => {
        expect(read("bin/parax-review-log.ts")).toContain('"\\n---HEAD---\\n"');
    });
});

describe("review ledger round trip", () => {
    let home = "";

    beforeAll(() => {
        home = mkdtempSync(join(tmpdir(), "parax-clearance-"));
    });

    afterAll(() => {
        rmSync(home, {recursive: true, force: true});
    });

    /**
     * 执行隔离 HOME 下的生产命令
     * @param args Bun 命令参数
     * @param stdin 可选标准输入
     * @returns 合并后的标准输出和错误输出
     */
    const run = (args: string[], stdin?: string): string => {
        const process = Bun.spawnSync(["bun", ...args], {
            cwd: ROOT,
            stdin: stdin === undefined ? undefined : Buffer.from(stdin),
            env: {...globalThis.process.env, HOME: home},
            stdout: "pipe",
            stderr: "pipe",
        });
        return new TextDecoder().decode(process.stdout) +
            new TextDecoder().decode(process.stderr);
    };

    test("reads back all review fields with the HEAD trailer", () => {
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
        const output = run(["bin/parax-review-log.ts", "read"]);
        expect(output).toContain("---HEAD---");
        for (const field of ["plan", "status", "commit", "checklists"]) {
            expect(output, `Round trip omitted ${field}`).toContain(field);
        }
    });

    test("aggregates review checklist data through the stats command", () => {
        const output = run(["bin/parax-checklist-stats.ts"]);
        expect(output).toMatch(/CHECKLIST_STATS: \d+ reviews analyzed/);
        expect(output).toMatch(/security: \d+\/\d+ dispatched/);
    });
});

describe("checklist statistics share one contract", () => {
    test("reads statistics from the strict Review Ledger parser", () => {
        const source = read("bin/parax-checklist-stats.ts");
        expect(source).toContain("readAllProjectReviewRecords");
        expect(source).not.toMatch(/writeFileSync|appendFileSync|appendJsonl|readJsonl/);
    });

    test("uses zero findings across ten dispatches as the adaptive gate", () => {
        const text = read("skills/review/SKILL.md");
        expect(text).toContain("bin/parax-checklist-stats.ts");
        expect(text).toMatch(/\[GATE_CANDIDATE\]\\?`? \(0 findings in 10\+ dispatches\)/);
    });

    test("aggregates statistics across branches", () => {
        expect(read("skills/review/SKILL.md")).toMatch(
            /all branches,\s*not just this one/,
        );
    });

    test("never gates insurance checklists", () => {
        const text = read("skills/review/SKILL.md");
        expect(text).toMatch(/\[NEVER_GATE\]\\?`? → always dispatch regardless of hit rate/);
        expect(text).toMatch(/insurance checklists — they run even when silent/);
    });
});
