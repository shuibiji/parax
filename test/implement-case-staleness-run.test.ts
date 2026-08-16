/**
 * @fileoverview implement 的 case 新鲜度判断从生成技能抽出真实 bash，在隔离仓库里执行。
 *
 * Tier: gate · Cost: free · Method: execute generated prose bash with synthetic ledger records.
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const SKILL = join(ROOT, "skills", "implement", "SKILL.md");
const PLAN = "tester-feature-plan-20260817-000000.md";
const CASE = `### S1 returns the saved value
Given a saved value exists
When the value is requested
Then the saved value is returned
`;

type Result = {status: number; stdout: string; stderr: string};

let sandbox = "";
let home = UNINITIALIZED_DIR;
let repo = UNINITIALIZED_DIR;
let projectDir = UNINITIALIZED_DIR;
let casePath = UNINITIALIZED_DIR;

function extractFreshnessBash(): string {
    const body = readFileSync(SKILL, "utf8");
    const anchor = "branch_safe=$(bun ${PARAX_ROOT}/bin/parax-slug.ts branch";
    const matches = body.split(anchor).length - 1;
    if (matches !== 1) {
        throw new Error(`implement/SKILL.md freshness block anchor count: ${matches}`);
    }
    const start = body.indexOf(anchor);
    const end = body.indexOf("\n```", start);
    if (end < 0) {
        throw new Error("implement/SKILL.md freshness block has no closing fence");
    }
    return body.slice(start, end);
}

function command(argv: string[], cwd = repo): Result {
    const child = Bun.spawnSync(argv, {
        cwd,
        env: {
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"),
            FORCE_COLOR: "3",
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

function git(...args: string[]): void {
    const result = command(["git", ...args]);
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
}

function runFreshnessCheck(): Result {
    return command(["bash", "-c", extractFreshnessBash()]);
}

function writeReviews(records: Array<Record<string, unknown>>): void {
    writeFileSync(
        join(projectDir, "feature-reviews.jsonl"),
        `${records.map((record) => JSON.stringify(record)).join("\n")}\n`,
    );
}

function iso(epochSeconds: number): string {
    return new Date(epochSeconds * 1000).toISOString();
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-implement-case-stale-"));
    home = join(sandbox, "home");
    repo = join(sandbox, "repo");
    mkdirSync(home, {recursive: true});
    mkdirSync(repo, {recursive: true});

    git("init", "-q", "-b", "feature");
    git("config", "user.name", "parax test");
    git("config", "user.email", "test@parax.invalid");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git("add", "README.md");
    git("commit", "-q", "-m", "fixture");

    const slug = command([process.execPath, join(ROOT, "bin", "parax-slug.ts")]).stdout.trim();
    if (!slug) {
        throw new Error("parax-slug.ts returned an empty slug");
    }
    projectDir = join(home, ".parax", "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    writeFileSync(join(projectDir, PLAN), "# Fixture plan\n");
    casePath = join(projectDir, "feature-plan-case.md");
    writeFileSync(casePath, CASE);
});

afterEach(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("implement case freshness bash", () => {
    test("a case at or after the relevant review stays fresh", () => {
        const reviewTime = 2_000_000_000;
        writeReviews([
            {type: "plan-eng-review", plan: PLAN, ts: iso(reviewTime)},
            {type: "plan-eng-review", plan: "another-plan.md", ts: iso(reviewTime + 10_000)},
        ]);

        for (const caseTime of [reviewTime, reviewTime + 1]) {
            utimesSync(casePath, caseTime, caseTime);
            const result = runFreshnessCheck();
            expect(result.status, result.stderr).toBe(0);
            expect(result.stderr).toBe("");
            expect(result.stdout).toContain("VALID_CASE");
            expect(result.stdout).not.toContain("STALE:");
        }
    });

    test("the newest relevant review after the case reports STALE", () => {
        const caseTime = 2_000_000_000;
        utimesSync(casePath, caseTime, caseTime);
        writeReviews([
            {type: "plan-eng-review", plan: PLAN, ts: iso(caseTime + 100)},
            {type: "plan-eng-review", plan: PLAN, ts: iso(caseTime - 100)},
        ]);

        const result = runFreshnessCheck();
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).toBe("");
        expect(result.stdout).toContain("VALID_CASE");
        expect(result.stdout).toContain("STALE: case older than the latest plan-eng-review");
    });

    test("unparseable relevant timestamps skip the warning", () => {
        utimesSync(casePath, 2_000_000_000, 2_000_000_000);
        writeReviews([
            {type: "plan-eng-review", plan: PLAN, ts: "not-a-time"},
            {type: "plan-eng-review", plan: PLAN, ts: "2026-99-99 99:99:99"},
        ]);

        const result = runFreshnessCheck();
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).toBe("");
        expect(result.stdout).toContain("VALID_CASE");
        expect(result.stdout).not.toContain("STALE:");
    });

    test("a legacy review applies only when the branch has one plan", () => {
        const caseTime = 2_000_000_000;
        utimesSync(casePath, caseTime, caseTime);
        writeReviews([{type: "plan-eng-review", ts: iso(caseTime + 100)}]);

        expect(runFreshnessCheck().stdout)
            .toContain("STALE: case older than the latest plan-eng-review");

        writeFileSync(
            join(projectDir, "tester-feature-plan-20260817-000001.md"),
            "# Second fixture plan\n",
        );
        const ambiguous = runFreshnessCheck();
        expect(ambiguous.status, ambiguous.stderr).toBe(0);
        expect(ambiguous.stdout).not.toContain("STALE:");
    });
});
