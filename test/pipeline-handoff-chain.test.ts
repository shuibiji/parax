/**
 * @fileoverview 验证完整项目计划工作流中的产物接力
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const LOCATE = join(ROOT, "bin", "parax-plan-locate.ts");
const SLUG = join(ROOT, "bin", "parax-slug.ts");
const ARTIFACT = join(ROOT, "bin", "parax-plan-artifact.ts");
const VALIDATE = join(ROOT, "bin", "parax-case-validate.ts");
const LEDGER = join(ROOT, "bin", "parax-review-log.ts");
const CASE_BODY = [
    "### S1: Returns the saved value",
    "Given a saved value exists",
    "When the value is requested",
    "Then the saved value is returned",
    "",
].join("\n");

let home = "";
let repo = UNINITIALIZED_DIR;
let projectDir = "";

/**
 * 在隔离仓库中执行命令
 * @param argv 命令及参数
 * @param stdin 标准输入
 * @returns 命令结果
 */
function run(argv: string[], stdin?: string) {
    const result = Bun.spawnSync(argv, {
        cwd: repo,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: join(home, ".parax"),
        },
        stdin: stdin === undefined ? undefined : new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode ?? -1,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 执行成功的 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const result = run(["git", ...args]);
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 写入最小有效项目计划
 * @param name 计划文件名
 * @returns 计划路径
 */
function createPlan(name = "wujq-main-plan-20260820-100000.md"): string {
    const plan = join(projectDir, name);
    writeFileSync(plan, [
        "# Plan",
        "",
        "## Problem Statement",
        "Return the saved value.",
        "",
        "## Implementation Tasks",
        "_No implementation tasks recorded._",
        "",
    ].join("\n"));
    return plan;
}

/**
 * 写入评审台账记录
 * @param record 台账记录
 */
function writeLedger(record: Record<string, unknown>): void {
    const result = run(["bun", LEDGER, "write"], JSON.stringify(record));
    expect(result.status, result.stderr).toBe(0);
}

/**
 * 读取当前分支对应的评审台账
 * @returns 台账记录和 HEAD
 */
function readLedger(): {records: Array<Record<string, unknown>>; head: string} {
    const result = run(["bun", LEDGER, "read"]);
    expect(result.status, result.stderr).toBe(0);
    const [body, head = ""] = result.stdout.split("\n---HEAD---\n");
    return {records: JSON.parse(body!) as Array<Record<string, unknown>>, head: head.trim()};
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-handoff-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-handoff-repo-"));
    git("init", "-q", "-b", "main");
    git("config", "user.name", "parax test");
    git("config", "user.email", "test@parax.invalid");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git("add", "README.md");
    git("commit", "-qm", "fixture");
    const slugResult = run(["bun", SLUG, repo]);
    expect(slugResult.status, slugResult.stderr).toBe(0);
    projectDir = join(home, ".parax", "projects", slugResult.stdout.trim());
    mkdirSync(projectDir, {recursive: true});
});

afterEach(() => {
    for (const directory of [home, repo]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("project-plan pipeline handoffs", () => {
    test("one plan carries reviews and embedded CASE across a branch switch", () => {
        const plan = createPlan();
        const planName = basename(plan);
        writeLedger({
            type: "plan-review", plan: planName, status: "clean", unresolved: 0,
            issues_found: 0,
        });
        writeLedger({
            type: "plan-eng-review", plan: planName, status: "clean", unresolved: 0,
            critical_gaps: 0, issues_found: 0, design_review_run_id: "none",
            approved_mockup_run_ids: [],
        });
        writeLedger({
            type: "outside-voice", phase: "plan-eng-review", status: "clean",
            source: "unavailable", consensus_confirmed: 0, consensus_disagree: 0,
        });

        const body = join(home, "case-body.md");
        writeFileSync(body, CASE_BODY);
        const publication = run(["bun", ARTIFACT, "case-replace", plan, body]);
        expect(publication.status, publication.stderr).toBe(0);

        git("checkout", "-qb", "feature-auth");
        const located = run(["bun", LOCATE]);
        expect(located.status, located.stderr).toBe(0);
        expect(located.stdout.trim()).toBe(`PLAN: ${plan}`);

        const afterSwitch = readLedger();
        expect(afterSwitch.records.map((record) => record.type))
            .toEqual(["plan-review", "plan-eng-review"]);
        expect(afterSwitch.records.every((record) => record.plan === planName)).toBe(true);
        expect(afterSwitch.records.some((record) => record.type === "outside-voice")).toBe(false);

        const caseRead = run(["bun", ARTIFACT, "case-read", plan]);
        expect(caseRead.status, caseRead.stderr).toBe(0);
        expect(caseRead.stdout).toBe(CASE_BODY);
        const validation = run(["bun", VALIDATE, plan]);
        expect(validation.status, validation.stderr).toBe(0);
        expect(validation.stdout.trim()).toBe("VALID_CASE");

        writeFileSync(join(repo, "implementation.ts"), "export const implemented = true;\n");
        git("add", "implementation.ts");
        git("commit", "-qm", "implement plan");
        const implementedHead = git("rev-parse", "--short", "HEAD");
        writeLedger({
            type: "review", plan: planName, status: "clean",
            issues_found: 0, critical: 0, informational: 0, quality_score: 10,
            cases: [{id: "S1", implemented: true, asserted: true}],
        });

        const atShip = readLedger();
        expect(atShip.head).toBe(implementedHead);
        expect(atShip.records.find((record) => record.type === "review"))
            .toMatchObject({plan: planName, status: "clean"});
        expect(atShip.records.find((record) => record.type === "review")?.cases)
            .toEqual([{id: "S1", implemented: true, asserted: true}]);
    });

    test("multiple project plans produce candidates instead of a guessed current plan", () => {
        const first = createPlan();
        const second = createPlan("wujq-main-plan-20260820-110000.md");
        git("checkout", "-qb", "feature-auth");
        const result = run(["bun", LOCATE]);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain(`CANDIDATE: ${first}`);
        expect(result.stdout).toContain(`CANDIDATE: ${second}`);
        expect(result.stdout).not.toContain("PLAN:");
    });

    test("the origin branch segment is provenance, not plan ownership", () => {
        git("checkout", "-qb", "feat/login");
        const plan = createPlan("wujq-feat-login-plan-20260820-120000.md");
        git("checkout", "main");
        const result = run(["bun", LOCATE]);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout.trim()).toBe(`PLAN: ${plan}`);
        expect(readFileSync(plan, "utf8")).toContain("## Problem Statement");
    });

    test("consumers do not recreate an independent CASE file handoff", () => {
        for (const rel of [
            "skills/plan-case/SKILL.md",
            "skills/implement/SKILL.md",
            "skills/review/SKILL.md",
        ]) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            expect(text, rel).not.toContain("plan-case.md");
            expect(text, rel).toContain("parax-plan-artifact.ts");
        }
        const ship = readFileSync(
            join(ROOT, "skills/ship/sections/pre-merge-review.md"),
            "utf8",
        );
        expect(ship).not.toContain("plan-case.md");
        expect(ship).toContain("PLAN_SNAPSHOT.caseReport");
    });
});
