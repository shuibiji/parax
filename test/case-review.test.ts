/**
 * @fileoverview 验证独立用例复审读取正式来源并按授权更新同一条用例记录
 */
import {planProject, planBody, seedPlan, seedCase, projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";
import {getHostConfig} from "../hosts";
import {applyPathRewrites, claudeRuntimePaths} from "../scripts/host-docs.ts";
import {replaceApprovedMockups, replaceReviewReport} from "../lib/services/plan.ts";
import {caseReviewBlock as block, publishCaseReviewPlan, publishExistingCase} from "./helpers/case-review-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

/**
 * 创建复审使用的隔离仓库和正式计划
 */
function fixture() {
    const repo = mkdtempSync(join(tmpdir(), "case review "));
    roots.push(repo);
    const env: NodeJS.ProcessEnv = {...process.env, HOME: join(repo, "home"), TMPDIR: join(repo, "tmp"), PARAX_ROOT: ROOT};
    delete env.PARAX_STATE_ROOT;
    mkdirSync(env.HOME!);
    mkdirSync(env.TMPDIR!);
    for (const args of [["init", "-q", "-b", "main"], ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-qm", "fixture"]]) {
        const git = spawnSync("git", args, {cwd: repo, env, encoding: "utf8"});
        expect(git.status, git.stderr).toBe(0);
    }
    const plan = publishCaseReviewPlan(repo, env);
    env.PLAN_FILE = plan;
    return {repo, plan, env, project: planProject(env, plan)};
}

/**
 * 在夹具中运行一段真实入口命令
 * @param fx 隔离仓库和计划
 * @param text 入口命令块
 */
function run(fx: ReturnType<typeof fixture>, text: string) {
    return spawnSync("bash", ["-eu", "-o", "pipefail", "-c", text], {cwd: fx.repo, env: fx.env, encoding: "utf8"});
}

const PRODUCT = join(ROOT, "skills/case-review/SKILL.md");

/**
 * 读取成功的生产命令输出
 * @param result 实际命令结果
 */
function output(result: ReturnType<typeof run>): string {
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trimEnd();
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

test("reads the published CASE and saves an authorized correction to the same CASE record", () => {
    const fx = fixture();
    const intake = block(PRODUCT, "const {readPlanCase}");
    const validate = block(PRODUCT, 'parax-case-validate.ts" "$PLAN_FILE"');
    const before = planBody(planProject(fx.env, fx.plan), fx.plan);
    expect(JSON.parse(output(run(fx, intake))).case).toBeNull();
    const saved = publishExistingCase(fx.repo, fx.env, fx.plan);
    const current = JSON.parse(output(run(fx, intake)));
    expect(current.plan.body).toBe(before);
    expect(current.case).toEqual(saved);
    expect(output(run(fx, validate))).toBe("VALID_CASE");
    const stored = projectRows(fx.project, "SELECT id, content FROM parax_cases");
    expect(stored).toEqual([{id: expect.any(String), content: saved.body}]);
    const input = output(run(fx, block(PRODUCT, "CASE_INPUT=$(mktemp"))).match(/^CASE_INPUT=(.+)$/)![1]!;
    expect(existsSync(input)).toBe(true);
    expect(basename(input)).toMatch(/^case-input\.[A-Za-z0-9]{8}$/);
    fx.env.CASE_INPUT = input;
    const save = block(PRODUCT, "const {savePlanCase}");
    writeFileSync(input, "### S1: Incomplete\nGiven two items\nWhen payment fails\n");
    const invalid = run(fx, save);
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain("Missing Then");
    expect(projectRows(fx.project, "SELECT id, content FROM parax_cases")).toEqual(stored);
    const revised = saved.body.replace("the basket is emptied", "both items remain in the basket");
    writeFileSync(input, revised);
    const result = JSON.parse(output(run(fx, save)));
    expect(result).toEqual({path: saved.path, body: revised});
    expect(JSON.parse(output(run(fx, intake))).case).toEqual(result);
    expect(output(run(fx, validate))).toBe("VALID_CASE");
    expect(projectRows(fx.project, "SELECT id, content FROM parax_cases")).toEqual([{id: stored[0]!.id!, content: revised}]);
    expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(before);
});

test.each(["claude", "codex"] as const)("%s reads and repairs the existing CASE without a runtime override", (host) => {
    const fx = fixture();
    const saved = publishExistingCase(fx.repo, fx.env, fx.plan);
    const directory = join(fx.env.HOME!, ".parax", "runtimes");
    if (host === "codex") {
        mkdirSync(directory, {recursive: true});
        symlinkSync(ROOT, join(directory, "codex"), process.platform === "win32" ? "junction" : "dir");
    }
    delete fx.env.PARAX_ROOT;
    /**
     * 按对应宿主的安装规则展开命令路径
     * @param text 生成产物中的命令块
     */
    const rewrite = (text: string) => host === "claude" ? claudeRuntimePaths(text, ROOT) : applyPathRewrites(text, getHostConfig(host));
    expect(JSON.parse(output(run(fx, rewrite(block(PRODUCT, "const {readPlanCase}"))))).case).toEqual(saved);
    fx.env.CASE_INPUT = join(fx.repo, "corrected.md");
    const revised = saved.body.replace("the basket is emptied", "both items remain in the basket");
    writeFileSync(fx.env.CASE_INPUT, revised);
    expect(JSON.parse(output(run(fx, rewrite(block(PRODUCT, "const {savePlanCase}")))))).toEqual({path: saved.path, body: revised});
    expect(projectRows(fx.project, "SELECT content FROM parax_cases")[0]!.content).toBe(revised);
});

test("distinguishes wrong report links and missing linked targets from an absent CASE", () => {
    const fx = fixture();
    const saved = publishExistingCase(fx.repo, fx.env, fx.plan);
    const intake = block(PRODUCT, "const {readPlanCase}");
    const original = planBody(planProject(fx.env, fx.plan), fx.plan);
    const report = `| Plan Case Review | Manual | Review | 1 | clean | [CASE](<${saved.path}>) |\n\nNO UNRESOLVED DECISIONS`;
    seedPlan(planProject(fx.env, fx.plan), fx.plan, replaceReviewReport(original, report.replace(saved.path, `${saved.path}.other`)));
    const wrong = run(fx, intake);
    expect(wrong.status).not.toBe(0);
    expect(wrong.stderr).toContain("link does not match");
    seedPlan(planProject(fx.env, fx.plan), fx.plan, replaceReviewReport(original, report));
    expect(JSON.parse(output(run(fx, intake))).case).toEqual(saved);
    projectRows(fx.project, "DELETE FROM parax_cases");
    const missing = run(fx, intake);
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain("referenced CASE record is missing");
    expect(projectRows(fx.project, "SELECT id FROM parax_cases")).toEqual([]);
});

test("retains readable malformed scenarios and reports associations for the complete Plan", () => {
    const fx = fixture();
    publishExistingCase(fx.repo, fx.env, fx.plan);
    const mockup = join(planProject(fx.env, fx.plan), "checkout.png");
    seedPlan(planProject(fx.env, fx.plan), fx.plan, replaceApprovedMockups(planBody(planProject(fx.env, fx.plan), fx.plan), {mockups: [{
        screen: "Checkout", path: mockup, direction: "Show Retry payment", notes: "Keep both items visible",
    }]}));
    const malformed = "### S1: Retry payment\r\nGiven the basket has two items\r\nWhen payment fails\r\n";
    seedCase(fx.project, fx.plan, malformed);
    const current = JSON.parse(output(run(fx, block(PRODUCT, "const {readPlanCase}"))));
    expect(current.case.body).toBe(malformed);
    expect(current.plan.approvedMockups[0].path).toBe(mockup);
    const invalid = run(fx, block(PRODUCT, 'parax-case-validate.ts" "$PLAN_FILE"'));
    expect(invalid.status).toBe(2);
    expect(invalid.stderr).toContain("Missing Then");
    expect(invalid.stderr).toContain(`Approved visual target has no CASE scenario: ${mockup}`);
    expect(projectRows(fx.project, "SELECT content FROM parax_cases")[0]!.content).toBe(malformed);
});

test("reads handed-off tasks and aggregates a separate source view without publishing it", () => {
    const fx = fixture();
    const before = planBody(planProject(fx.env, fx.plan), fx.plan);
    const prepare = block(PRODUCT, 'prepare-revision "$PLAN_FILE"');
    const source = output(run(fx, prepare)).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    fx.env.SOURCE_PLAN_TEMP = source;
    const draft = output(run(fx, prepare)).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    fx.env.DRAFT = draft;
    const tasks = join(dirname(draft), "implementation-tasks.fixture.json");
    fx.env.INPUT = tasks;
    const task = {checked: false, priority: "P1", component: "Checkout",
        title: "Preserve the basket", surfacedBy: "plan-review — Payment recovery", effortHuman: "~1h",
        effortCc: "~15min", files: ["checkout.ts"], verify: "The basket retains its items after payment fails."};
    writeFileSync(tasks, JSON.stringify({tasks: [task], placeholder: null}));
    output(run(fx, 'bun "$PARAX_ROOT/bin/parax-plan.ts" replace-tasks "$DRAFT" "$INPUT"'));
    const receipt = output(run(fx, 'bun "$PARAX_ROOT/bin/parax-phase-tasks.ts" publish plan-review "$PLAN_FILE" "$DRAFT"'));
    fx.env.TASK_FILE = receipt.match(/^PHASE_TASKS_PUBLISHED=(.+)$/m)![1]!;
    const phase = JSON.parse(output(run(fx, block(PRODUCT, 'read "$TASK_FILE"'))));
    expect(phase.metadata.plan).toBe(basename(fx.plan));
    expect(phase.tasks).toEqual([{kind: "task", priority: task.priority, component: task.component, title: task.title,
        source_finding: "Payment recovery", effort_human: task.effortHuman, effort_cc: task.effortCc, files: task.files, verify: task.verify}]);
    const [status, snapshot] = output(run(fx, block(PRODUCT, 'aggregate-staged "$PLAN_FILE"'))).split("\n");
    expect(status).toBe("PHASE_TASKS_AGGREGATED=tasks");
    expect(JSON.parse(snapshot!).implementationTasks.tasks).toEqual([{id: "T1", ...task}]);
    output(run(fx, block(PRODUCT, 'rm -- "$SOURCE_PLAN_TEMP"')));
    expect(existsSync(source)).toBe(false);
    expect(existsSync(draft)).toBe(true);
    expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(before);
});
