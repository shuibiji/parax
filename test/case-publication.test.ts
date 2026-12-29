/**
 * @fileoverview 验证独立用例从正式计划到阶段任务、统一报告和下游读取的完整路径
 */
import {planProject, planBody, projectRows, seedCase, seedPlan} from "./helpers/artifact-handoff.ts";
import {findProject, withParaxDbReadOnly, withProjectWrite} from "../lib/db";
import {readPlanCase} from "../lib/services/case";
import {afterEach, beforeEach, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";

import {caseReviewBlock} from "./helpers/case-review-fixture.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const skill = join(ROOT, "skills/plan-case-review/SKILL.md");
const body = "### S1: A saved value is returned\nGiven the value is 42\nWhen a caller reads it\nThen the caller receives 42\n";
let repo: string;
let env: NodeJS.ProcessEnv;
let plan: string;
let revision: string;
let input: string;

/**
 * 在隔离仓库中执行命令
 * @param argv 程序与参数
 * @param stdin 输入正文
 */
function run(argv: string[], stdin?: string) {
    return spawnSync(argv[0]!, argv.slice(1), {cwd: repo, env, input: stdin, encoding: "utf8"});
}

/**
 * 运行生产命令并返回实际输出
 * @param bin 入口名
 * @param args 命令参数
 * @param stdin 输入正文
 */
function cli(bin: string, args: string[], stdin?: string): string {
    const out = run([process.execPath, join(ROOT, `bin/parax-${bin}.ts`), ...args], stdin);
    expect(out.status, out.stderr).toBe(0);
    return out.stdout.trim();
}

/**
 * 执行生成文档中的实际读取或保存步骤
 * @param method 生成命令调用的函数
 */
function step(method: string) {
    const block = caseReviewBlock(skill, `const {${method}}`);
    env.PLAN_SNAPSHOT = cli("plan", ["read-revision", revision]);
    return run(["bash", "-eu", "-o", "pipefail", "-c", block]);
}

/**
 * 校验命令成功后解析用例回执
 * @param method 读取或保存用例的函数名
 */
function successfulStep(method: string) {
    const result = step(method);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
}

beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "parax-case-artifact-"));
    const home = join(repo, "home");
    mkdirSync(home);
    const tmp = join(repo, "tmp");
    mkdirSync(tmp);
    env = {...process.env, HOME: home, TMPDIR: tmp, PARAX_ROOT: ROOT};
    delete env.PARAX_STATE_ROOT;
    for (const args of [["init", "-qb", "plan-branch"], ["config", "user.name", "plan user"],
        ["config", "user.email", "plan@example.test"], ["commit", "--allow-empty", "-qm", "fixture"]]) {
        const result = run(["git", ...args]);
        expect(result.status, result.stderr).toBe(0);
    }
    const allocation = run(["bash", "-eu", "-c", caseReviewBlock(skill, "CASE_INPUT=$(mktemp")]);
    expect(allocation.status, allocation.stderr).toBe(0);
    input = allocation.stdout.trimEnd().match(/^CASE_INPUT=(.+)$/)![1]!;
    expect(existsSync(input)).toBe(true);
    plan = publishCasePlan(ROOT, repo, env, "Return the saved value to its caller.", "Reading a saved value of 42 returns 42.");
    revision = cli("plan", ["prepare-revision", plan]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    writeFileSync(input, body);
    Object.assign(env, {PLAN_FILE: plan, CASE_INPUT: input});
});

afterEach(() => rmSync(repo, {recursive: true, force: true}));

