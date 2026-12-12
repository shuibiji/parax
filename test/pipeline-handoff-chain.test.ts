/**
 * @fileoverview 验证完整项目计划工作流中的产物接力
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {handoffCase} from "./helpers/artifact-handoff.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const ARTIFACT = join(ROOT, "bin", "parax-plan.ts");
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

});

afterEach(() => {
    for (const directory of [home, repo]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("project-plan pipeline handoffs", () => {
    test("reviews and the independent CASE follow the same Plan across a branch switch", () => {
        const plan = publishCasePlan(ROOT, repo, {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")},
            "Return the saved value.", "The requested value matches the saved value.");
        const planName = basename(plan);
        writeLedger({
            type: "plan-review", plan: planName, status: "clean", unresolved: 0,
            issues_found: 0, critical_gaps: 0, mode: "HOLD_SCOPE",
            scope_proposed: 0, scope_accepted: 0, scope_deferred: 0,
        });
        writeLedger({
            type: "plan-eng-review", plan: planName, status: "clean", unresolved: 0,
            critical_gaps: 0, issues_found: 0, mode: "FULL_REVIEW",
        });
        writeLedger({
            type: "outside-voice", phase: "plan-eng-review", status: "clean", plan: planName,
            source: "codex-only", findings: 0, consensus_confirmed: 0, consensus_disagree: 0,
        });
        writeLedger({
            type: "design-outside-voices", status: "clean", source: "unavailable",
        });

        const saved = handoffCase(repo, plan, CASE_BODY, home)!;
        expect(saved.body).toBe(CASE_BODY);
        writeLedger({type: "plan-case-review", plan: planName, status: "clean", unresolved: 0, issues_found: 0});

        git("checkout", "-qb", "feature-auth");
        const snapshot = run(["bun", ARTIFACT, "read-published", plan]);
        expect(snapshot.status, snapshot.stderr).toBe(0);
        const selected = JSON.parse(snapshot.stdout);
        expect(selected.planPath).toBe(plan);

        const afterSwitch = readLedger();
        expect(afterSwitch.records.map((record) => record.type))
            .toEqual(["plan-review", "plan-eng-review", "outside-voice", "plan-case-review"]);
        expect(afterSwitch.records.every((record) => record.plan === planName)).toBe(true);
        expect(afterSwitch.records.some((record) => record.type === "design-outside-voices")).toBe(false);

        expect(selected.body).not.toContain(CASE_BODY);
        expect(handoffCase(repo, plan, undefined, home)).toEqual({path: saved.path, body: CASE_BODY});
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

    test("the producer and consumers use the independent CASE bound to the selected Plan", () => {
        const producer = readFileSync(join(ROOT, "skills/plan-case-review/SKILL.md"), "utf8");
        expect(producer).toContain("savePlanCase(plan,");
        for (const skill of ["plan-case-review", "implement", "review", "ship"]) {
            const text = readFileSync(join(ROOT, `skills/${skill}/SKILL.md`), "utf8");
            expect(text, skill).toContain("readPlanCase(basename(plan),");
            expect(text, skill).not.toContain("PLAN_SNAPSHOT.caseReport");
        }
        const ship = readFileSync(join(ROOT, "skills/ship/sections/pre-merge-review.md"), "utf8");
        expect(ship).toContain("the independent CASE read during intake");
    });
});
