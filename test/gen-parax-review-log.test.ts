/**
 * @fileoverview 验证规划评审账本生成器的事务、字段和失败分支
 */
import {seedPlan} from "./helpers/artifact-handoff.ts";
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genParaxReviewLog} from "../scripts/resolvers/gen-parax-review-log.ts";

// 仓库最上层目录和账本命令
const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin/parax-review-log.ts");

/**
 * 创建带正式 Plan 的隔离账本仓库
 * @returns 仓库目录、隔离环境、Plan 文件名和完整路径
 */
function ledgerRepo(): {directory: string; env: Record<string, string>; plan: string; planPath: string} {
    const directory = mkdtempSync(join(tmpdir(), "review-log-generated-"));
    try {
        const env = {...process.env, HOME: join(directory, "home"), TMPDIR: join(directory, "tmp"),
            PARAX_STATE_ROOT: join(directory, "state"), PARAX_ROOT: join(directory, "runtime with spaces")} as Record<string, string>;
        delete env.PARAX_PROJECT_SLUG;
        mkdirSync(env.HOME!, {recursive: true});
        mkdirSync(env.TMPDIR!, {recursive: true});
        symlinkSync(ROOT, env.PARAX_ROOT!, process.platform === "win32" ? "junction" : "dir");
        for (const args of [
            ["init", "-q", "-b", "main"],
            ["-c", "user.name=Generator Test", "-c", "user.email=generator@example.test", "commit", "--allow-empty", "-qm", "seed"],
        ]) {
            const result = Bun.spawnSync(["git", ...args], {cwd: directory, env, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
        }
        const slug = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-slug.ts")], {
            cwd: directory, env, stdout: "pipe", stderr: "pipe",
        });
        expect(slug.exitCode, slug.stderr.toString()).toBe(0);
        const project = join(env.PARAX_STATE_ROOT!, "projects", slug.stdout.toString().trim());
        mkdirSync(project, {recursive: true});
        const plan = "tester--main-plan-20261005-120000.md";
        const planPath = seedPlan(project, plan, "# Plan: Review ledger fixture\n\n## Problem Statement\nRecord the review.\n");
        return {directory, env, plan, planPath};
    } catch (error) {
        rmSync(directory, {recursive: true, force: true});
        throw error;
    }
}

/**
 * 读取隔离仓库的账本记录
 * @param directory 仓库目录
 * @param env 隔离环境
 * @param args 读取范围参数
 * @returns 账本记录
 */
function readLedger(directory: string, env: Record<string, string>, ...args: string[]): Record<string, unknown>[] {
    const read = Bun.spawnSync([process.execPath, CLI, "read", ...args], {cwd: directory, env, stdout: "pipe", stderr: "pipe"});
    expect(read.exitCode, read.stderr.toString()).toBe(0);
    const parts = read.stdout.toString().split("\n---HEAD---\n");
    expect(parts).toHaveLength(2);
    return JSON.parse(parts[0]!);
}