test("rejects a missing CASE target without creating the database", () => {
    env.PLAN_SNAPSHOT = cli("plan", ["read-revision", revision]);
    env.PARAX_STATE_ROOT = join(repo, "cold");
    const result = run(["bash", "-eu", "-o", "pipefail", "-c", caseReviewBlock(skill, "const {savePlanCase}")]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("UNREADABLE_PLAN");
    expect(existsSync(join(env.PARAX_STATE_ROOT, "parax.db"))).toBe(false);
    expect(existsSync(planProject(env, plan))).toBe(false);
});

test("uses the supplied CASE root even when the environment root is relative", () => {
    const project = planProject(env, plan);
    seedCase(project, plan, body);
    const args = [basename(plan), planBody(project, plan), basename(project)] as const;
    const prior = process.env.PARAX_STATE_ROOT;
    process.env.PARAX_STATE_ROOT = "relative";
    try {
        expect(() => readPlanCase(...args)).toThrow("state root must be absolute");
        expect(readPlanCase(...args, join(env.HOME!, ".parax"))?.body).toBe(body);
    } finally {
        if (prior === undefined) {
            delete process.env.PARAX_STATE_ROOT;
        } else {
            process.env.PARAX_STATE_ROOT = prior;
        }
    }
});

test("updates one CASE and its search entry beside a same-key Plan in another project", () => {
    const project = planProject(env, plan);
    const other = join(dirname(project), "other");
    const sibling = seedPlan(other, basename(plan), planBody(project, plan));
    seedCase(other, sibling, "Other project");
    expect(successfulStep("readPlanCase")).toBeNull();
    expect(successfulStep("savePlanCase")).toEqual({path: plan.replace("parax-plan:", "parax-case:"), body});
    const id = projectRows(project, "SELECT id FROM parax_cases")[0]!.id!;
    const updated = body.replaceAll("42", "27");
    writeFileSync(input, updated);
    expect(successfulStep("savePlanCase").body).toBe(updated);
    expect(projectRows(project, "SELECT id, content FROM parax_cases")).toEqual([{id, content: updated}]);
    expect(projectRows(project, "SELECT source_id, content FROM parax_search_fts WHERE source_table = 'parax_cases'"))
        .toEqual([{source_id: id, content: updated}]);
    expect(projectRows(other, "SELECT content FROM parax_cases")).toEqual([{content: "Other project"}]);
});

test.each([0, 2])("publishes the reviewed CASE, %i current tasks and matching report without inheriting earlier tasks", (count) => {
    const tasks = join(repo, "tasks.json");
    const task = {checked: false, priority: "P1", component: "storage", title: "Read the saved value", surfacedBy: "plan-review — Value is missing", effortHuman: "~1h", effortCc: "~15min", files: ["src/store.ts"], verify: "Read returns 27."};
    writeFileSync(tasks, JSON.stringify({tasks: [task], placeholder: null}));
    cli("plan", ["replace-tasks", revision, tasks]);
    cli("plan", ["publish-revision", plan, revision]);
    revision = cli("plan", ["prepare-revision", plan]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    const before = planBody(planProject(env, plan), plan);
    expect(successfulStep("readPlanCase")).toBeNull();
    const saved = step("savePlanCase");
    expect(saved.status, saved.stderr).toBe(0);
    const path = plan.replace("parax-plan:", "parax-case:");
    expect(JSON.parse(saved.stdout)).toEqual({path, body});
    expect(planBody(planProject(env, plan), plan)).toBe(before);
    expect(projectRows(planProject(env, plan), "SELECT content FROM parax_cases")[0]!.content).toBe(body);

    cli("plan", ["update-base", revision], JSON.stringify({successCriteria: "Reading a saved value of 27 returns 27."}));
    const updated = body.replaceAll("42", "27");
    writeFileSync(input, updated);
    expect(successfulStep("savePlanCase")).toEqual({path, body: updated});
    expect(successfulStep("readPlanCase")).toEqual({path, body: updated});
    const current = ["Restore the saved number", "Return the stored number"].slice(0, count).map((title) => ({...task, title, surfacedBy: `plan-case-review — ${title}`}));
    writeFileSync(tasks, JSON.stringify({tasks: current, placeholder: count ? null : "No new tasks from plan-case-review."}));
    cli("plan", ["replace-tasks", revision, tasks]);
    cli("plan", ["publish-revision", plan, revision]);
    const snapshot = JSON.parse(cli("plan", ["read-published", plan]));
    expect(snapshot.planBase.sections.successCriteria).toBe("Reading a saved value of 27 returns 27.");
    const commit = run(["git", "rev-parse", "HEAD"]).stdout.trim();
    const phase = cli("phase-tasks", ["publish", "plan-case-review", plan, plan]).match(/^PHASE_TASKS_PUBLISHED=(.+)$/)![1]!;
    const phaseResult = JSON.parse(cli("phase-tasks", ["read", phase]));
    expect(snapshot.body).not.toContain(task.surfacedBy);
    expect(phaseResult.tasks).toEqual(current.map((row) => ({kind: "task", priority: row.priority, component: row.component, files: row.files, effort_human: row.effortHuman, effort_cc: row.effortCc, title: row.title, source_finding: row.title, verify: row.verify})));
    expect(phaseResult.metadata).toMatchObject({plan: basename(plan), phase: "plan-case-review", task_count: count, commit});
    cli("review-log", ["write"], JSON.stringify({type: "plan-case-review", plan: basename(plan), status: "clean", unresolved: 0, issues_found: 1}));
    const rendered = JSON.parse(cli("review-log", ["render-report", plan, "--review", "plan-case-review", "--cross-model", ""]));
    const reportRevision = cli("plan", ["prepare-revision", plan]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    cli("plan", ["replace-review-report", reportRevision, rendered.reportPath]);
    cli("plan", ["publish-revision", plan, reportRevision]);
    const final = JSON.parse(cli("plan", ["read-published", plan]));
    const reports = final.body.split(/^## PARAX REVIEW REPORT$/m);
    expect(reports).toHaveLength(2);
    const caseRows = reports[1].split("\n").filter((line: string) => /^\|\s*Plan Case Review\s*\|/.test(line));
    expect(caseRows).toHaveLength(1);
    expect(caseRows[0].match(/\[[^\]]+\]\([^)]+\)/g)).toEqual([`[${basename(path)}](<${path}>)`]);
    expect(cli("case-validate", [plan])).toBe("VALID_CASE");
    expect(projectRows(planProject(env, plan), "SELECT content FROM parax_cases")[0]!.content).toBe(updated);
});

test("rejects invalid structure or incomplete image coverage before changing a saved CASE", () => {
    const {path, body: saved} = successfulStep("savePlanCase");
    expect(saved).toBe(body);
    writeFileSync(input, body.replace("Then the caller receives 42", ""));
    const invalid = step("savePlanCase");
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain("Missing Then");
    expect(projectRows(planProject(env, plan), "SELECT content FROM parax_cases")[0]!.content).toBe(body);
    const image = "/design/reading.png";
    const mockups = join(env.HOME!, ".parax/tmp/mockups.json");
    writeFileSync(mockups, JSON.stringify({mockups: [{screen: "Result", path: image, direction: "Reading", notes: "Display the value"}]}));
    cli("plan", ["replace-mockups", revision, mockups]);
    for (const incomplete of [body, body.replaceAll("42", "27")]) {
        writeFileSync(input, incomplete);
        const rejected = step("savePlanCase");
        expect(rejected.status).not.toBe(0);
        expect(rejected.stderr).toContain(`Approved visual target has no CASE scenario: ${image}`);
        expect(projectRows(planProject(env, plan), "SELECT content FROM parax_cases")).toEqual([{content: body}]);
    }
    const withImage = body.replace("Given", `<!-- parax-visual-target: ${image} -->\nGiven`);
    writeFileSync(input, withImage);
    expect(successfulStep("savePlanCase")).toEqual({path, body: withImage});
    const stale = run([process.execPath, join(ROOT, "bin/parax-case-validate.ts"), plan]);
    expect(stale.status).toBe(2);
    expect(stale.stderr).toContain("unknown visual target");
    cli("plan", ["publish-revision", plan, revision]);
    expect(cli("case-validate", [plan])).toBe("VALID_CASE");
});

test("preserves a legal CRLF body and rejects NUL without changing the CASE", () => {
    const crlf = body.replaceAll("\n", "\r\n");
    writeFileSync(input, crlf);
    expect(cli("case-validate", [input])).toBe("VALID_CASE");
    const {path, body: saved} = successfulStep("savePlanCase");
    expect(saved).toBe(crlf);
    expect(projectRows(planProject(env, plan), "SELECT content FROM parax_cases")[0]!.content).toBe(crlf);
    expect(successfulStep("readPlanCase")).toEqual({path, body: crlf});
    writeFileSync(input, crlf + "\0");
    const rejected = step("savePlanCase");
    expect(rejected.status).not.toBe(0);
    expect(rejected.stderr).toContain("NUL");
    expect(projectRows(planProject(env, plan), "SELECT content FROM parax_cases")[0]!.content).toBe(crlf);
});

test("reports a missing CASE for a published Plan", () => {
    const result = run([process.execPath, join(ROOT, "bin/parax-case-validate.ts"), plan]);
    expect(result.status).toBe(2);
    expect(result.stderr.trim()).toBe(`MISSING_CASE: ${plan}`);
});

test("rejects a working revision as the formal CASE identity", () => {
    env.PLAN_FILE = revision;
    const result = step("savePlanCase");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("INVALID_PLAN_PATH");
    expect(projectRows(planProject(env, plan), "SELECT id FROM parax_cases")).toEqual([]);
    expect(withParaxDbReadOnly(join(env.HOME!, ".parax"), db => findProject(db, "tmp"))).toBeNull();
});

test("reads a malformed CASE for review and stops on a broken or mismatched report link", () => {
    const {path, body: saved} = successfulStep("savePlanCase");
    expect(saved).toBe(body);
    seedCase(planProject(env, plan), plan, "unstructured user text\n");
    expect(successfulStep("readPlanCase").body).toBe("unstructured user text\n");
    expect(successfulStep("savePlanCase").body).toBe(body);
    const reportFile = join(repo, "review.md");
    /**
     * 核对保存时的用例链接错误
     * @param target 报告中的用例引用
     * @param error 预期错误
     */
    function expectLinkError(target: string, error: string) {
        const report = `| Plan Case Review | 1 | clean | [${basename(target)}](<${target}>) |\n\nNO UNRESOLVED DECISIONS\n`;
        writeFileSync(reportFile, report);
        cli("plan", ["replace-review-report", revision, reportFile]);
        const result = step("savePlanCase");
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(error);
    }
    expectLinkError(`${path}.other`, "does not match");
    withProjectWrite(join(env.HOME!, ".parax"), basename(dirname(plan)), (db, project) => {
        db.run("DELETE FROM parax_cases WHERE project_id = ?", [project]);
    });
    expectLinkError(path, "referenced CASE record is missing");
    expect(projectRows(planProject(env, plan), "SELECT * FROM parax_cases")).toEqual([]);
});
