#!/usr/bin/env bun
/**
 * @fileoverview 验证 Plan Case 使用的评审状态读取
 */

import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const REVIEW_LOG = join(ROOT, "bin", "parax-review-log.ts");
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
 * @returns 子进程结果
 */
function readPlanCase() {
    return run([process.execPath, REVIEW_LOG, "read-plan-case", plan]);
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
        ["config", "user.email", "plan-case-review@fixture.test"],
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
            "planBasename",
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

    test("selects exact-plan records and classifies non-clean engineering review as unresolved", () => {
        writeReview({
            type: "plan-review",
            status: "clean",
            plan: basename(plan),
            unresolved: 0,
            critical_gaps: 0,
            issues_found: 1,
            mode: "HOLD_SCOPE",
            scope_proposed: 0,
            scope_accepted: 0,
            scope_deferred: 0,
        });
        writeReview({
            type: "plan-eng-review",
            status: "issues_open",
            plan: basename(plan),
            unresolved: 1,
            issues_found: 1,
            critical_gaps: 0,
            mode: "FULL_REVIEW",
        });

        const result = readPlanCase();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const state = JSON.parse(result.stdout.toString());
        expect(state.planReview.state).toBe("ready");
        expect(state.engineeringReview.state).toBe("unresolved");
        expect(state.newestReview.commitsSince).toBe(0);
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
            critical_gaps: 0,
            issues_found: 0,
            mode: "HOLD_SCOPE",
            scope_proposed: 0,
            scope_accepted: 0,
            scope_deferred: 0,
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
});
