/**
 * @fileoverview 验证规划评审账本生成器的事务、字段和失败分支
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genParaxReviewLog} from "../scripts/resolvers/gen-parax-review-log.ts";

describe("gen-parax-review-log", () => {
    test("Plan Review records only the one usable outside result", () => {
        const output = genParaxReviewLog("plan-review");
        expect(output).toContain('"source":"<subagent-only|codex-only>"');
        expect(output).toContain('"consensus_confirmed":0,"consensus_disagree":0');
        expect(output).not.toContain("Only `codex+subagent` may have non-zero consensus");
    });
    test("Case uses the existing writer without engineering fields or a nested batch", () => {
        const output = genParaxReviewLog("plan-case-review");
        expect(output).toContain('"type":"plan-case-review"');
        expect(output).toContain('"phase":"plan-case-review"');
        expect(output).toContain('"unresolved":N,"issues_found":N');
        expect(output).toContain("Only after the independent CASE, Plan, phase tasks and accepted TODOs");
        expect(output).toContain("No usable\nresult means no outside record");
        expect(output).not.toContain('"mode":');
        expect(output).not.toContain('"initial_score":');
        expect(output).not.toContain("write-plan-case");
    });


    test("Plan Review writes the closed batch and rejects fabricated unavailable evidence", () => {
        const output = genParaxReviewLog("plan-review");
        expect(output).toContain('write-plan-review "$PLAN_FILE"');
        expect(output).toContain('"outsideVoice":null');
        expect(output).toContain('source:"unavailable"` is never persisted');
        expect(output).toContain("same Plan, commit, and semantic values");
        expect(output).toContain("latest valid record for each review type and phase");
        expect(output).toContain("even when older history matches");
    });
    test("Plan Design Review separates six scored passes from its four completion values", () => {
        const output = genParaxReviewLog("plan-design-review");
        expect(output).toContain('"planDesignReview":{"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N}');
        expect(output).toContain("write-plan-design-review");
        expect(output).toContain("No UI writes no row");
        expect(output).toContain("all six scored passes (Pass 1–6) reach 8");
        expect(output).toContain("Pass 7 records decisions, not a score");
        expect(output).not.toContain("all seven passes reach 8");
        expect(output).not.toContain("approved_mockup_run_ids");
    });
    test("engineering output includes the writer's required semantic fields", () => {
        const output = genParaxReviewLog("plan-eng-review");
        for (const field of ["unresolved", "critical_gaps", "issues_found", "mode"]) {
            expect(output).toContain(`"${field}":`);
        }
        expect(output).not.toContain("design_review_run_id");
        expect(output).not.toContain("approved_mockup_run_ids");
        expect(output).not.toContain("designEvidence");
        expect(output).toContain("Only if confirmed not saved, retry the same input once");
        expect(output).toContain("FULL_REVIEW|SCOPE_REDUCED");
        expect(output).toContain('"status":"<clean|issues_open>"');
    });
    test.each(["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"])("%s verifies uncertain writes before continuing or retrying", (skill) => {
        const output = genParaxReviewLog(skill);
        expect(output).toContain("existing `read` command");
        expect(output).toContain("exact Plan, phase, commit, and complete semantic values");
        expect(output).toContain("confirm every requested record");
        expect(output).toContain("confirmed saved, use those real records without appending again");
        expect(output).toContain("report that saving is\nunconfirmed");
        expect(output).toContain("do not repeat them or claim a rollback");
        if (skill === "plan-design-review") {
            expect(output).toContain("do not retry automatically");
        } else {
            expect(output).toContain("Only if confirmed not saved, retry the same input once");
            expect(output).toContain("read back once more and STOP; do not retry again");
        }
    });
    test.each(["FULL_REVIEW", "SCOPE_REDUCED"])("engineering records and reports round-trip with mode %s", (mode) => {
        const directory = mkdtempSync(join(tmpdir(), "engineering-ledger-"));
        const env = {...process.env, HOME: join(directory, "home"),
            TMPDIR: join(directory, "tmp"), PARAX_STATE_ROOT: join(directory, "state")};
        mkdirSync(env.HOME, {recursive: true});
        mkdirSync(env.TMPDIR, {recursive: true});
        try {
            for (const args of [
                ["init", "-q", "-b", "main"],
                ["-c", "user.name=Generator Test", "-c", "user.email=generator@example.test",
                    "commit", "--allow-empty", "-qm", "seed"],
            ]) {
                const result = Bun.spawnSync(["git", ...args], {
                    cwd: directory, env, stdout: "pipe", stderr: "pipe",
                });
                expect(result.exitCode, result.stderr.toString()).toBe(0);
            }
            const input = {type: "plan-eng-review", plan: "tester--main-plan-20261005-120000.md",
                status: "issues_open", unresolved: 1, critical_gaps: 0, issues_found: 2, mode};
            const cli = join(import.meta.dir, "../bin/parax-review-log.ts");
            const written = Bun.spawnSync([process.execPath, cli, "write"], {
                cwd: directory, env, stdin: new TextEncoder().encode(JSON.stringify(input)),
                stdout: "pipe", stderr: "pipe",
            });
            expect(written.exitCode, written.stderr.toString()).toBe(0);
            const read = Bun.spawnSync([process.execPath, cli, "read"], {
                cwd: directory, env, stdout: "pipe", stderr: "pipe",
            });
            expect(read.exitCode, read.stderr.toString()).toBe(0);
            const records = JSON.parse(read.stdout.toString().split("\n---HEAD---")[0]!);
            expect(records).toHaveLength(1);
            expect(records[0]).toMatchObject(input);
            expect(records[0]).not.toHaveProperty("design_review_run_id");
            expect(records[0]).not.toHaveProperty("approved_mockup_run_ids");
            const voice = {type: "outside-voice", status: "issues_found", plan: input.plan,
                phase: "plan-eng-review", source: "codex-only", findings: 3,
                consensus_confirmed: 0, consensus_disagree: 0};
            const outside = Bun.spawnSync([process.execPath, cli, "write"], {
                cwd: directory, env, stdin: new TextEncoder().encode(JSON.stringify(voice)),
                stdout: "pipe", stderr: "pipe",
            });
            expect(outside.exitCode, outside.stderr.toString()).toBe(0);
            const slug = Bun.spawnSync([process.execPath, join(import.meta.dir, "../bin/parax-slug.ts")], {
                cwd: directory, env, stdout: "pipe", stderr: "pipe",
            });
            expect(slug.exitCode, slug.stderr.toString()).toBe(0);
            const project = join(env.PARAX_STATE_ROOT, "projects", slug.stdout.toString().trim());
            const planPath = join(project, input.plan);
            mkdirSync(project, {recursive: true});
            writeFileSync(planPath, "# Plan\n\n## Problem Statement\nReview the engineering scope.\n");
            const rendered = Bun.spawnSync([process.execPath, cli, "render-report", planPath], {
                cwd: directory, env, stdout: "pipe", stderr: "pipe",
            });
            expect(rendered.exitCode, rendered.stderr.toString()).toBe(0);
            const output = JSON.parse(rendered.stdout.toString());
            expect(output.dashboard).toContain("codex-only; 3 findings; 0 confirmed; 0 disagree");
            expect(output.dashboard).toContain("| Plan Eng Review | 1 |");
            const report = readFileSync(output.reportPath, "utf8");
            expect(report).toContain("| Outside Voice | automatic | Independent plan challenge | 1 | issues_found | 3 findings");
            expect(report).toContain("| Plan Eng Review | /parax:plan-eng-review | Architecture and tests | 1 | issues_open | 2 issues · 0 critical gaps |");
            for (const invalid of [
                {...input, mode: "unknown"},
                {...input, status: "issues_found"},
                {...voice, plan: undefined},
                {...voice, findings: undefined},
                {...voice, source: "unavailable"},
                {...voice, source: "codex+subagent"},
                {...voice, consensus_confirmed: 1},
            ]) {
                const rejected = Bun.spawnSync([process.execPath, cli, "write"], {
                    cwd: directory, env, stdin: new TextEncoder().encode(JSON.stringify(invalid)),
                    stdout: "pipe", stderr: "pipe",
                });
                expect(rejected.exitCode, rejected.stdout.toString()).not.toBe(0);
            }
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    });
    test.each(["plan-review", "plan-eng-review"])("%s retains outside-only unresolved decisions and critical gaps", (type) => {
        const directory = mkdtempSync(join(tmpdir(), "outside-counts-ledger-"));
        const env = {...process.env, HOME: join(directory, "home"),
            TMPDIR: join(directory, "tmp"), PARAX_STATE_ROOT: join(directory, "state")};
        mkdirSync(env.HOME, {recursive: true});
        mkdirSync(env.TMPDIR, {recursive: true});
        try {
            for (const args of [
                ["init", "-q", "-b", "main"],
                ["-c", "user.name=Generator Test", "-c", "user.email=generator@example.test",
                    "commit", "--allow-empty", "-qm", "seed"],
            ]) {
                const result = Bun.spawnSync(["git", ...args], {cwd: directory, env, stdout: "pipe", stderr: "pipe"});
                expect(result.exitCode, result.stderr.toString()).toBe(0);
            }
            const cli = join(import.meta.dir, "../bin/parax-review-log.ts");
            /**
             * 在隔离仓库中执行账本命令
             * @param args 命令参数
             * @param input 可选语义输入
             */
            const run = (args: string[], input?: unknown) => Bun.spawnSync([process.execPath, cli, ...args], {
                cwd: directory, env,
                stdin: input === undefined ? "ignore" : Buffer.from(JSON.stringify(input)),
                stdout: "pipe", stderr: "pipe",
            });
            const slug = Bun.spawnSync([process.execPath, join(import.meta.dir, "../bin/parax-slug.ts")], {
                cwd: directory, env, stdout: "pipe", stderr: "pipe",
            });
            expect(slug.exitCode, slug.stderr.toString()).toBe(0);
            const project = join(env.PARAX_STATE_ROOT, "projects", slug.stdout.toString().trim());
            mkdirSync(project, {recursive: true});
            const plan = "tester--main-plan-20261005-120000.md";
            const planPath = join(project, plan);
            writeFileSync(planPath, "# Plan\n\n## Problem Statement\nVerify review counters.\n");
            for (const counts of [{unresolved: 1, critical_gaps: 0}, {unresolved: 0, critical_gaps: 1}]) {
                const semantic = {unresolved: counts.unresolved, critical_gaps: counts.critical_gaps, issues_found: 0,
                    mode: type === "plan-review" ? "HOLD_SCOPE" : "FULL_REVIEW",
                    ...(type === "plan-review" ? {scope_proposed: 0, scope_accepted: 0, scope_deferred: 0} : {})};
                const row = {type, plan, status: "issues_open", ...semantic};
                const written = type === "plan-review"
                    ? run(["write-plan-review", planPath], {planReview: semantic, outsideVoice: {
                        source: "codex-only", findings: 1, consensus_confirmed: 0, consensus_disagree: 0,
                    }})
                    : run(["write"], row);
                expect(written.exitCode, written.stderr.toString()).toBe(0);
                const read = run(["read"]);
                expect(read.exitCode, read.stderr.toString()).toBe(0);
                const records = JSON.parse(read.stdout.toString().split("\n---HEAD---")[0]!) as Record<string, unknown>[];
                expect(records.filter((record) => record.type === type).at(-1)).toMatchObject(row);
                for (const invalid of [{...row, status: "clean"}, {...row, unresolved: -1}, {...row, critical_gaps: 0.5}]) {
                    expect(run(["write"], invalid).exitCode).not.toBe(0);
                }
            }
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    });

    test("generic output retains the caller type and state-root expression", () => {
        const output = genParaxReviewLog("review");
        expect(output).toContain('"type":"review"');
        expect(output).toContain("${PARAX_STATE_ROOT:-$HOME/.parax}");
    });
});
