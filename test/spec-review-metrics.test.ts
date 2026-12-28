/**
 * @fileoverview 验证 Plan 和 Plan Review 的 Spec Review 统计合同
 */

import {planProject, projectRows, planBody} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {genPlanDirection} from "../scripts/resolvers/gen-plan-direction.ts";
import {parsePlanRef} from "../lib/db";
import {PLAN_BASE_SECTION_FIELDS} from "../lib/services/plan.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-spec-review.ts");
const roots: string[] = [];

type Fixture = {
    root: string;
    repo: string;
    home: string;
    state: string;
    tmp: string;
    plan: string;
};

/**
 * 在隔离目录运行子进程
 * @param fixture 测试夹具
 * @param command 命令参数
 * @param stdin 发布计划时使用的语义输入
 * @returns 子进程结果
 */
function run(fixture: Fixture, command: string[], stdin?: string) {
    return Bun.spawnSync(command, {
        cwd: fixture.repo,
        env: {
            ...process.env,
            PARAX_PROJECT_SLUG: undefined,
            GIT_DIR: undefined,
            GIT_WORK_TREE: undefined,
            GIT_INDEX_FILE: undefined,
            HOME: fixture.home,
            PARAX_STATE_ROOT: fixture.state,
            TMPDIR: fixture.tmp,
        },
        stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
        stdout: "pipe",
        stderr: "pipe",
    });
}

/**
 * 执行必须成功的 Git 命令
 * @param fixture 测试夹具
 * @param args Git 参数
 */
function git(fixture: Fixture, ...args: string[]): void {
    const result = run(fixture, ["git", ...args]);
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 创建正式 Plan 和隔离状态目录
 * @returns 测试夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-spec-review-"));
    roots.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const state = join(root, "state");
    const tmp = join(root, "tmp");
    for (const path of [repo, home, state, tmp]) {
        mkdirSync(path, {recursive: true});
    }
    const value = {
        root,
        repo,
        home,
        state,
        tmp,
        plan: "",
    };
    git(value, "init", "-q", "-b", "main");
    git(value, "config", "user.name", "spec review fixture");
    git(value, "config", "user.email", "spec@fixture.test");
    git(value, "remote", "add", "origin", "https://example.com/acme/widget.git");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git(value, "add", "README.md");
    git(value, "commit", "-qm", "seed");
    const accepted = {
        ...Object.fromEntries(PLAN_BASE_SECTION_FIELDS.map(([field]) => [field, null])),
        title: "Review the proposed change",
        problemStatement: "Save the review result with the accepted Plan.",
        independentReviewEvidence: null,
        reviewerConcerns: null,
    };
    const published = run(value, ["bun", join(ROOT, "bin/parax-plan.ts"), "publish"], JSON.stringify(accepted));
    expect(published.exitCode, published.stderr.toString()).toBe(0);
    const receipt = published.stdout.toString().split("\n")[0]!;
    expect(receipt).toStartWith("PLAN_PUBLISHED=");
    value.plan = receipt.slice("PLAN_PUBLISHED=".length);
    return value;
}

/**
 * 写入统计语义输入
 * @param fixture 测试夹具
 * @param overrides 字段覆盖值
 * @returns 输入文件路径
 */
function input(fixture: Fixture, overrides: Record<string, unknown> = {}): string {
    const path = join(fixture.tmp, `spec-${crypto.randomUUID()}.json`);
    writeFileSync(path, `${JSON.stringify({
        iterations: 2,
        issues_found: 4,
        issues_fixed: 3,
        remaining: 1,
        quality_score: 8,
        ...overrides,
    })}\n`);
    return path;
}

/**
 * 统计当前项目已写入的规格评审指标
 * @param value 已发布方案的夹具
 */
