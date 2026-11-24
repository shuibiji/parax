/**
 * @fileoverview 验证 Plan 和 Plan Review 的 Spec Review 统计合同
 */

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

import {PLAN_BASE_SECTION_FIELDS} from "../lib/plan-artifact.ts";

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
    analytics: string;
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
        analytics: join(state, "analytics", "spec-review.jsonl"),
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

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Spec Review analytics", () => {
    test("generates identity fields and appends canonical private JSONL", () => {
        const value = fixture();
        const first = run(value, ["bun", CLI, "write", "plan-review", value.plan, input(value)]);
        expect(first.exitCode, first.stderr.toString()).toBe(0);
        const output = JSON.parse(first.stdout.toString()) as {
            analyticsPath: string;
            record: Record<string, unknown>;
        };
        expect(output.analyticsPath).toBe(value.analytics);
        expect(output.record).toMatchObject({
            skill: "plan-review",
            plan: basename(value.plan),
            iterations: 2,
            issues_found: 4,
            issues_fixed: 3,
            remaining: 1,
            quality_score: 8,
        });
        expect(output.record["ts"]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        expect(Object.hasOwn(output.record, "via")).toBe(false);
        expect(statSync(value.analytics).mode & 0o777).toBe(0o600);

        const second = run(value, ["bun", CLI, "write", "plan-review", value.plan, input(value, {
            iterations: 1,
            issues_found: 0,
            issues_fixed: 0,
            remaining: 0,
            quality_score: 10,
        })]);
        expect(second.exitCode, second.stderr.toString()).toBe(0);
        const lines = readFileSync(value.analytics, "utf8").trimEnd().split("\n");
        expect(lines).toHaveLength(2);
        const records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
        expect(Object.keys(records[0]!)).toEqual([
            "skill",
            "ts",
            "plan",
            "iterations",
            "issues_found",
            "issues_fixed",
            "remaining",
            "quality_score",
        ]);
        expect(records[1]).toMatchObject({iterations: 1, quality_score: 10});
    });

    test("records the plan skill when /plan writes the statistic", () => {
        const value = fixture();
        const result = run(value, ["bun", CLI, "write", "plan", value.plan, input(value)]);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const output = JSON.parse(result.stdout.toString()) as {record: Record<string, unknown>};
        expect(output.record).toMatchObject({
            skill: "plan",
            plan: basename(value.plan),
        });
    });

    test("rejects an unknown skill before creating analytics", () => {
        const value = fixture();
        const result = run(value, ["bun", CLI, "write", "plan-eng-review", value.plan, input(value)]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("Usage: parax-spec-review.ts write <plan|plan-review>");
        expect(existsSync(value.analytics)).toBe(false);
    });

    test("preserves analytics when the next record exceeds the size limit", () => {
        const value = fixture();
        mkdirSync(join(value.state, "analytics"), {recursive: true});
        const row = `${JSON.stringify({
            skill: "plan-review",
            ts: "2026-09-05T10:00:00.000Z",
            plan: basename(value.plan),
            iterations: 2,
            issues_found: 4,
            issues_fixed: 3,
            remaining: 1,
            quality_score: 8,
        })}\n`;
        const maxBytes = 16 * 1024 * 1024;
        const before = row.repeat(Math.floor(maxBytes / Buffer.byteLength(row, "utf8")));
        writeFileSync(value.analytics, before);

        const result = run(value, ["bun", CLI, "write", "plan-review", value.plan, input(value)]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("Spec Review analytics exceeds");
        expect(readFileSync(value.analytics, "utf8")).toBe(before);
    });

    test("rejects invalid caller fields before creating analytics", () => {
        const value = fixture();
        const invalid = [
            {iterations: 0},
            {iterations: 4},
            {issues_found: -1},
            {issues_fixed: -1},
            {remaining: -1},
            {quality_score: 0},
            {quality_score: 11},
            {via: "autoplan"},
            {skill: "plan-review"},
        ];
        for (const overrides of invalid) {
            const result = run(value, ["bun", CLI, "write", "plan-review", value.plan, input(value, overrides)]);
            expect(result.exitCode, JSON.stringify(overrides)).toBe(1);
        }
        expect(existsSync(value.analytics)).toBe(false);
    });

    test("preserves malformed analytics and rejects plans outside the project state directory", () => {
        const value = fixture();
        mkdirSync(join(value.state, "analytics"), {recursive: true});
        writeFileSync(value.analytics, "not-json\n");
        const before = readFileSync(value.analytics, "utf8");
        const malformed = run(value, ["bun", CLI, "write", "plan-review", value.plan, input(value)]);
        expect(malformed.exitCode).toBe(1);
        expect(readFileSync(value.analytics, "utf8")).toBe(before);

        rmSync(value.analytics);
        const outside = join(value.tmp, basename(value.plan));
        writeFileSync(outside, readFileSync(value.plan));
        const rejected = run(value, ["bun", CLI, "write", "plan-review", outside, input(value)]);
        expect(rejected.exitCode).toBe(1);
        expect(existsSync(value.analytics)).toBe(false);
    });
});
