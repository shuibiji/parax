import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const REVIEW_LOG = join(ROOT, "bin", "parax-review-log.ts");
const SLUG = join(ROOT, "bin", "parax-slug.ts");
const dirs: string[] = [];

function run(cwd: string, home: string, args: string[], input = "") {
    return spawnSync(args[0]!, args.slice(1), {
        cwd,
        encoding: "utf8",
        input,
        env: {...process.env, HOME: home},
    });
}

function git(cwd: string, home: string, ...args: string[]): void {
    const result = run(cwd, home, ["git", ...args]);
    expect(result.status, result.stderr).toBe(0);
}

function writeReview(cwd: string, home: string, record: Record<string, unknown>): void {
    const result = run(cwd, home, ["bun", REVIEW_LOG, "write"], JSON.stringify(record));
    expect(result.status, result.stderr).toBe(0);
}

afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, {recursive: true, force: true});
});

describe("project-plan review evidence", () => {
    test("follows a selected plan across a branch switch without importing branch-only rows", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-project-review-"));
        dirs.push(root);
        const repo = join(root, "repo");
        const home = join(root, "home");
        mkdirSync(repo);
        mkdirSync(home);
        git(repo, home, "init", "-q", "-b", "main");
        git(repo, home, "config", "user.name", "review fixture");
        git(repo, home, "config", "user.email", "review@fixture.test");
        writeFileSync(join(repo, "README.md"), "fixture\n");
        git(repo, home, "add", "README.md");
        git(repo, home, "commit", "-qm", "seed");

        const slugResult = run(repo, home, ["bun", SLUG]);
        expect(slugResult.status, slugResult.stderr).toBe(0);
        const project = join(home, ".parax", "projects", slugResult.stdout.trim());
        mkdirSync(project, {recursive: true});
        const plan = "review-fixture-main-plan-20260820-100000.md";
        writeFileSync(join(project, plan), "# Plan\n\n## Problem Statement\nBuild it.\n");

        writeReview(repo, home, {
            type: "plan-eng-review",
            plan,
            ts: "2026-08-20T10:00:00Z",
            status: "clean",
            unresolved: 0,
            critical_gaps: 0,
            issues_found: 0,
            commit: "seed",
        });
        writeReview(repo, home, {
            type: "outside-voice",
            ts: "2026-08-20T10:01:00Z",
            status: "clean",
            phase: "plan-eng-review",
        });

        git(repo, home, "checkout", "-qb", "feature-auth");
        const read = run(repo, home, ["bun", REVIEW_LOG, "read"]);
        expect(read.status, read.stderr).toBe(0);
        const records = JSON.parse(read.stdout.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
        expect(records.some((record) => record.type === "plan-eng-review" && record.plan === plan)).toBe(true);
        expect(records.some((record) => record.type === "outside-voice")).toBe(false);
    });
});
