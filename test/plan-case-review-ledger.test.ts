#!/usr/bin/env bun
/**
 * @fileoverview 验证 Plan Case 评审状态读取和完成记录的类型化事务
 */

import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {createHash} from "node:crypto";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const REVIEW_LOG = join(ROOT, "bin", "parax-review-log.ts");
const PLAN_CLI = join(ROOT, "bin", "parax-plan.ts");
const SLUG_CLI = join(ROOT, "bin", "parax-slug.ts");

let root = "";
let repo = "";
let home = "";
let stateRoot = "";
let projectDir = "";
let plan = "";
let env: Record<string, string>;

/**
 * 运行隔离仓库中的命令
 * @param command 命令及参数
 * @param input 可选标准输入
 * @returns 子进程结果
 */
function run(command: string[], input?: string) {
    return Bun.spawnSync(command, {
        cwd: repo,
        env,
        stdin: input === undefined ? undefined : Buffer.from(input),
        stdout: "pipe",
        stderr: "pipe",
    });
}

/**
 * 计算当前计划摘要
 * @returns 十六进制摘要
 */
function planSha(): string {
    return createHash("sha256").update(readFileSync(plan)).digest("hex");
}

/**
 * 写入一条旧版单记录评审事件
 * @param record 语义记录
 */
function writeReview(record: Record<string, unknown>): void {
    const result = run(
        [process.execPath, REVIEW_LOG, "write"],
        JSON.stringify(record),
    );
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 读取 Plan Case 使用的严格评审状态
 * @param sha256 计划摘要
 * @returns 子进程结果
 */
function readPlanCase(sha256: string = planSha()) {
    return run([process.execPath, REVIEW_LOG, "read-plan-case", plan, sha256]);
}

/**
 * 写入 Plan Case 完成事务的语义输入
 * @param input 外部复核语义值
 * @returns 输入路径
 */
function planCaseInput(input: Record<string, unknown> = {
    source: "unavailable",
    consensusConfirmed: 0,
    consensusDisagree: 0,
}): string {
    const path = join(root, "plan-case-review.json");
    writeFileSync(path, `${JSON.stringify(input, null, 2)}\n`);
    return path;
}

/**
 * 发布 Plan Case 完成记录
 * @param inputPath 语义输入路径
 * @param sha256 计划摘要
 * @returns 子进程结果
 */
function writePlanCase(inputPath: string, sha256: string = planSha()) {
    return run([
        process.execPath,
        REVIEW_LOG,
        "write-plan-case",
        plan,
        sha256,
        inputPath,
    ]);
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "parax-plan-case-ledger-"));
    repo = join(root, "repo");
    home = join(root, "home");
    stateRoot = join(home, ".parax");
    env = {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot} as Record<string, string>;
    mkdirSync(repo);
    mkdirSync(home);
    for (const args of [
        ["init", "-q", "-b", "main"],
        ["config", "user.name", "plan case fixture"],
        ["config", "user.email", "plan-case@fixture.test"],
    ]) {
        const result = run(["git", ...args]);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    expect(run(["git", "add", "README.md"]).exitCode).toBe(0);
    expect(run(["git", "commit", "-qm", "fixture"]).exitCode).toBe(0);
    const slugResult = run([process.execPath, SLUG_CLI]);
    expect(slugResult.exitCode, slugResult.stderr.toString()).toBe(0);
    projectDir = join(stateRoot, "projects", slugResult.stdout.toString().trim());
    mkdirSync(projectDir, {recursive: true});
    plan = join(projectDir, "tester-main-plan-20260830-010203.md");
    writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
});

afterEach(() => {
    rmSync(root, {recursive: true, force: true});
});

