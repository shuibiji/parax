/**
 * @fileoverview 验证实施入口读取独立 CASE、校验全部批准图并沿用正式计划
 */
import {planProject, planBody, seedPlan, seedCase, projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {replaceApprovedMockups, replaceReviewReport} from "../lib/artifacts/plan-artifact.ts";
import {rewriteClaudeSkill} from "../setup.ts";
import {caseReviewBlock, publishCaseReviewPlan, publishExistingCase} from "./helpers/case-review-fixture.ts";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

/**
 * 在隔离的项目中发布正式计划
 */
function fixture() {
    const repo = mkdtempSync(join(tmpdir(), "implement case "));
    roots.push(repo);
    const env: NodeJS.ProcessEnv = {...process.env, HOME: join(repo, "home"), TMPDIR: join(repo, "tmp")};
    delete env.PARAX_STATE_ROOT;
    delete env.PARAX_ROOT;
    mkdirSync(env.TMPDIR!);
    for (const [dir, runtime] of [[".codex", "parax"], [".parax", "agy-runtime"]] as const) {
        mkdirSync(join(env.HOME!, dir), {recursive: true});
        symlinkSync(ROOT, join(env.HOME!, dir, runtime), process.platform === "win32" ? "junction" : "dir");
    }
    for (const args of [["init", "-q", "-b", "main"], ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-qm", "fixture"]]) {
        const git = spawnSync("git", args, {cwd: repo, env, encoding: "utf8"});
        expect(git.status, git.stderr).toBe(0);
    }
    const plan = publishCaseReviewPlan(repo, env);
    env.PLAN_FILE = plan;
    return {repo, env, plan, project: planProject(env, plan)};
}

/**
 * 按宿主的实际安装路径执行入口命令
 * @param fx 隔离项目
 * @param host 宿主名称
 * @param marker 命令块的特征文本
 */
function run(fx: ReturnType<typeof fixture>, host: string, marker: string) {
    let file = join(ROOT, "skills/implement/SKILL.md");
    if (host === "codex") {
        file = codexSkillPath("implement");
    } else if (host === "agy") {
        file = join(fx.env.TMPDIR!, "agy-implement.txt");
        writeFileSync(file, agySkillText("implement"));
    }
    const block = caseReviewBlock(file, marker);
    const snapshot = spawnSync(process.execPath, [join(ROOT, "bin/parax-plan.ts"), "read-published", fx.plan], {cwd: fx.repo, env: fx.env, encoding: "utf8"});
    expect(snapshot.status, snapshot.stderr).toBe(0);
    return spawnSync("bash", ["-eu", "-o", "pipefail", "-c", host === "claude" ? rewriteClaudeSkill(block, ROOT) : block], {
        cwd: fx.repo, env: {...fx.env, PLAN_SNAPSHOT: snapshot.stdout}, encoding: "utf8",
    });
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

for (const host of ["claude", "codex", "agy"] as const) {
    test(`${host} consumes a saved CASE before its report and rechecks a correction against the full Plan`, () => {
        const fx = fixture();
        const lookup = () => run(fx, host, "const {readPlanCase}");
        const validate = () => run(fx, host, 'parax-case-validate.ts" "$PLAN_FILE"');
        const absent = lookup();
        expect(absent.status, absent.stderr).toBe(0);
        expect(JSON.parse(absent.stdout)).toBeNull();
        const saved = publishExistingCase(fx.repo, fx.env, fx.plan);
        const found = lookup();
        expect(found.status, found.stderr).toBe(0);
        expect(JSON.parse(found.stdout)).toEqual(saved);
        const valid = validate();
        expect(valid.status, valid.stderr).toBe(0);
        expect(valid.stdout.trim()).toBe("VALID_CASE");
        const image = join(planProject(fx.env, fx.plan), "checkout.png");
        const revisedPlan = replaceApprovedMockups(planBody(planProject(fx.env, fx.plan), fx.plan), {mockups: [{screen: "Checkout", path: image, direction: "Keep Retry visible", notes: "Preserve both items"}]});
        seedPlan(planProject(fx.env, fx.plan), fx.plan, revisedPlan);
        const unlinked = validate();
        expect(unlinked.status).toBe(2);
        expect(unlinked.stderr).toContain(`Approved visual target has no CASE scenario: ${image}`);
        seedCase(fx.project, fx.plan, "### S1: Retry\nGiven a basket\nWhen retrying\n");
        const broken = validate();
        expect(broken.status).toBe(2);
        expect(broken.stderr).toContain("Missing Then");
        const corrected = saved.body.replace("the basket is emptied", "both items remain in the basket").replace("### S1: Payment failure\n", `### S1: Payment failure\n<!-- parax-visual-target: ${image} -->\n`);
        seedCase(fx.project, fx.plan, corrected);
        const restored = lookup();
        expect(restored.status, restored.stderr).toBe(0);
        expect(JSON.parse(restored.stdout)).toEqual({path: saved.path, body: corrected});
        const checked = validate();
        expect(checked.status, checked.stderr).toBe(0);
        expect(checked.stdout.trim()).toBe("VALID_CASE");
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(revisedPlan);
    });
}

test("resolves a relative mockup for display without changing its CASE key", () => {
    const fx = fixture();
    const key = "designs/checkout.png";
    const body = replaceApprovedMockups(planBody(fx.project, fx.plan), {
        mockups: [{screen: "Checkout", path: key, direction: "Keep Retry visible", notes: "Preserve both items"}],
    });
    seedPlan(fx.project, fx.plan, body);
    seedCase(fx.project, fx.plan, `### S1: Retry\n<!-- parax-visual-target: ${key} -->\nGiven a basket\nWhen retrying\nThen both items remain\n`);
    const validation = run(fx, "claude", 'parax-case-validate.ts" "$PLAN_FILE"');
    expect(validation.status, validation.stderr).toBe(0);
    const images = run(fx, "claude", "const {mockupPaths}");
    expect(images.status, images.stderr).toBe(0);
    expect(JSON.parse(images.stdout)).toEqual([join(fx.project, key)]);
});

test("a missing or wrong report target and an unreadable CASE stay errors", () => {
    const fx = fixture();
    const saved = publishExistingCase(fx.repo, fx.env, fx.plan);
    const before = planBody(planProject(fx.env, fx.plan), fx.plan);
    const report = `| Plan Case Review | Manual | Review | 1 | clean | [CASE](<${saved.path}>) |\n\nNO UNRESOLVED DECISIONS`;
    seedPlan(fx.project, fx.plan, replaceReviewReport(before, report.replace(saved.path, `${saved.path}.other`)));
    const wrong = run(fx, "claude", "const {readPlanCase}");
    expect(wrong.status).not.toBe(0);
    expect(wrong.stderr).toContain("link does not match");
    seedPlan(fx.project, fx.plan, replaceReviewReport(before, report));
    projectRows(fx.project, "DELETE FROM parax_cases");
    const missing = run(fx, "claude", "const {readPlanCase}");
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain("referenced CASE file is missing");
    seedCase(fx.project, fx.plan, "\0");
    const unreadable = run(fx, "claude", "const {readPlanCase}");
    expect(unreadable.status).not.toBe(0);
    expect(unreadable.stderr).toContain("CASE contains NUL");
});