function metricCount(value: Fixture) {
    const project = planProject({PARAX_STATE_ROOT: value.state}, value.plan);
    return projectRows(project, "SELECT count(*) AS total FROM parax_reviews WHERE kind = 'spec-review'")[0]!.total;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Spec Review analytics", () => {
    test("rejects a missing metrics target without creating the database", () => {
        const value = fixture();
        value.state = join(value.root, "cold");
        const result = run(value, ["bun", CLI, "write", "plan-review", value.plan, input(value)]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("UNREADABLE_PLAN");
        expect(existsSync(join(value.state, "parax.db"))).toBe(false);
    });

    test("binds both metric rows to the Plan and excludes them from completed reviews", () => {
        const value = fixture();
        const {planKey} = parsePlanRef(value.plan);
        const rules = genPlanDirection({skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/"});
        const path = join(value.tmp, "metrics.json");
        writeFileSync(path, [...rules.matchAll(/```json\n([\s\S]*?)\n```/g)][1]![1]!);
        const first = run(value, ["bun", CLI, "write", "plan-review", value.plan, path]);
        expect(first.exitCode, first.stderr.toString()).toBe(0);
        const output = JSON.parse(first.stdout.toString()) as {
            record: Record<string, unknown>;
        };
        const project = planProject({PARAX_STATE_ROOT: value.state}, value.plan);
        expect(existsSync(join(value.state, "analytics", "spec-review.jsonl"))).toBe(false);
        expect(output.record).toEqual({
            ts: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
            skill: "plan-review",
            plan: planKey,
            iterations: 2,
            issues_found: 4,
            issues_fixed: 3,
            remaining: 1,
            quality_score: 8,
        });
        expect(statSync(join(value.state, "parax.db")).mode & 0o777).toBe(0o600);

        const metrics = {
            iterations: 1,
            issues_found: 0,
            issues_fixed: 0,
            remaining: 0,
            quality_score: 10,
        };
        const second = run(value, ["bun", CLI, "write", "plan-review", value.plan, input(value, metrics)]);
        expect(second.exitCode, second.stderr.toString()).toBe(0);
        const lines = projectRows(project, `SELECT details_json FROM parax_reviews r JOIN parax_plans p ON p.id = r.plan_id AND p.project_id = r.project_id
            WHERE kind = 'spec-review' AND status IS NULL AND p.plan_key = ? ORDER BY r.rowid`, planKey)
            .map((row) => String(row.details_json));
        const read = run(value, ["bun", join(ROOT, "bin/parax-review-log.ts"), "read"]);
        expect(read.exitCode).toBe(0);
        expect(JSON.parse(read.stdout.toString().split("\n---HEAD---")[0]!)).toEqual([]);
        const secondRecord = JSON.parse(second.stdout.toString()).record;
        expect(secondRecord).toEqual({skill: "plan-review", ts: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), plan: planKey, ...metrics});
        expect(lines.map((line) => JSON.parse(line))).toEqual([output.record, secondRecord]);
    });

    test("accepts CRLF metrics JSON and rejects NUL without adding another row", () => {
        const value = fixture();
        const path = input(value);
        const json = JSON.stringify(JSON.parse(readFileSync(path, "utf8")), null, 2).replaceAll("\n", "\r\n");
        const args = ["bun", CLI, "write", "plan", value.plan, path];
        writeFileSync(path, json);
        const result = run(value, args);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(JSON.parse(result.stdout.toString()).record.quality_score).toBe(8);
        writeFileSync(path, `${json}\0`);
        const rejected = run(value, args);
        expect(rejected.exitCode).toBe(1);
        expect(rejected.stderr.toString()).toContain("must not contain NUL");
        expect(metricCount(value)).toBe(1);
    });

    test("records the plan skill with valid metrics input larger than 64 KiB", () => {
        const value = fixture();
        const path = input(value);
        writeFileSync(path, " ".repeat(64 * 1024) + readFileSync(path, "utf8"));
        const result = run(value, ["bun", CLI, "write", "plan", value.plan, path]);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const output = JSON.parse(result.stdout.toString()) as {record: Record<string, unknown>};
        expect(output.record).toEqual({
            ts: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
            skill: "plan",
            plan: parsePlanRef(value.plan).planKey,
            iterations: 2, issues_found: 4, issues_fixed: 3, remaining: 1, quality_score: 8,
        });
    });

    test("rejects an unknown skill before creating analytics", () => {
        const value = fixture();
        const result = run(value, ["bun", CLI, "write", "plan-eng-review", value.plan, input(value)]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("Usage: parax-spec-review.ts write <plan|plan-review>");
        expect(metricCount(value)).toBe(0);
    });

    test("accepts unordered fields and rejects a relative state root", () => {
        const value = fixture();
        const path = input(value);
        writeFileSync(path, JSON.stringify({remaining: 1, quality_score: 8, iterations: 2, issues_fixed: 3, issues_found: 4}));
        const args = ["bun", CLI, "write", "plan", value.plan, path];
        const relative = run({...value, state: "relative"}, args);
        expect(relative.exitCode).toBe(1);
        expect(relative.stderr.toString()).toContain("ParaX state root must be absolute");
        const valid = run(value, args);
        expect(valid.exitCode, valid.stderr.toString()).toBe(0);
        expect(JSON.parse(valid.stdout.toString()).record).toMatchObject({iterations: 2, issues_found: 4});
    });

    test("rejects invalid caller fields before creating analytics", () => {
        const value = fixture();
        const fields = "Spec Review input fields must be exactly: iterations, issues_found, issues_fixed, remaining, quality_score";
        const invalid = [
            [{iterations: 0}, "iterations must be an integer from 1 to 3"],
            [{iterations: 4}, "iterations must be an integer from 1 to 3"],
            [{issues_found: -1}, `issues_found must be an integer from 0 to ${Number.MAX_SAFE_INTEGER}`],
            [{issues_fixed: -1}, `issues_fixed must be an integer from 0 to ${Number.MAX_SAFE_INTEGER}`],
            [{remaining: -1}, `remaining must be an integer from 0 to ${Number.MAX_SAFE_INTEGER}`],
            [{quality_score: 0}, "quality_score must be an integer from 1 to 10"],
            [{quality_score: 11}, "quality_score must be an integer from 1 to 10"],
            [{via: "autoplan"}, fields],
            [{skill: "plan-review"}, fields],
            [{remaining: undefined}, fields],
        ] as const;
        for (const [overrides, message] of invalid) {
            const result = run(value, ["bun", CLI, "write", "plan-review", value.plan, input(value, overrides)]);
            expect(result.exitCode, JSON.stringify(overrides)).toBe(1);
            expect(result.stderr.toString().trim()).toBe(`spec-review: ${message}`);
        }
        expect(metricCount(value)).toBe(0);
    });

    test("writes to the database and rejects a file path in place of a formal Plan reference", () => {
        const value = fixture();
        const saved = run(value, ["bun", CLI, "write", "plan-review", value.plan, input(value)]);
        expect(saved.exitCode, saved.stderr.toString()).toBe(0);
        const outside = join(value.tmp, basename(value.plan));
        writeFileSync(outside, planBody(planProject({PARAX_STATE_ROOT: value.state}, value.plan), value.plan));
        const rejected = run(value, ["bun", CLI, "write", "plan-review", outside, input(value)]);
        expect(rejected.exitCode).toBe(1);
        expect(rejected.stderr.toString()).toContain("PLAN: INVALID_PLAN_PATH");
        expect(metricCount(value)).toBe(1);
    });
});
