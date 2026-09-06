/**
 * @fileoverview 验证规划评审台账在写入中断后的恢复能力
 */
import {afterEach, describe, expect, test} from "bun:test";
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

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
    const slug = run(bare, ["bun", join(ROOT, "bin", "parax-slug.ts")]).stdout.trim();
    const project = join(home, ".parax", "projects", slug);
    mkdirSync(project, {recursive: true});
    const plan = join(project, "tester-main-plan-20260818-000000.md");
    writeFileSync(plan, "# Plan\n\n## Problem Statement\nKeep evidence tied to this requirement.\n");
    return {...bare, plan, project};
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
        ts: "2026-08-20T10:00:00Z",
        status: "clean",
        issues_found: 0,
        unresolved: 0,
        critical_gaps: 0,
        design_review_run_id: "none",
        approved_mockup_run_ids: [],
        commit: run(fx, ["git", "rev-parse", "--short", "HEAD"]).stdout.trim(),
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

describe("planning-review interruption recovery without fingerprints", () => {
    test("a partial trailing JSONL write preserves the completed row but blocks strict reads", () => {
        const fx = fixture();
        const written = writeReview(fx);
        expect(written.status, written.stderr).toBe(0);
        const ledger = join(fx.project, "main-reviews.jsonl");
        appendFileSync(ledger, '{"type":"plan-review","status":"clean"');

        const read = run(fx, ["bun", join(ROOT, "bin", "parax-review-log.ts"), "read"]);
        expect(read.status).not.toBe(0);
        expect(read.stderr).toContain("review ledger must use LF and exactly one final newline");

        const completed = JSON.parse(readFileSync(ledger, "utf8").split("\n")[0]!) as Record<string, unknown>;
        expect(completed.plan).toBe(basename(fx.plan));
        expect(completed).not.toHaveProperty("plan_body_sha256");
    });

    test("a plan-bound review follows the plan after a branch switch", () => {
        const fx = fixture();
        expect(writeReview(fx, "plan-eng-review").status).toBe(0);
        expect(run(fx, ["git", "checkout", "-qb", "feature-auth"]).status).toBe(0);
        expect(records(fx).some((record) =>
            record.type === "plan-eng-review" && record.plan === basename(fx.plan)
        )).toBe(true);
    });

    test("planning products retire fingerprint production and consumption", () => {
        expect(existsSync(join(ROOT, "bin", "parax-plan-fingerprint.ts"))).toBe(false);
    });

    test("Claude templates require corrective review reruns without hashes", () => {
        const files = [
            "skills/plan/SKILL.md.tmpl",
            "skills/plan-eng-review/SKILL.md.tmpl",
            "skills/plan-case/SKILL.md.tmpl",
            "skills/implement/SKILL.md.tmpl",
        ];
        const text = files.map((file) => readFileSync(join(ROOT, file), "utf8")).join("\n");
        expect(text).not.toContain("plan_body_sha256");
        expect(text).not.toContain("parax-plan-fingerprint.ts");
        expect(text).toMatch(/rerun every affected[\s\S]*planning review[\s\S]*`\/plan-case`/i);
        expect(text).toMatch(/No qualifying `plan-eng-review` record[\s\S]*Continue for this run[\s\S]*do not fabricate or append/i);
    });

    test("Codex products retain the same no-fingerprint plan gate", () => {
        for (const skill of ["plan-eng-review", "plan-case", "implement"]) {
            const generated = buildExternalSkill(
                getHostConfig("codex"),
                skill,
                join(ROOT, "skills", skill, "SKILL.md.tmpl"),
                ROOT,
            ).files.find((file) => file.rel.endsWith("/SKILL.md"));
            expect(generated, `${skill} Codex product is missing`).toBeDefined();
            expect(generated!.content).not.toContain("plan_body_sha256");
            expect(generated!.content).not.toContain("parax-plan-fingerprint.ts");
            expect(generated!.content).toContain("plan-bound");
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
        expect(result.stderr).toContain("invalid Plan path");
    });
});
