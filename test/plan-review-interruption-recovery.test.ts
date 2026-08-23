/**
 * @fileoverview 规划评审证据在写入中断后仍可恢复，且不依赖计划正文指纹。
 *
 * 层级：gate · 成本：免费 · 方法：执行生产台账 CLI，并检查所有宿主产物。
 */
import {afterEach, describe, expect, test} from "bun:test";
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {getHostConfig} from "../hosts/index.ts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

interface Fixture {
    home: string;
    repo: string;
    plan: string;
    project: string;
    env: Record<string, string | undefined>;
}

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

function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-plan-review-interruption-"));
    roots.push(root);
    const home = join(root, "home");
    const repo = join(root, "repo");
    mkdirSync(home);
    mkdirSync(repo);
    const bare: Fixture = {home, repo, plan: "", project: "", env: {...process.env, HOME: home, PARAX_ROOT: ROOT}};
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
    writeFileSync(plan, "## Problem Statement\nKeep evidence tied to this requirement.\n");
    return {...bare, plan, project};
}

function writeReview(fx: Fixture, type = "plan-review") {
    const record = {
        type,
        plan: basename(fx.plan),
        ts: "2026-08-20T10:00:00Z",
        status: "clean",
        issues_found: 0,
        unresolved: 0,
        ...(type === "plan-eng-review" ? {critical_gaps: 0} : {}),
        commit: run(fx, ["git", "rev-parse", "--short", "HEAD"]).stdout.trim(),
    };
    return run(fx, ["bun", join(ROOT, "bin", "parax-review-log.ts"), "write"], JSON.stringify(record));
}

function records(fx: Fixture): Array<Record<string, unknown>> {
    const result = run(fx, ["bun", join(ROOT, "bin", "parax-review-log.ts"), "read"]);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
}

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, {recursive: true, force: true});
});

describe("planning-review interruption recovery without fingerprints", () => {
    test("a partial trailing JSONL write cannot erase the completed review row", () => {
        const fx = fixture();
        expect(writeReview(fx).status).toBe(0);
        appendFileSync(join(fx.project, "main-reviews.jsonl"), '{"type":"plan-review","status":"clean"');
        const found = records(fx);
        expect(found).toHaveLength(1);
        expect(found[0]?.plan).toBe(basename(fx.plan));
        expect(found[0]).not.toHaveProperty("plan_body_sha256");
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
            "skills/plan/sections/plan-writing.md.tmpl",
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

    test("planning review records still require a valid plan basename", () => {
        const fx = fixture();
        const result = run(
            fx,
            ["bun", join(ROOT, "bin", "parax-review-log.ts"), "write"],
            JSON.stringify({type: "plan-review", plan: "../plan.md", status: "clean"}),
        );
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("valid plan basename");
    });
});