describe("Plan Case typed Review Ledger chain", () => {
    test("returns one fixed absent state without creating a ledger", () => {
        const result = readPlanCase();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const state = JSON.parse(result.stdout.toString());
        expect(Object.keys(state)).toEqual([
            "planPath",
            "sha256",
            "planBasename",
            "designReviewRunId",
            "approvedMockupRunIds",
            "planReview",
            "engineeringReview",
            "newestReview",
        ]);
        expect(state.planReview).toEqual({
            state: "absent",
            olderThanSevenDays: false,
            record: null,
        });
        expect(state.engineeringReview).toEqual(state.planReview);
        expect(state.newestReview).toBeNull();
        expect(existsSync(join(projectDir, "main-reviews.jsonl"))).toBe(false);
    });

    test("selects exact-plan records and classifies accepted engineering risk", () => {
        writeReview({
            type: "plan-review",
            status: "clean",
            plan: basename(plan),
            unresolved: 0,
            issues_found: 1,
        });
        writeReview({
            type: "plan-eng-review",
            status: "issues_found",
            plan: basename(plan),
            unresolved: 1,
            issues_found: 1,
            critical_gaps: 0,
            design_review_run_id: "none",
            approved_mockup_run_ids: [],
            risk_accepted: {
                by: "operator",
                reason: "Known compatibility limit",
                mitigations: "Return a clear error",
            },
        });

        const result = readPlanCase();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const state = JSON.parse(result.stdout.toString());
        expect(state.planReview.state).toBe("ready");
        expect(state.engineeringReview.state).toBe("risk-accepted");
        expect(state.engineeringReview.record.risk_accepted).toEqual({
            by: "operator",
            reason: "Known compatibility limit",
            mitigations: "Return a clear error",
        });
        expect(state.newestReview.commitsSince).toBe(0);
    });

    test("rejects engineering evidence from another design identity", () => {
        writeReview({
            type: "plan-eng-review",
            status: "clean",
            plan: basename(plan),
            unresolved: 0,
            issues_found: 0,
            critical_gaps: 0,
            design_review_run_id: "older-design",
            approved_mockup_run_ids: [],
        });
        const result = readPlanCase();
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("PLAN_CASE: STALE_DESIGN_REVIEW");
    });

    test("reports review age and commits since the newest matching record", () => {
        const head = run(["git", "rev-parse", "--short", "HEAD"])
            .stdout.toString().trim();
        const ledger = join(projectDir, "main-reviews.jsonl");
        writeFileSync(ledger, `${JSON.stringify({
            type: "plan-review",
            ts: "2026-08-01T00:00:00.000Z",
            status: "clean",
            commit: head,
            plan: basename(plan),
            unresolved: 0,
            issues_found: 0,
        })}\n`);
        writeFileSync(join(repo, "later.txt"), "later\n");
        expect(run(["git", "add", "later.txt"]).exitCode).toBe(0);
        expect(run(["git", "commit", "-qm", "later"]).exitCode).toBe(0);

        const result = readPlanCase();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const state = JSON.parse(result.stdout.toString());
        expect(state.planReview.olderThanSevenDays).toBe(true);
        expect(state.newestReview.commitsSince).toBe(1);
    });

    test("publishes CASE then atomically writes both completion rows and deduplicates retry", () => {
        const caseBody = join(root, "case-body.md");
        writeFileSync(
            caseBody,
            "### S1: Build it\nGiven valid input\nWhen it runs\nThen it returns HTTP 200\n",
        );
        const prepared = run([process.execPath, PLAN_CLI, "revision-prepare", plan]);
        expect(prepared.exitCode, prepared.stderr.toString()).toBe(0);
        const revision = Object.fromEntries(
            prepared.stdout.toString().trim().split("\n").map((line) => {
                const separator = line.indexOf("=");
                return [line.slice(0, separator), line.slice(separator + 1)];
            }),
        );
        writeFileSync(revision["PLAN_TEMP"]!, readFileSync(plan));
        const staged = run([
            process.execPath,
            PLAN_CLI,
            "case-replace-staged",
            revision["PLAN_TEMP"]!,
            caseBody,
        ]);
        expect(staged.exitCode, staged.stderr.toString()).toBe(0);
        const published = run([
            process.execPath,
            PLAN_CLI,
            "plan-replace",
            plan,
            revision["PLAN_TEMP"]!,
            revision["PLAN_BASE"]!,
        ]);
        expect(published.exitCode, published.stderr.toString()).toBe(0);
        const snapshotResult = run([process.execPath, PLAN_CLI, "snapshot-durable", plan]);
        expect(snapshotResult.exitCode, snapshotResult.stderr.toString()).toBe(0);
        const snapshot = JSON.parse(snapshotResult.stdout.toString());
        expect(snapshot.caseReport).toContain("### S1: Build it");

        const input = planCaseInput();
        const first = writePlanCase(input, snapshot.sha256);
        expect(first.exitCode, first.stderr.toString()).toBe(0);
        const written = JSON.parse(first.stdout.toString());
        expect(written.records.map((record: Record<string, unknown>) => record.type))
            .toEqual(["plan-case", "outside-voice"]);
        expect(written.records[0]).toMatchObject({
            plan: basename(plan),
            plan_sha256: snapshot.sha256,
            design_review_run_id: "none",
            approved_mockup_run_ids: [],
        });
        expect(Object.hasOwn(written.records[1], "plan")).toBe(false);
        expect(statSync(written.ledgerPath).mode & 0o777).toBe(0o600);
        const inode = statSync(written.ledgerPath).ino;

        const repeated = writePlanCase(input, snapshot.sha256);
        expect(repeated.exitCode, repeated.stderr.toString()).toBe(0);
        expect(statSync(written.ledgerPath).ino).toBe(inode);
        expect(readFileSync(written.ledgerPath, "utf8").trim().split("\n")).toHaveLength(2);
    });

    test("rejects missing CASE stale SHA and malformed input without a ledger", () => {
        const input = planCaseInput();
        const missing = writePlanCase(input);
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr.toString()).toContain("PLAN_CASE: MISSING_CASE_REPORT");
        expect(existsSync(join(projectDir, "main-reviews.jsonl"))).toBe(false);

        writeFileSync(
            plan,
            "# Plan\n\n## Problem Statement\nBuild it.\n\n" +
            "## PARAX CASE REPORT\n\n" +
            "### S1: Build it\nGiven valid input\nWhen it runs\nThen it returns HTTP 200\n",
        );
        const stale = writePlanCase(input, "0".repeat(64));
        expect(stale.exitCode).toBe(1);
        expect(stale.stderr.toString()).toContain("stale Plan snapshot");
        expect(existsSync(join(projectDir, "main-reviews.jsonl"))).toBe(false);

        writeFileSync(input, '{"source":"unavailable"}\n');
        const malformed = writePlanCase(input);
        expect(malformed.exitCode).toBe(1);
        expect(malformed.stderr.toString()).toContain("fields must appear exactly in this order");
        expect(existsSync(join(projectDir, "main-reviews.jsonl"))).toBe(false);
    });
});
