/**
 * @fileoverview 验证规划评审台账在写入中断后的恢复能力
 */
import {planProject, planBody, reviewDetails} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

/**
 * 规划评审恢复测试夹具
 */
interface Fixture {
    home: string;
    repo: string;
    plan: string;
    project: string;
    env: Record<string, string | undefined>;
}

/**
 * 在夹具仓库中执行命令
 * @param fx 测试夹具
 * @param argv 命令及参数
 * @param stdin 可选标准输入
 * @returns 命令退出码和输出
 */
function run(fx: Fixture, argv: string[], stdin?: string) {
    const result = Bun.spawnSync(argv, {
        cwd: fx.repo,
        env: fx.env,
        stdin: stdin === undefined ? undefined : new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 创建隔离的评审恢复仓库
 * @returns 完整测试夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-plan-review-interruption-"));
    roots.push(root);
    const home = join(root, "home");
    const repo = join(root, "repo");
    const tmp = join(root, "tmp");
    mkdirSync(tmp);
    mkdirSync(home);
    mkdirSync(repo);
    const bare: Fixture = {
        home,
        repo,
        plan: "",
        project: "",
        env: {
            ...process.env,
            HOME: home,
            TMPDIR: tmp,
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"),
        },
    };
    for (const args of [
        ["init", "-q", "-b", "main"],
        ["config", "user.name", "parax test"],
        ["config", "user.email", "test@parax.invalid"],
    ]) {
        const result = run(bare, ["git", ...args]);
        expect(result.status, result.stderr).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    expect(run(bare, ["git", "add", "README.md"]).status).toBe(0);
    expect(run(bare, ["git", "commit", "-qm", "fixture"]).status).toBe(0);
    const plan = publishCasePlan(ROOT, repo, bare.env, "Keep evidence tied to this requirement.", "A branch switch retains the selected Plan's review.");
    return {...bare, plan, project: planProject(bare.env, plan)};
}

/**
 * 写入一条规划评审记录
 * @param fx 测试夹具
 * @param type 评审类型
 * @returns 台账命令结果
 */
function writeReview(fx: Fixture, type = "plan-review") {
    if (type === "plan-review") {
        return run(
            fx,
            ["bun", join(ROOT, "bin", "parax-review-log.ts"), "write-plan-review", fx.plan],
            JSON.stringify({
                planReview: {
                    unresolved: 0,
                    critical_gaps: 0,
                    issues_found: 0,
                    mode: "HOLD_SCOPE",
                    scope_proposed: 0,
                    scope_accepted: 0,
                    scope_deferred: 0,
                },
                outsideVoice: null,
            }),
        );
    }
    const record = {
        type,
        plan: basename(fx.plan),
        mode: "FULL_REVIEW",
        status: "clean",
        issues_found: 0,
        unresolved: 0,
        critical_gaps: 0,
    };
    return run(fx, ["bun", join(ROOT, "bin", "parax-review-log.ts"), "write"], JSON.stringify(record));
}

/**
 * 读取评审台账中的记录
 * @param fx 测试夹具
 * @returns 解析后的评审记录
 */
function records(fx: Fixture): Array<Record<string, unknown>> {
    const result = run(fx, ["bun", join(ROOT, "bin", "parax-review-log.ts"), "read"]);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("planning-review interruption recovery", () => {
    test("a stale disk ledger leaves the committed review intact", () => {
        const fx = fixture();
        const written = writeReview(fx);
        expect(written.status, written.stderr).toBe(0);
        mkdirSync(fx.project, {recursive: true});
        const ledger = join(fx.project, "main-reviews.jsonl");
        appendFileSync(ledger, '{"type":"plan-review","status":"clean"');

        const read = run(fx, ["bun", join(ROOT, "bin", "parax-review-log.ts"), "read"]);
        expect(read.status).toBe(0);
        expect(records(fx)).toHaveLength(1);

        const completed = JSON.parse(reviewDetails(fx.project).split("\n")[0]!) as Record<string, unknown>;
        expect(completed.plan).toBe(basename(fx.plan));
    });

    test("a plan-bound review follows the plan after a branch switch", () => {
        const fx = fixture();
        expect(writeReview(fx, "plan-eng-review").status).toBe(0);
        expect(run(fx, ["git", "checkout", "-qb", "feature-auth"]).status).toBe(0);
        expect(records(fx).some((record) =>
            record.type === "plan-eng-review" && record.plan === basename(fx.plan)
        )).toBe(true);
    });

    test("retains the revision on a rejected clarification and resumes after publication by reading the same Plan", () => {
        const fx = fixture();
        const cli = ["bun", join(ROOT, "bin", "parax-plan.ts")];
        const original = planBody(planProject(fx.env, fx.plan), fx.plan);
        const prepared = run(fx, [...cli, "prepare-revision", fx.plan]);
        expect(prepared.status, prepared.stderr).toBe(0);
        const revision = /^PLAN_TEMP=(.+)$/m.exec(prepared.stdout)![1]!;
        const rejected = run(fx, [...cli, "update-base", revision], JSON.stringify({problemStatement: ""}));
        expect(rejected.status).toBe(2);
        expect(rejected.stderr).toContain("INVALID_PLAN_BASE_UPDATE: problemStatement must be a non-empty string");
        expect(readFileSync(revision, "utf8")).toBe(original);
        const accepted = "Show the validation error at the cache entry point.";
        expect(run(fx, [...cli, "update-base", revision], JSON.stringify({problemStatement: accepted})).status).toBe(0);
        const snapshot = run(fx, [...cli, "read-revision", revision]);
        expect(snapshot.status, snapshot.stderr).toBe(0);
        expect(JSON.parse(snapshot.stdout).planBase.sections.problemStatement).toBe(accepted);
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(original);
        expect(run(fx, [...cli, "publish-revision", fx.plan, revision]).status).toBe(0);
        const resumed = run(fx, [...cli, "read-published", fx.plan]);
        expect(resumed.status, resumed.stderr).toBe(0);
        expect(JSON.parse(resumed.stdout)).toMatchObject({planPath: fx.plan, body: JSON.parse(snapshot.stdout).body});
        expect(records(fx)).toEqual([]);
        const section = readFileSync(join(ROOT, "skills/plan-review/sections/review-sections.md.tmpl"), "utf8");
        expect(section).toContain("retry only `read-published` on that same `PLAN_FILE`");
    });

    test("Implement requires corrective reviews for the selected Plan", () => {
        const text = readFileSync(join(ROOT, "skills/implement/SKILL.md.tmpl"), "utf8");
        expect(text).toContain("for incorrect CASE, `/parax-plan-case-review`");
        expect(text).toContain("Recheck the requirements and affected engineering, CASE, design, phase evidence and progress for that exact identity");
        expect(text).toMatch(/No applicable record[\s\S]*explicitly continue for this run[\s\S]*without writing a false pass/);
    });

    test("Codex products require reviews for the same Plan", () => {
        for (const skill of ["plan-eng-review", "plan-case-review", "implement"]) {
            const generated = buildExternalSkill(
                getHostConfig("codex"),
                skill,
                join(ROOT, "skills", skill, "SKILL.md.tmpl"),
                ROOT,
            ).files.find((file) => file.rel.endsWith("/SKILL.md"));
            expect(generated, `${skill} Codex product is missing`).toBeDefined();
            expect(generated!.content).toContain(skill === "implement" ? "equal to the exact Plan basename" : 'prepare-revision "$PLAN_FILE"');
        }
    });

    test("standalone Plan Review rejects an invalid Plan path", () => {
        const fx = fixture();
        const result = run(
            fx,
            ["bun", join(ROOT, "bin", "parax-review-log.ts"), "write-plan-review", "../plan.md"],
            JSON.stringify({
                planReview: {
                    unresolved: 0,
                    critical_gaps: 0,
                    issues_found: 0,
                    mode: "HOLD_SCOPE",
                    scope_proposed: 0,
                    scope_accepted: 0,
                    scope_deferred: 0,
                },
                outsideVoice: null,
            }),
        );
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("INVALID_PLAN_PATH");
    });
});
