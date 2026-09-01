/**
 * @fileoverview 验证 Implement 通过严格计划快照消费内嵌 CASE
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SKILL = join(ROOT, "skills", "implement", "SKILL.md");
const PLAN_CLI = join(ROOT, "bin", "parax-plan.ts");
const SLUG_CLI = join(ROOT, "bin", "parax-slug.ts");
const dirs: string[] = [];
const CASE = [
    "### S1: Returns the saved value",
    "Given a saved value exists",
    "When the value is requested",
    "Then the saved value is returned",
    "",
].join("\n");

/**
 * 严格计划读取夹具
 */
interface PlanFixture {
    path: string;
    repo: string;
    env: Record<string, string>;
}

/**
 * 创建带可选 CASE 的规范计划文件
 * @param caseBody CASE 正文
 * @returns 计划读取夹具
 */
function plan(caseBody: string | null): PlanFixture {
    const root = mkdtempSync(join(tmpdir(), "parax-implement-embedded-case-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const env = {
        ...process.env,
        HOME: home,
        PARAX_STATE_ROOT: join(home, ".parax"),
    } as Record<string, string>;
    mkdirSync(repo);
    mkdirSync(home);
    for (const args of [
        ["init", "-q", "-b", "main"],
        ["config", "user.name", "case fixture"],
        ["config", "user.email", "case@fixture.test"],
    ]) {
        const result = Bun.spawnSync(["git", ...args], {
            cwd: repo,
            env,
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    expect(Bun.spawnSync(["git", "add", "README.md"], {cwd: repo, env}).exitCode).toBe(0);
    expect(Bun.spawnSync(["git", "commit", "-qm", "fixture"], {cwd: repo, env}).exitCode).toBe(0);
    const slug = Bun.spawnSync([process.execPath, SLUG_CLI], {
        cwd: repo,
        env,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(slug.exitCode, slug.stderr.toString()).toBe(0);
    const directory = join(env.PARAX_STATE_ROOT, "projects", slug.stdout.toString().trim());
    mkdirSync(directory, {recursive: true});
    const path = join(directory, "tester-main-plan-20260830-000000.md");
    writeFileSync(path, [
        "# Plan",
        "",
        "## Problem Statement",
        "Build it.",
        ...(caseBody === null ? [] : ["", "## PARAX CASE REPORT", "", caseBody.trimEnd()]),
        "",
    ].join("\n"));
    return {path, repo, env};
}

/**
 * 执行严格计划读取
 * @param fixture 计划读取夹具
 * @returns 子进程结果
 */
function run(fixture: PlanFixture) {
    return Bun.spawnSync([process.execPath, PLAN_CLI, "read-published", fixture.path], {
        cwd: fixture.repo,
        env: fixture.env,
        stdout: "pipe",
        stderr: "pipe",
    });
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("implement embedded CASE consumer", () => {
    test("returns validated CASE from the selected plan snapshot", () => {
        const result = run(plan(CASE));
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(JSON.parse(result.stdout.toString()).caseReport).toBe(CASE);
    });

    test("returns a null CASE without blocking the primary plan", () => {
        const result = run(plan(null));
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(JSON.parse(result.stdout.toString()).caseReport).toBeNull();
    });

    test("rejects a damaged embedded CASE", () => {
        const result = run(plan("### S1: Partial\nGiven input\nWhen it runs\n"));
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr.toString()).toContain("INVALID_CASE");
    });

    test("contains no independent CASE path or mtime freshness logic", () => {
        const text = readFileSync(SKILL, "utf8");
        expect(text).not.toContain("plan-case.md");
        expect(text).not.toContain("case older than");
        expect(text).not.toContain("CASE_MTIME");
        expect(text).toContain("PLAN_SNAPSHOT.caseReport");
        expect(text).toMatch(/plan[\s\S]{0,80}primary requirement/i);
    });
});
