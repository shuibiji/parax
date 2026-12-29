/**
 * @fileoverview 验证代码评审读取独立用例、校验引用并保存实际结论
 */
import {planProject, planBody, seedPlan, seedCase, projectRows, reviewDetails} from "./helpers/artifact-handoff.ts";
import {afterEach, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";
import {claudeRuntimePaths} from "../scripts/host-docs.ts";
import {replaceApprovedMockups, replaceReviewReport} from "../lib/services/plan.ts";
import {caseReviewBlock, publishCaseReviewPlan, publishExistingCase} from "./helpers/case-review-fixture.ts";

const root = join(import.meta.dir, "..");
const skill = join(root, "skills/review/SKILL.md");
const dirs: string[] = [];

/**
 * 创建使用正式计划和独立用户目录的评审夹具
 */
function fixture() {
    const dir = mkdtempSync(join(tmpdir(), "review inputs "));
    dirs.push(dir);
    const repo = join(dir, "repo");
    const env: NodeJS.ProcessEnv = {...process.env, HOME: join(dir, "home"), TMPDIR: join(dir, "tmp"), PARAX_ROOT: root};
    delete env.PARAX_STATE_ROOT;
    for (const path of [repo, env.HOME!, env.TMPDIR!]) {
        mkdirSync(path);
    }
    for (const args of [["init", "-q", "-b", "main"], ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-qm", "seed"]]) {
        const git = spawnSync("git", args, {cwd: repo, env, encoding: "utf8"});
        expect(git.status, git.stderr).toBe(0);
    }
    const plan = publishCaseReviewPlan(repo, env);
    env.PLAN_FILE = plan;
    return {repo, env, plan, project: planProject(env, plan)};
}

/**
 * 在夹具中执行真实评审命令
 * @param fx 隔离仓库及其环境
 * @param text 命令正文
 */
function run(fx: ReturnType<typeof fixture>, text: string) {
    return spawnSync("bash", ["-eu", "-o", "pipefail", "-c", text], {cwd: fx.repo, env: fx.env, encoding: "utf8"});
}

/**
 * 读取成功命令的输出
 * @param result 命令结果
 */
function output(result: ReturnType<typeof run>) {
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trimEnd();
}

/**
 * 从严格计划快照读取本次用例
 * @param fx 隔离仓库及其环境
 */
function readCase(fx: ReturnType<typeof fixture>) {
    fx.env.PLAN_SNAPSHOT = output(run(fx, 'bun "$PARAX_ROOT/bin/parax-plan.ts" read-published "$PLAN_FILE"'));
    return run(fx, caseReviewBlock(skill, "const {readPlanCase, checkPlanCaseBody}"));
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

test("reads an existing CASE before report publication and rejects incorrect or missing references", () => {
    const fx = fixture();
    expect(JSON.parse(output(readCase(fx)))).toBeNull();
    const saved = publishExistingCase(fx.repo, fx.env, fx.plan);
    expect(JSON.parse(output(readCase(fx)))).toEqual(saved);
    const before = planBody(planProject(fx.env, fx.plan), fx.plan);
    const report = `| Plan Case Review | Manual | Review | 1 | clean | [CASE](<${saved.path}>) |\n\nNO UNRESOLVED DECISIONS`;
    seedPlan(planProject(fx.env, fx.plan), fx.plan, replaceReviewReport(before, report.replace(saved.path, `${saved.path}.other`)));
    const wrong = readCase(fx);
    expect(wrong.status).not.toBe(0);
    expect(wrong.stderr).toContain("link does not match");
    seedPlan(planProject(fx.env, fx.plan), fx.plan, replaceReviewReport(before, report));
    projectRows(fx.project, "DELETE FROM parax_cases");
    const missing = readCase(fx);
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain("referenced CASE record is missing");
});

test.each(["claude", "codex"] as const)("%s consumes the same published CASE through its installed entry", (host) => {
    const fx = fixture();
    const saved = publishExistingCase(fx.repo, fx.env, fx.plan);
    fx.env.PLAN_SNAPSHOT = output(run(fx, 'bun "$PARAX_ROOT/bin/parax-plan.ts" read-published "$PLAN_FILE"'));
    const generated = host === "claude" ? claudeRuntimePaths(readFileSync(skill, "utf8"), root)
        : buildExternalSkill(getHostConfig("codex"), "review", `${skill}.tmpl`, root, fx.env.TMPDIR).files[0]!.content;
    const entry = join(fx.env.TMPDIR!, "review.md");
    writeFileSync(entry, generated);
    delete fx.env.PARAX_ROOT;
    if (host === "codex") {
        mkdirSync(join(fx.env.HOME!, ".parax", "runtimes"), {recursive: true});
        symlinkSync(root, join(fx.env.HOME!, ".parax", "runtimes", "codex"), process.platform === "win32" ? "junction" : "dir");
    }
    expect(JSON.parse(output(run(fx, caseReviewBlock(entry, "const {readPlanCase, checkPlanCaseBody}"))))).toEqual(saved);
});

test("an invalid scenario or missing approved visual association returns no partial CASE", () => {
    const fx = fixture();
    publishExistingCase(fx.repo, fx.env, fx.plan);
    const path = join(fx.repo, "checkout.png");
    seedPlan(planProject(fx.env, fx.plan), fx.plan, replaceApprovedMockups(planBody(planProject(fx.env, fx.plan), fx.plan), {mockups: [{screen: "Checkout", path, direction: "Retry payment", notes: "Keep the basket"}]}));
    seedCase(fx.project, fx.plan, "### S1: Payment retry\nGiven a basket\nWhen payment fails\n");
    const invalid = readCase(fx);
    expect(invalid.status).not.toBe(0);
    expect(invalid.stdout).toBe("");
    expect(invalid.stderr).toContain("Missing Then");
    expect(invalid.stderr).toContain(`Approved visual target has no CASE scenario: ${path}`);
});

test("both verdicts persist the presented semantic row and keep optional evidence distinct", () => {
    const fx = fixture();
    const body = planBody(planProject(fx.env, fx.plan), fx.plan);
    const record = {type: "review", plan: basename(fx.plan), critical: 0, quality_score: 10};
    const write = caseReviewBlock(skill, '"$REVIEW_RECORD"');
    const rows = [
        {...record, status: "issues_found", issues_found: 1, informational: 1},
        {...record, status: "clean", issues_found: 0, informational: 0, qa_run_id: "not_attached", qa_result: "NOT_APPLICABLE", qa_current: false,
            cases: [{id: "S1", implemented: true, asserted: false}], findings: [{action: "skipped", file: "basket.ts", confidence: 9}]},
    ];
    /**
     * 写入一条评审结论并核对回执
     * @param row 本次展示的评审记录
     */
    function writeVerdict(row: typeof rows[number]) {
        fx.env.REVIEW_RECORD = JSON.stringify(row);
        const receipt = JSON.parse(output(run(fx, write)));
        expect(receipt.records).toHaveLength(1);
        expect(receipt.records[0]).toMatchObject(row);
        return receipt.records[0];
    }
    const written = [writeVerdict(rows[0]!), writeVerdict(rows[1]!)];
    const stored = reviewDetails(fx.project).trim().split("\n").map((line) => JSON.parse(line));
    expect(stored).toEqual(written);
    const [records, head] = output(run(fx, 'bun "$PARAX_ROOT/bin/parax-review-log.ts" read')).split("\n---HEAD---\n");
    expect(head).toBe(output(run(fx, "git rev-parse --short HEAD")));
    const actual = JSON.parse(records!);
    for (const row of rows) {
        expect(actual).toContainEqual(expect.objectContaining(row));
    }
    const blocked = actual.find((row: {status: string}) => row.status === "issues_found");
    for (const field of ["qa_run_id", "qa_result", "qa_current", "cases", "checklists", "findings"]) {
        expect(blocked).not.toHaveProperty(field);
    }
    expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(body);
});