describe("gen-parax-review-log", () => {
    test("pending project TODOs do not block the three review ledgers in restricted Plan Mode", () => {
        for (const skill of ["plan-review", "plan-case-review", "plan-design-review"]) {
            const instructions = genParaxReviewLog(skill);
            expect(instructions).toContain("Normally, save approved TODOs before this ledger write.");
            expect(instructions).toContain("continue with the ledger and report; save those TODOs after exiting Plan Mode");
        }
    });
    test("Plan Review records only the one usable outside result", () => {
        const output = genParaxReviewLog("plan-review");
        expect(output).toContain('"source":"<subagent-only|codex-only|claude-only|agy-only>"');
        expect(output).toContain('"consensus_confirmed":0,"consensus_disagree":0');
        expect(output).not.toContain("Only `codex+subagent` may have non-zero consensus");
        expect(output.replace(/\s+/g, " ")).toContain("The main `issues_found` count is every primary-review finding this round, including fixed ones, and excludes Outside Voice findings.");
    });
    test("Case uses the existing writer without engineering fields or a nested batch", () => {
        const output = genParaxReviewLog("plan-case-review");
        expect(output).toContain('"type":"plan-case-review"');
        expect(output).toContain('"phase":"plan-case-review"');
        expect(output).toContain('"unresolved":N,"issues_found":N');
        expect(output).toContain("After publishing the independent CASE, Plan and phase tasks");
        expect(output).toContain('- `via` — omit it for standalone Case records. For an Autoplan Case main record, add `"via":"autoplan"` to the JSON sent to this same `write` command.');
        expect(output.replace(/\s+/g, " ")).toContain("No usable result means no outside record.");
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
        expect(output).toContain("latest valid record within the last seven days for each review type and phase");
        expect(output).toContain("even when older history matches");
        expect(output).toContain("every requested row in the batch");
        expect(output).toContain("only when it belongs to the current branch");
        expect(output).toContain("an older matching row on the branch alone does not confirm reuse");
        expect(output).not.toMatch(/project-wide\s+`read`|compare[^.]*\btimestamps?\b/i);
        expect(output.replace(/\s+/g, " ")).toContain("Any invalid main or Outside Voice value rejects the whole batch before publication.");
        expect(output.replace(/\s+/g, " ")).toContain("returns the saved records; retain the actual success result.");
    });
    test("Plan Design Review keeps ledger status separate from caller completion requirements", () => {
        const output = genParaxReviewLog("plan-design-review");
        const input = output.match(/^PLAN_DESIGN_REVIEW_INPUT='(.+)'$/m)![1]!;
        expect(JSON.parse(input.replace(/\bN\b/g, '"N"'))).toEqual({
            planDesignReview: {decisions_made: "N", initial_score: "N", overall_score: "N", unresolved: "N"},
        });
        expect(output).toContain("write-plan-design-review");
        expect(output).toContain("**PLAN MODE EXCEPTION — ALWAYS RUN:** For a Plan with UI,");
        expect(output).toContain("This Review Log status is separate from the caller's design-complete requirements.");
        expect(output).not.toContain("all six scored passes");
        expect(output).not.toContain("all seven passes reach 8");
        const flat = output.replace(/\s+/g, " ");
        expect(flat).toContain("Both are integers from 0–10.");
        expect(output.split("```bash")[0]).toContain("If the Plan has no UI, skip this ledger write.");
        expect(flat).toContain("Retain the actual success result.");
        expect(flat).toContain("Only after the required record is confirmed saved, continue with the shared Dashboard and Report from these frozen values.");
        expect(flat).toContain("Status is `clean` when `overall_score >= 8` and `unresolved = 0`; otherwise `issues_open`.");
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
        expect(output).toContain("FULL_REVIEW|SCOPE_REDUCED");
        expect(output).toContain('"status":"<clean|issues_open>"');
    });
    test.each(["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"])("%s verifies uncertain writes before continuing or retrying", (skill) => {
        const output = genParaxReviewLog(skill);
        const flat = output.replace(/\s+/g, " ");
        expect(flat).toContain("If the diagnostic establishes that nothing was saved, say that this write did not save a record and skip the readback.");
        expect(flat).toContain("use `read --branch` on the original branch");
        expect(flat).toContain("Plan, commit at the time of the write, type, phase if present, and complete semantic values");
        expect(flat).toContain("If the complete result is confirmed saved, use those records and continue without another write.");
        expect(flat).toContain("If reading fails, report the read error as well.");
        expect(flat).toContain("report saving as unconfirmed and pause only the steps that need this result");
        if (skill === "plan-design-review") {
            expect(flat).toContain("do not retry automatically");
        } else {
            expect(flat).toContain("Retry at most once, using the same valid input for the original Plan, branch, and commit, and only if the write was not saved and could now succeed.");
            expect(flat).toContain("If the retry fails, apply the same readback rules; never write a third time.");
        }
    });
    test.each(["FULL_REVIEW", "SCOPE_REDUCED"])("engineering records and reports round-trip with mode %s", (mode) => {
        const {directory, env, plan, planPath} = ledgerRepo();
        try {
            const input = {type: "plan-eng-review", plan,
                status: "issues_open", unresolved: 1, critical_gaps: 0, issues_found: 2, mode};
            const written = Bun.spawnSync([process.execPath, CLI, "write"], {
                cwd: directory, env, stdin: new TextEncoder().encode(JSON.stringify(input)),
                stdout: "pipe", stderr: "pipe",
            });
            expect(written.exitCode, written.stderr.toString()).toBe(0);
            const records = readLedger(directory, env);
            expect(records).toHaveLength(1);
            expect(records[0]).toMatchObject(input);
            expect(records[0]).not.toHaveProperty("design_review_run_id");
            expect(records[0]).not.toHaveProperty("approved_mockup_run_ids");
            const voice = {type: "outside-voice", status: "issues_found", plan: input.plan,
                phase: "plan-eng-review", source: "codex-only", findings: 3,
                consensus_confirmed: 0, consensus_disagree: 0};
            const outside = Bun.spawnSync([process.execPath, CLI, "write"], {
                cwd: directory, env, stdin: new TextEncoder().encode(JSON.stringify(voice)),
                stdout: "pipe", stderr: "pipe",
            });
            expect(outside.exitCode, outside.stderr.toString()).toBe(0);
            const rendered = Bun.spawnSync([process.execPath, CLI, "render-report", planPath, "--review", "plan-eng-review", "--cross-model", ""], {
                cwd: directory, env, stdout: "pipe", stderr: "pipe",
            });
            expect(rendered.exitCode, rendered.stderr.toString()).toBe(0);
            const output = JSON.parse(rendered.stdout.toString());
            expect(output.dashboard).toContain("codex-only; 3 findings; 0 confirmed; 0 disagree");
            expect(output.dashboard).toContain("| Plan Eng Review | 1 |");
            const report = readFileSync(output.reportPath, "utf8");
            const lines = report.split("\n");
            expect(lines.find((line) => line.startsWith("| Outside Voice |"))).toContain("| 1 | issues_found | 3 findings");
            expect(lines.find((line) => line.startsWith("| Plan Eng Review |"))).toContain("| 1 | issues_open | 2 issues · 0 critical gaps |");
            for (const [invalid, reason] of [
                [{...input, mode: "unknown"}, "mode must be one of"],
                [{...input, status: "issues_found"}, "status must be one of"],
                [{...voice, plan: undefined}, "record requires plan"],
                [{...voice, findings: undefined}, "record requires findings"],
                [{...voice, source: "unavailable"}, "cannot persist unavailable source"],
                [{...voice, source: "codex+subagent"}, "requires a single source"],
                [{...voice, consensus_confirmed: 1}, "requires zero consensus counts"],
            ] as const) {
                const rejected = Bun.spawnSync([process.execPath, CLI, "write"], {
                    cwd: directory, env, stdin: new TextEncoder().encode(JSON.stringify(invalid)),
                    stdout: "pipe", stderr: "pipe",
                });
                expect(rejected.exitCode).toBe(1);
                expect(rejected.stderr.toString()).toContain(reason);
            }
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    });
    test.each([undefined, "autoplan"])("Case ledger preserves its invocation source (%s)", (via) => {
        const {directory, env, plan, planPath} = ledgerRepo();
        try {
            const input = {type: "plan-case-review", plan, status: "issues_found",
                unresolved: 1, issues_found: 2, ...(via === undefined ? {} : {via})};
            const written = Bun.spawnSync([process.execPath, CLI, "write"], {
                cwd: directory, env, stdin: Buffer.from(JSON.stringify(input)),
                stdout: "pipe", stderr: "pipe",
            });
            expect(written.exitCode, written.stderr.toString()).toBe(0);
            const returned = JSON.parse(written.stdout.toString());
            const records = readLedger(directory, env, "--branch");
            expect(records).toHaveLength(1);
            expect(records[0]).toMatchObject(input);
            expect(records).toEqual(returned.records);
            if (via === undefined) {
                expect(records[0]).not.toHaveProperty("via");
            } else {
                const rejected = Bun.spawnSync([process.execPath, CLI, "write"], {
                    cwd: directory, env, stdin: Buffer.from(JSON.stringify({...input, via: "ship"})),
                    stdout: "pipe", stderr: "pipe",
                });
                expect(rejected.exitCode).toBe(1);
                expect(rejected.stderr.toString()).toContain("via must be one of: autoplan");
                expect(readLedger(directory, env, "--branch")).toEqual(records);
            }
            const rendered = Bun.spawnSync([process.execPath, CLI, "render-report", planPath,
                "--review", "plan-case-review", "--cross-model", ""], {
                cwd: directory, env, stdout: "pipe", stderr: "pipe",
            });
            expect(rendered.exitCode, rendered.stderr.toString()).toBe(0);
            const dashboard = JSON.parse(rendered.stdout.toString()).dashboard as string;
            const row = dashboard.split("\n").find((line) => line.startsWith("| Plan Case Review |"));
            expect(row).toContain(`| issues_found; 2 issues; 1 unresolved${via === undefined ? "" : " (via /autoplan)"} |`);
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    });

    test.each(["plan-review", "plan-eng-review"])("%s retains unresolved decisions and critical gaps with zero main findings", (type) => {
        const {directory, env, plan, planPath} = ledgerRepo();
        try {
            /**
             * 在隔离仓库中执行账本命令
             * @param args 命令参数
             * @param input 可选语义输入
             */
            const run = (args: string[], input?: unknown) => Bun.spawnSync([process.execPath, CLI, ...args], {
                cwd: directory, env,
                stdin: input === undefined ? "ignore" : Buffer.from(JSON.stringify(input)),
                stdout: "pipe", stderr: "pipe",
            });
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
                const records = readLedger(directory, env);
                expect(records.filter((record) => record.type === type).at(-1)).toMatchObject(row);
                for (const [invalid, reason] of [
                    [{...row, status: "clean"}, "status must be issues_open"],
                    [{...row, unresolved: -1}, "unresolved must be a non-negative integer"],
                    [{...row, critical_gaps: 0.5}, "critical_gaps must be a non-negative integer"],
                ] as const) {
                    const rejected = run(["write"], invalid);
                    expect(rejected.exitCode).toBe(1);
                    expect(rejected.stderr.toString()).toContain(reason);
                }
            }
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    });

    test.each([
        ["plan-review", ["plan-review"]],
        ["plan-design-review", ["plan-design-review"]],
        ["plan-eng-review", ["plan-eng-review"]],
        ["plan-case-review", ["plan-case-review", "outside-voice"]],
    ])("%s generated ledger commands run and read back", (skill, types) => {
        const {directory, env, plan, planPath} = ledgerRepo();
        try {
            const blocks = [...genParaxReviewLog(skill).matchAll(/```bash\n([\s\S]*?)\n```/g)].map((match) => match[1]!);
            expect(blocks).toHaveLength(types.length);
            for (const block of blocks) {
                const script = block
                    .replaceAll('"<basename>"', JSON.stringify(plan))
                    .replaceAll('"<exact Plan basename>"', JSON.stringify(plan))
                    .replace(/"<([^"|>]+)(?:\|[^">]*)?>"/g, '"$1"')
                    .replace(/:N\b/g, ":0");
                const result = Bun.spawnSync(["bash", "-c", script], {
                    cwd: directory, env: {...env, PLAN_FILE: planPath}, stdout: "pipe", stderr: "pipe",
                });
                expect(result.exitCode, result.stderr.toString()).toBe(0);
            }
            const records = readLedger(directory, env, "--branch");
            expect(records.map((record) => record.type)).toEqual(types);
            expect(records.every((record) => record.plan === plan)).toBe(true);
            if (skill === "plan-design-review") {
                expect(records[0]).toMatchObject({status: "issues_open", initial_score: 0, overall_score: 0,
                    unresolved: 0, decisions_made: 0});
            }
            if (skill === "plan-case-review") {
                expect(records[1]).toMatchObject({status: "clean", phase: "plan-case-review", source: "codex+subagent",
                    findings: 0, consensus_confirmed: 0, consensus_disagree: 0});
            }
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    });

});

test("external reviews retain identity through strict writers, readback and rendering", () => {
    const {directory, env, planPath} = ledgerRepo();
    try {
        /**
         * 执行台账命令并返回原生结果
         * @param args 命令参数
         * @param input 语义输入
         */
        const run = (args: string[], input?: unknown) => Bun.spawnSync([process.execPath, CLI, ...args], {
            cwd: directory, env, stdin: input ? Buffer.from(JSON.stringify(input)) : "ignore", stdout: "pipe", stderr: "pipe",
        });
        const planReview = {unresolved: 0, critical_gaps: 0, issues_found: 0, mode: "HOLD_SCOPE",
            scope_proposed: 0, scope_accepted: 0, scope_deferred: 0};
        const identity = {host: "codex", agent: "claude"};
        const outsideVoice = {...identity, source: "claude-only", findings: 0, consensus_confirmed: 0, consensus_disagree: 0};
        expect(run(["write-plan-review", planPath], {planReview, outsideVoice}).exitCode).toBe(0);
        const designOutsideVoices = {host: "claude", agent: "agy", status: "clean", source: "agy-only"};
        expect(run(["write-design-outside-voices"], {designOutsideVoices}).exitCode).toBe(0);
        const path = join(directory, "batch.json");
        const voice = {...identity, status: "clean", source: "claude+subagent", consensusConfirmed: 2, consensusDisagree: 1};
        writeFileSync(path, JSON.stringify({planReview, planReviewVoice: voice, designReview: null,
            engineeringReview: {status: "clean", unresolved: 0, issuesFound: 0, criticalGaps: 0, mode: "FULL_REVIEW"},
            engineeringReviewVoice: {...voice, agent: "agy", source: "agy+subagent"}}));
        expect(run(["write-autoplan", planPath, path]).exitCode).toBe(0);
        const audit = {type: "adversarial-review", status: "clean", gate: "skipped", ...identity,
            source: "claude-only", consensus_confirmed: 0, consensus_disagree: 0};
        expect(run(["write"], audit).exitCode).toBe(0);
        const review = {type: "codex-review", status: "clean", gate: "pass", findings: 0, findings_fixed: 0,
            host: "codex", agent: "agy"};
        expect(run(["write"], review).exitCode).toBe(0);
        const records = readLedger(directory, env, "--branch");
        expect(records.find((row) => row.type === "outside-voice")).toMatchObject(outsideVoice);
        expect(records.find((row) => row.type === "design-outside-voices")).toMatchObject(designOutsideVoices);
        expect(records.filter((row) => row.type === "autoplan-voices")).toMatchObject([
            {...identity, source: "claude+subagent", consensus_confirmed: 2, consensus_disagree: 1},
            {host: "codex", agent: "agy", source: "agy+subagent", consensus_confirmed: 2, consensus_disagree: 1},
        ]);
        expect(records.at(-2)).toMatchObject(audit);
        expect(records.at(-1)).toMatchObject(review);
        const output = run(["render-report", planPath, "--review", "plan-review", "--cross-model", ""]);
        expect(output.exitCode, output.stderr.toString()).toBe(0);
        const rendered = JSON.parse(output.stdout.toString());
        expect(rendered.dashboard).toContain("claude-only; host codex; agent claude");
        const report = readFileSync(rendered.reportPath, "utf8");
        expect(report).toContain("| AGY Review |");
        expect(report).toContain("**AGY:** this branch");
        expect(report).toContain("0 disagree · claude-only; host codex; agent claude");
        expect(report).not.toContain("**CODEX:**");
        for (const [bad, reason] of [
            [{host: "other"}, "host must be one of"], [{agent: 5}, "agent must be one of"],
            [{agent: "agy"}, "agent must match source"], [{host: "claude"}, "external agent must differ from host"],
            [{source: "other-only"}, "source must be one of"],
            [{source: "agy-only", agent: "agy", consensus_disagree: 1}, "requires zero consensus counts"],
            [{consensus_confirmed: 1}, "requires zero consensus counts"],
        ] as const) {
            const rejected = run(["write"], {...audit, ...bad});
            expect(rejected.exitCode).toBe(1);
            expect(rejected.stderr.toString()).toContain(reason);
        }
        expect(readLedger(directory, env, "--branch")).toEqual(records);
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});

test("a Codex host cannot omit the external agent and report a Codex self review", () => {
    const {directory, env} = ledgerRepo();
    try {
        const input = {type: "codex-review", host: "codex", status: "clean", gate: "pass", findings: 0, findings_fixed: 0};
        const result = Bun.spawnSync([process.execPath, CLI, "write"], {
            cwd: directory, env, stdin: Buffer.from(JSON.stringify(input)), stdout: "pipe", stderr: "pipe",
        });
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("external agent must differ from host");
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});
