/**
 * @fileoverview 从设计评审正文提取命令并验证真实产物发布链
 */
import {planProject, planBody, seedPlan, projectRows, reviewDetails, seedReviews} from "./helpers/artifact-handoff.ts";
import {readDesignApproval} from "../lib/design/design-records.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";

import {extractImplementationTasks, parsePlan, replaceApprovedMockups} from "../lib/services/plan.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";

const ROOT = join(import.meta.dir, "..");
const MAIN = readFileSync(join(ROOT, "skills/plan-design-review/SKILL.md.tmpl"), "utf8");
const SECTION = renderTemplate(readFileSync(join(ROOT, "skills/plan-design-review/sections/review-sections.md.tmpl"), "utf8"), "plan-design-review");
const DESIGN = renderTemplate(MAIN, "plan-design-review");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");
const BASE_PLAN = "# Plan: Checkout\n\n## Problem Statement\n\nComplete checkout states.\n\n## Constraints\n\nPreserve keyboard navigation.\n\n## Implementation Tasks\n\n_No new tasks from plan-eng-review._\n";
const roots: string[] = [];

interface Fixture {
    repo: string;
    plan: string;
    otherPlan: string;
    design: string;
    inputDir: string;
    env: Record<string, string>;
}

/**
 * 提取唯一匹配的真实 Bash 块
 * @param text 渲染后的生产正文
 * @param command 块内命令标记
 */
function block(text: string, command: string): string {
    const found = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!).filter((value) => value.replaceAll('.ts"', ".ts").includes(command));
    expect(found, `expected one production block for ${command}`).toHaveLength(1);
    return found[0]!;
}

/**
 * 在隔离仓库运行抽取命令
 * @param fx 夹具
 * @param script 原始命令
 * @param env 当前步骤保留的变量
 */
function run(fx: Fixture, script: string, env: Record<string, string> = {}) {
    return spawnSync("bash", ["-u", "-o", "pipefail", "-c", script], {
        cwd: fx.repo, env: {...fx.env, ...env}, encoding: "utf8", timeout: 30_000,
    });
}

/**
 * 执行成功命令并返回标准输出
 * @param fx 夹具
 * @param script 命令
 * @param env 当前步骤保留的变量
 */
function ok(fx: Fixture, script: string, env: Record<string, string> = {}): string {
    const result = run(fx, script, env);
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
}

/**
 * 核对单库回执并从正式方案引用取得项目目录
 * @param fx 隔离夹具
 * @param output 评审写入命令的输出
 */
function reviewProject(fx: Fixture, output: string): string {
    expect(JSON.parse(output).ledgerPath).toBe(join(fx.env.PARAX_STATE_ROOT!, "parax.db"));
    return planProject(fx.env, fx.plan);
}

/**
 * 读取 CLI 返回的准确路径标记
 * @param output 标准输出
 * @param key 标记名称
 */
function marker(output: string, key: string): string {
    const line = output.split("\n").find((value) => value.startsWith(`${key}=`));
    expect(line, `missing ${key}`).toBeDefined();
    return line!.slice(key.length + 1);
}

/**
 * 创建独立仓库与规范 Plan 路径
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "pd-prose-"));
    roots.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const state = join(root, "state");
    const temp = join(root, "tmp");
    const inputDir = join(state, "tmp");
    for (const path of [repo, home, temp, inputDir]) {
        mkdirSync(path, {recursive: true});
    }
    const fx: Fixture = {
        repo, plan: "", otherPlan: "", design: "", inputDir,
        env: {...process.env, HOME: home, PARAX_STATE_ROOT: state, TMPDIR: temp, PARAX_ROOT: ROOT,
            GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
            GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.test"},
    };
    for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) {
        delete fx.env[key];
    }
    writeFileSync(join(repo, "README.md"), "Fixture\n");
    ok(fx, "git init -q -b main && git add README.md && git commit -qm seed");
    delete fx.env.PARAX_PROJECT_SLUG;
    const slug = ok(fx, 'bun "$PARAX_ROOT/bin/parax-slug.ts"').trim();
    fx.env.SLUG = slug;
    fx.env.PARAX_PROJECT_SLUG = slug;
    const project = join(state, "projects", slug);
    mkdirSync(project, {recursive: true});
    fx.plan = seedPlan(project, "fixture--main-plan-20260910-000000.md", BASE_PLAN);
    fx.otherPlan = seedPlan(project, "fixture--main-plan-20260910-000001.md", BASE_PLAN.replace("checkout", "profile"));
    fx.design = join(project, "designs", "checkout-20260910");
    mkdirSync(fx.design, {recursive: true});
    for (const label of ["A", "B", "C"]) {
        writeFileSync(join(fx.design, `variant-${label}.png`), PNG);
    }
    fx.env.PLAN_FILE = fx.plan;
    fx.env._DESIGN_DIR = fx.design;
    fx.env._DESIGN_IMAGES = ["A", "B", "C"].map((label) => join(fx.design, `variant-${label}.png`)).join(",");
    return fx;
}

/**
 * 按主 Skill 创建唯一业务修订
 * @param fx 夹具
 */
function prepare(fx: Fixture): string {
    const output = ok(fx, block(MAIN, "parax-plan.ts prepare-revision"));
    const path = marker(output, "PLAN_TEMP");
    fx.env.PLAN_TEMP = path;
    const reader = block(MAIN, 'parax-plan.ts read-revision "$PLAN_TEMP"')
        .replace('"<exact PLAN_TEMP path returned by prepare-revision>"', '"$PLAN_TEMP"');
    ok(fx, reader);
    return path;
}

/**
 * 将语义输入交给正文中的批准接口并回读实际选择
 * @param fx 夹具
 * @param label 用户确认的方案标签
 * @param direction 用户确认的设计方向
 */
function approve(fx: Fixture, label: string, direction: string) {
    const approval = marker(ok(fx, block(DESIGN, "DESIGN_APPROVAL_INPUT=$(")), "DESIGN_APPROVAL_INPUT");
    expect(approval.endsWith(".json")).toBe(true);
    expect(existsSync(approval)).toBe(true);
    writeFileSync(approval, JSON.stringify({approved_variant: label, feedback: "Keep inline validation", screen: "Checkout"}));
    const saved = ok(fx, block(DESIGN, "parax-design.ts approval write"), {DESIGN_APPROVAL_INPUT: approval});
    const approved = JSON.parse(saved.trim().split("\n").at(-1)!);
    expect(approved).toMatchObject(JSON.parse(readFileSync(approval, "utf8")));
    expect(DESIGN).toContain("Only then remove `DESIGN_APPROVAL_INPUT`");
    rmSync(approval);
    return {screen: approved.screen, path: join(fx.design, `variant-${approved.approved_variant}.png`), direction, notes: approved.feedback};
}

/**
 * 将最终采用的完整列表写入工作稿并核对快照
 * @param fx 隔离夹具
 * @param mockups 本轮确认的最终图片列表
 */
function merge(fx: Fixture, mockups: ReturnType<typeof approve>[]): void {
    const input = marker(ok(fx, block(SECTION, "APPROVED_MOCKUPS_INPUT=$(")), "APPROVED_MOCKUPS_INPUT");
    writeFileSync(input, JSON.stringify({mockups}));
    const result = ok(fx, block(SECTION, "parax-plan.ts replace-mockups"), {APPROVED_MOCKUPS_INPUT: input});
    const snapshot = JSON.parse(result.trim().split("\n").at(-1)!);
    expect(snapshot.approvedMockups).toEqual(JSON.parse(readFileSync(input, "utf8")).mockups);
    ok(fx, block(SECTION, 'rm -f -- "$APPROVED_MOCKUPS_INPUT"'), {APPROVED_MOCKUPS_INPUT: input});
    expect(existsSync(input)).toBe(false);
}

/**
 * 原样执行正式 Plan 发布块
 * @param fx 夹具
 */
function publish(fx: Fixture): void {
    ok(fx, block(SECTION.slice(0, SECTION.indexOf("### Publish Independent Phase Tasks")), "parax-plan.ts publish-revision"));
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("plan-design-review executable production prose", () => {
    test("no-UI exit deletes only the unpublished business revision and its original", () => {
        const fx = fixture();
        const staged = prepare(fx);
        const original = `${staged}.original`;
        expect(readFileSync(original, "utf8")).toBe(BASE_PLAN);
        ok(fx, block(MAIN, 'rm -f -- "$PLAN_TEMP"'));
        expect(existsSync(staged)).toBe(false);
        expect(existsSync(original)).toBe(false);
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
    });

    test.each([false, true])("no-UI reference removal publishes only the Plan and preserves the PNG (broken history: %s)", (brokenHistory) => {
        const fx = fixture();
        const original = approve(fx, "A", "Original");
        const backend = BASE_PLAN.replace("Complete checkout states.", "Remove the checkout screen and its Plan reference; only internal logging remains.")
            .replace("Preserve keyboard navigation.", "Keep log fields stable.");
        seedPlan(planProject(fx.env, fx.plan), fx.plan, replaceApprovedMockups(backend, {mockups: [original]}));
        const project = planProject(fx.env, fx.plan);
        if (brokenHistory) {
            seedReviews(project, "other", ["invalid ledger"]);
        }
        prepare(fx);
        const history = run(fx, block(MAIN, "parax-review-log.ts read"));
        if (brokenHistory) {
            expect(history.status).not.toBe(0);
            expect(history.stderr).toContain("invalid JSON");
            const audit = MAIN.split("Read prior review evidence:")[1]!.split("### UI Scope Gate")[0]!;
            expect(audit).toMatch(/strict read error[^.]*diagnostic[^.]*history unavailable/i);
            expect(audit).toMatch(/Stop unless[^.]*standalone no-UI exit[^.]*formal snapshot[^.]*repository evidence[^.]*confirmed decisions/);
        } else {
            expect(history.status).toBe(0);
            expect(JSON.parse(history.stdout.split("---HEAD---")[0]!)).toEqual([]);
        }
        const before = readdirSync(project).sort();
        const countSql = `SELECT (SELECT count(*) FROM parax_phase_tasks) AS tasks,
            (SELECT count(*) FROM parax_reviews WHERE branch = 'main') AS reviews`;
        const counts = projectRows(project, countSql);
        const approval = readDesignApproval(fx.design);
        merge(fx, []);
        publish(fx);
        expect(projectRows(project, countSql)).toEqual(counts);
        const snapshot = JSON.parse(ok(fx, 'bun "$PARAX_ROOT/bin/parax-plan.ts" read-published "$PLAN_FILE"'));
        expect(snapshot.approvedMockups).toEqual([]);
        expect(snapshot.body).toBe(backend);
        expect(readFileSync(original.path)).toEqual(PNG);
        expect(readDesignApproval(fx.design)).toEqual(approval);
        expect(readdirSync(project).sort()).toEqual(before);
        if (brokenHistory) {
            expect(reviewDetails(project, "other")).toBe("invalid ledger\n");
        }
        expect(existsSync(join(fx.repo, "TODOS.md"))).toBe(false);
        const publication = SECTION.split("### Publish the Business Plan")[1]!.split("### Publish Independent Phase Tasks")[0]!;
        expect(publication).toMatch(/no-UI.*UI Scope Gate.*stop before phase tasks/s);
    });

    test("allocates separate directories for a suffixed screen and another screen's extra group", () => {
        const fx = fixture();
        const command = block(MAIN, "DESIGN_DIR: %s");
        const date = ok(fx, "date +%Y%m%d").trim();
        const previous = join(dirname(fx.design), `checkout-3-${date}`);
        mkdirSync(previous);
        writeFileSync(join(previous, "variant-A.png"), PNG);
        for (const [screen, number, reserved, known, expected] of [
            ["checkout", "1", "checkout-2", "", "checkout"],
            ["checkout", "2", "checkout checkout-2", "", "checkout-4"],
            ["checkout-2", "1", "checkout checkout-4", "", "checkout-2"],
            ["checkout", "2", "checkout-2", "checkout-4", "checkout-4"],
        ] as const) {
            const script = command.replace("<screen-name>", screen).replace("<group-number>", number)
                .replace("<space-separated reserved group names>", reserved).replace("<known-same-day-group-or-empty>", known);
            const directory = join(dirname(fx.design), `${expected}-${date}`);
            expect(ok(fx, script).trim()).toBe(`DESIGN_DIR: ${directory}`);
            expect(existsSync(directory)).toBe(true);
        }
        expect(readFileSync(join(previous, "variant-A.png"))).toEqual(PNG);
    });

    test("allocation errors return nonzero without printing an output path", () => {
        const fx = fixture();
        const group = block(MAIN, "DESIGN_DIR: %s").replace("<screen-name>", "checkout")
            .replace("<group-number>", "1").replace("<space-separated reserved group names>", "").replace("<known-same-day-group-or-empty>", "");
        const input = block(SECTION, "APPROVED_MOCKUPS_INPUT=$(");
        for (const result of [run(fx, group, {SLUG: ""}), run(fx, group, {PARAX_STATE_ROOT: join(fx.repo, "README.md")}),
            run(fx, input, {PARAX_STATE_ROOT: join(fx.repo, "README.md")})]) {
            expect(result.status).not.toBe(0);
            expect(result.stdout).toBe("");
        }
        const failed = run(fx, `bun() { return 23; }\n${input}`);
        expect(failed.status).toBe(23);
        expect(failed.stdout).toBe("");
    });

    test("accepted fields update the same revision while preserving unrelated Plan content", () => {
        const findingFlow = SECTION.slice(SECTION.indexOf("### Finding Decisions"), SECTION.indexOf("### Pass 1:"));
        const examples = [...findingFlow.matchAll(/```json\n([\s\S]*?)```/g)];
        expect(examples).toHaveLength(1);
        const input = JSON.parse(examples[0]![1]!);
        expect(input).toEqual({recommendedApproach: expect.stringMatching(/\S+/), successCriteria: expect.stringMatching(/\S+/)});
        input.recommendedApproach = "Don't hide loading, empty, error, success, or partial states.";
        input.successCriteria = "Verify visible feedback for all five interaction states.";
        const fx = fixture();
        const staged = prepare(fx);
        const update = block(SECTION, 'update-base "$PLAN_TEMP"').replace(
            "<exact closed JSON object with changed fields and their complete bodies>",
            JSON.stringify(input),
        );
        const snapshot = JSON.parse(ok(fx, update).trim().split("\n").at(-1)!);
        expect(snapshot.planBase.sections).toMatchObject(input);
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
        expect(readFileSync(staged, "utf8")).toContain("Preserve keyboard navigation.");
        publish(fx);
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toContain("Don't hide loading, empty, error, success, or partial states.");
        expect(extractImplementationTasks(planBody(planProject(fx.env, fx.plan), fx.plan))).toEqual(extractImplementationTasks(BASE_PLAN));
    });

    test("a sections-wrapped base update is rejected without changing either Plan", () => {
        const fx = fixture();
        const staged = prepare(fx);
        const before = readFileSync(staged, "utf8");
        const update = block(SECTION, 'update-base "$PLAN_TEMP"').replace(
            "<exact closed JSON object with changed fields and their complete bodies>",
            JSON.stringify({sections: {
                recommendedApproach: "Preserve entered values after a failed save.",
                successCriteria: "Retry submits the retained values.",
            }}),
        );
        const result = run(fx, update);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("INVALID_PLAN_BASE_UPDATE: expected only");
        expect(result.stdout).toBe("");
        expect(readFileSync(staged, "utf8")).toBe(before);
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
    });

    test.each([["A", "Original"], ["B", "Bold"], ["C", "Calm"]])("direct confirmed %s feedback uses strict approval and four-column mockup publication", (label, direction) => {
        const fx = fixture();
        prepare(fx);
        const other = planBody(planProject(fx.env, fx.plan), fx.otherPlan);
        merge(fx, [approve(fx, label, direction)]);
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
        publish(fx);
        expect(parsePlan(planBody(planProject(fx.env, fx.plan), fx.plan)).approvedMockups).toEqual([
            {screen: "Checkout", path: join(fx.design, `variant-${label}.png`), direction, notes: "Keep inline validation"},
        ]);
        expect(planBody(planProject(fx.env, fx.plan), fx.otherPlan)).toBe(other);
        expect(Object.keys(readDesignApproval(fx.design)).sort()).toEqual([
            "approved_variant", "branch", "date", "feedback", "screen",
        ]);
    });

    test("publishes the final group choice as the original screen's only row", () => {
        const fx = fixture();
        prepare(fx);
        const first = approve(fx, "A", "Compact payment form");
        fx.design = fx.design.replace("checkout-", "checkout-2-");
        mkdirSync(fx.design);
        writeFileSync(join(fx.design, "variant-C.png"), PNG);
        fx.env._DESIGN_DIR = fx.design;
        const chosen = approve(fx, "C", "Spacious payment form");
        merge(fx, [chosen]);
        publish(fx);
        const snapshot = JSON.parse(ok(fx, 'bun "$PARAX_ROOT/bin/parax-plan.ts" read-published "$PLAN_FILE"'));
        expect(snapshot.approvedMockups).toEqual([chosen]);
        expect(readFileSync(chosen.path)).toEqual(PNG);
        expect(existsSync(first.path)).toBe(true);
    });

    test("invalid mockup input stops before formal Plan publication", () => {
        const fx = fixture();
        prepare(fx);
        const input = join(fx.inputDir, "invalid.json");
        writeFileSync(input, JSON.stringify({mockups: [{screen: "Checkout", path: "../relative.png", direction: "Bold", notes: "Keep errors"}]}));
        const result = run(fx, block(SECTION, "parax-plan.ts replace-mockups"), {APPROVED_MOCKUPS_INPUT: input});
        expect(result.status).not.toBe(0);
        expect(existsSync(input)).toBe(true);
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
    });

    test("publishes zero tasks and the report while the root TODO awaits permission, then saves it", () => {
        const fx = fixture();
        const input = join(fx.inputDir, "deferred.json");
        const proposal = {component: "Checkout", title: "Specify receipt layout", what: "Document printable receipts", why: "Support printed copies", context: basename(fx.plan), effort: "S", priority: "P3", sourceKey: `plan-design-review:${basename(fx.plan)}:receipt`};
        writeFileSync(input, JSON.stringify(proposal));
        prepare(fx);
        const tasksInput = marker(ok(fx, block(SECTION, "IMPLEMENTATION_TASKS_INPUT=$(")), "IMPLEMENTATION_TASKS_INPUT");
        writeFileSync(tasksInput, JSON.stringify({tasks: [], placeholder: "No new tasks from plan-design-review."}));
        ok(fx, block(SECTION, "parax-plan.ts replace-tasks"), {IMPLEMENTATION_TASKS_INPUT: tasksInput});
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
        publish(fx);
        const publishedPlan = planBody(planProject(fx.env, fx.plan), fx.plan);
        const publishedTasks = {tasks: [], placeholder: "No new tasks from plan-design-review."};
        expect(extractImplementationTasks(publishedPlan)).toEqual(publishedTasks);
        const tasks = ok(fx, block(SECTION, "PHASE_TASKS_PUBLISHED=$(bun"), {IMPLEMENTATION_TASKS_INPUT: tasksInput});
        const taskPath = marker(tasks, "PHASE_TASKS_PUBLISHED");
        const phase = JSON.parse(ok(fx, `bun "$PARAX_ROOT/bin/parax-phase-tasks.ts" read "${taskPath}"`)).metadata;
        expect(phase).toMatchObject({kind: "phase-complete", phase: "plan-design-review", plan: basename(fx.plan), task_count: 0});
        expect(phase.commit).toMatch(/^[a-f0-9]{40}$/);
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(publishedPlan);
        rmSync(tasksInput);
        const log = block(SECTION, 'write-plan-design-review "$PLAN_FILE"')
            .replace('"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N', '"initial_score":4,"overall_score":9,"unresolved":0,"decisions_made":2');
        const project = reviewProject(fx, ok(fx, log));
        const review = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
        expect(review.dashboard).toContain("score 4 → 9; 0 unresolved; 2 decisions");
        const retainedReport = readFileSync(review.reportPath, "utf8");
        const ledger = reviewDetails(project);
        const todo = join(fx.repo, "TODOS.md");
        expect(existsSync(todo)).toBe(false);
        const prepared = ok(fx, block(SECTION, 'parax-plan.ts prepare-revision "$PLAN_FILE"'), {REVIEW_REPORT_TEMP: review.reportPath});
        const reportRevision = marker(prepared, "PLAN_TEMP");
        ok(fx, block(SECTION, 'replace-review-report \\\n'), {REPORT_PLAN_TEMP: reportRevision, REVIEW_REPORT_TEMP: review.reportPath});
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(`${publishedPlan.trimEnd()}\n\n## PARAX REVIEW REPORT\n\n${retainedReport.trim()}\n`);
        expect(reviewDetails(project)).toBe(ledger);
        expect(existsSync(todo)).toBe(false);
        const receipt = JSON.parse(ok(fx, block(SECTION, 'parax-todos.ts add'), {TODO_INPUT: input}));
        expect(receipt).toMatchObject({state: "open", changed: true});
        expect(JSON.parse(ok(fx, 'bun "$PARAX_ROOT/bin/parax-todos.ts" check')).open[0]).toMatchObject({id: receipt.id, title: proposal.title});
        expect(reviewDetails(project)).toBe(ledger);
        expect(retainedReport).toContain("score: 4/10 → 9/10, 2 decisions");
        expect(retainedReport.trimEnd().endsWith("NO UNRESOLVED DECISIONS")).toBe(true);
        expect(existsSync(review.reportPath)).toBe(false);
        expect(extractImplementationTasks(planBody(planProject(fx.env, fx.plan), fx.plan))).toEqual(publishedTasks);
    });

    test("Decision failure preserves published evidence and permits the retained report to publish", () => {
        const fx = fixture();
        prepare(fx);
        publish(fx);
        const log = block(SECTION, 'write-plan-design-review "$PLAN_FILE"')
            .replace('"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N', '"initial_score":4,"overall_score":9,"unresolved":0,"decisions_made":2');
        const project = reviewProject(fx, ok(fx, log));
        const before = reviewDetails(project);
        const decision = run(fx, block(DESIGN.slice(DESIGN.indexOf("## Capture Decisions")), "parax-decision.ts write"), {
            DECISION_JSON: JSON.stringify({decision: "Keep the confirmed design", rationale: "User confirmation", alternatives_considered: "New layout", scope: "invalid", source: "user", confidence: 8}),
        });
        expect(decision.status).not.toBe(0);
        expect(decision.stderr).toContain("scope must be repo, branch, or issue");
        expect(JSON.parse(ok(fx, 'bun "$PARAX_ROOT/bin/parax-decision.ts" read-active'))).toEqual([]);
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
        expect(reviewDetails(project)).toBe(before);
        const review = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
        expect(review.dashboard).toContain("score 4 → 9");
        const retainedReport = readFileSync(review.reportPath, "utf8");
        const reportRevision = marker(ok(fx, block(SECTION, 'parax-plan.ts prepare-revision "$PLAN_FILE"'), {REVIEW_REPORT_TEMP: review.reportPath}), "PLAN_TEMP");
        ok(fx, block(SECTION, "replace-review-report"), {REPORT_PLAN_TEMP: reportRevision, REVIEW_REPORT_TEMP: review.reportPath});
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(`${BASE_PLAN.trimEnd()}\n\n## PARAX REVIEW REPORT\n\n${retainedReport.trim()}\n`);
        expect(retainedReport).toContain("score: 4/10 → 9/10");
        expect(reviewDetails(project)).toBe(before);
    });

    test("Learning rejects invalid capture without changing the published Plan", () => {
        const fx = fixture();
        const learning = block(SECTION, "parax-learning.ts log");
        expect(learning).toContain('"skill":"plan-design-review"');
        const result = run(fx, learning);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("learning: illegal type");
        expect(planBody(planProject(fx.env, fx.plan), fx.plan)).toBe(BASE_PLAN);
        expect(SECTION).toContain("skip this optional record");
    });

    test("accepted unavailable optional checks write the audit row through the public closed command", () => {
        const fx = fixture();
        const command = block(DESIGN, "write-design-outside-voices").replace("<clean|issues_found>", "clean").replace("<source>", "unavailable");
        ok(fx, command);
        const output = ok(fx, 'bun "$PARAX_ROOT/bin/parax-review-log.ts" read');
        expect(JSON.parse(output.split("---HEAD---")[0]!)).toEqual([
            expect.objectContaining({type: "design-outside-voices", status: "clean", source: "unavailable", plan: basename(fx.plan)}),
        ]);
    });

    test.each([
        [7, 0, "issues_open"], [8, 0, "clean"], [10, 1, "issues_open"], [0, 0, "issues_open"],
    ] as const)("score %i and unresolved %i derive %s without suppressing completed runs", (score, unresolved, status) => {
        const fx = fixture();
        const input = JSON.stringify({planDesignReview: {initial_score: 0, overall_score: score, unresolved, decisions_made: 2}});
        const command = 'printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" write-plan-design-review "$PLAN_FILE"';
        const first = JSON.parse(ok(fx, command, {INPUT: input}));
        const second = JSON.parse(ok(fx, command, {INPUT: input}));
        const commit = ok(fx, "git rev-parse --short HEAD").trim();
        for (const receipt of [first, second]) {
            expect(receipt.records).toEqual([{type: "plan-design-review", ts: expect.stringMatching(/\S+/), status,
                plan: basename(fx.plan), initial_score: 0, overall_score: score, unresolved, decisions_made: 2, commit}]);
        }
        expect(first.records[0].ts).not.toBe(second.records[0].ts);
        const openItem = "Choose the checkout error layout.";
        const render = block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"');
        const review = JSON.parse(ok(fx, unresolved ? render.replace("|| exit $?", '--unresolved "$OPEN_ITEM" || exit $?') : render,
            {OPEN_ITEM: openItem}));
        const report = readFileSync(review.reportPath, "utf8").trimEnd();
        expect(report.split("\n").at(-1)).toBe(unresolved ? `- ${openItem}` : "NO UNRESOLVED DECISIONS");
        expect(review.dashboard).toContain(`| Plan Design Review | 2 |`);
        expect(review.dashboard).toContain(`${status}; score 0 → ${score}; ${unresolved} unresolved; 2 decisions`);
    });

    test.each([
        {initial_score: -1}, {initial_score: 11}, {initial_score: 1.5}, {overall_score: "9"},
        {overall_score: 11}, {overall_score: null}, {unresolved: -1}, {decisions_made: 0.5},
        {status: "clean"}, {plan: "injected-plan-20260910-000000.md"}, {commit: "abcdef0"},
    ])("invalid score input %j leaves the existing ledger unchanged", (change) => {
        const fx = fixture();
        const input = {initial_score: 4, overall_score: 9, unresolved: 0, decisions_made: 2};
        const command = 'printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" write-plan-design-review "$PLAN_FILE"';
        const project = reviewProject(fx, ok(fx, command, {INPUT: JSON.stringify({planDesignReview: input})}));
        const before = reviewDetails(project);
        const result = run(fx, command, {INPUT: JSON.stringify({planDesignReview: {...input, ...change}})});
        expect(result.status).not.toBe(0);
        expect(reviewDetails(project)).toBe(before);
    });

    test.each(["write-plan-design-review", "write-design-outside-voices"])("%s rejects malformed closed inputs and preserves invalid artifacts", (command) => {
        const fx = fixture();
        const key = command === "write-plan-design-review" ? "planDesignReview" : "designOutsideVoices";
        const value: Record<string, unknown> = key === "planDesignReview"
            ? {initial_score: 4, overall_score: 9, unresolved: 0, decisions_made: 2}
            : {status: "clean", source: "unavailable"};
        const script = `printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" ${command} "$PLAN_FILE"`;
        const good = JSON.stringify({[key]: value});
        const project = reviewProject(fx, ok(fx, script, {INPUT: good}));
        const ledger = reviewDetails(project);
        const invalid = ["not-json", "null", "[]", "{}", JSON.stringify({[key]: null}),
            JSON.stringify({[key]: value, extra: true}), JSON.stringify({[key]: {...value, extra: true}})];
        for (const field of Object.keys(value)) {
            invalid.push(JSON.stringify({[key]: Object.fromEntries(Object.entries(value).filter(([name]) => name !== field))}));
        }
        if (key === "designOutsideVoices") {
            for (const change of [{status: "issues_open"}, {source: "codex"}, {status: null}, {source: 1}]) {
                invalid.push(JSON.stringify({[key]: {...value, ...change}}));
            }
        }
        for (const input of invalid) {
            const result = run(fx, script, {INPUT: input});
            expect(result.status, input).toBe(1);
            expect(result.stderr).not.toBe("");
        }
        expect(reviewDetails(project)).toBe(ledger);
        projectRows(project, "UPDATE parax_plans SET title = ''");
        expect(run(fx, script, {INPUT: good}).status).toBe(1);
        expect(reviewDetails(project)).toBe(ledger);
        seedPlan(project, fx.plan, BASE_PLAN);
        projectRows(project, "UPDATE parax_reviews SET details_json = 'invalid ledger'");
        expect(run(fx, script, {INPUT: good}).status).toBe(1);
        expect(reviewDetails(project)).toBe("invalid ledger\n");
    });

    test("a clean design score preserves other review decisions and exact Plan filtering", () => {
        const fx = fixture();
        const design = 'printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" write-plan-design-review "$PLAN_FILE"';
        const project = reviewProject(fx, ok(fx, design, {INPUT: JSON.stringify({planDesignReview: {initial_score: 2, overall_score: 7, unresolved: 5, decisions_made: 1}})}));
        ok(fx, design, {INPUT: JSON.stringify({planDesignReview: {initial_score: 7, overall_score: 9, unresolved: 0, decisions_made: 3}})});
        ok(fx, design, {PLAN_FILE: fx.otherPlan, INPUT: JSON.stringify({planDesignReview: {initial_score: 1, overall_score: 3, unresolved: 8, decisions_made: 0}})});
        ok(fx, 'printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" write-plan-review "$PLAN_FILE"', {
            INPUT: JSON.stringify({planReview: {unresolved: 2, critical_gaps: 0, issues_found: 2, mode: "HOLD_SCOPE", scope_proposed: 0, scope_accepted: 0, scope_deferred: 0}, outsideVoice: null}),
        });
        ok(fx, 'printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" write', {
            INPUT: JSON.stringify({type: "plan-eng-review", plan: basename(fx.plan), status: "issues_open", unresolved: 1, critical_gaps: 0, issues_found: 1, mode: "FULL_REVIEW"}),
        });
        const output = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
        expect(output.dashboard).toContain("| Plan Design Review | 2 |");
        expect(output.dashboard).toContain("clean; score 7 → 9; 0 unresolved; 3 decisions");
        const report = readFileSync(output.reportPath, "utf8");
        expect(report).toContain("score: 7/10 → 9/10, 3 decisions");
        expect(report.trimEnd()).toEndWith("+ 3 unresolved from prior reviews");
        projectRows(project, `UPDATE parax_reviews SET details_json = json_set(details_json, '$.ts', '2020-01-01T00:00:00.000Z')
            WHERE branch = 'main' AND kind = 'plan-design-review' AND json_extract(details_json, '$.plan') = ?`, basename(fx.plan));
        const expired = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
        expect(expired.dashboard).toContain("| Plan Design Review | 0 | — | not run |");
        expect(readFileSync(expired.reportPath, "utf8").trimEnd()).toEndWith("+ 3 unresolved from prior reviews");
    });

    test("design audit is excluded from Dashboard and Report", () => {
        const fx = fixture();
        const command = block(DESIGN, "write-design-outside-voices").replace("<clean|issues_found>", "issues_found").replace("<source>", "codex-only");
        const written = JSON.parse(ok(fx, command));
        expect(written.records).toEqual([{type: "design-outside-voices", ts: expect.stringMatching(/\S+/),
            status: "issues_found", source: "codex-only", plan: basename(fx.plan), commit: ok(fx, "git rev-parse --short HEAD").trim()}]);
        const review = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
        expect(review.dashboard).toContain("| Plan Design Review | 0 | — | not run |");
        expect(review.dashboard).not.toContain("codex-only");
        const report = readFileSync(review.reportPath, "utf8");
        expect(report).not.toContain("codex-only");
        expect(report).not.toContain("design-outside-voices");
        expect(report).toContain("eng review required");
        expect(report.trimEnd().endsWith("NO UNRESOLVED DECISIONS")).toBe(true);
    });

    test("rerender command replaces comparison HTML without publishing a Board", () => {
        const fx = fixture();
        const command = block(DESIGN, "parax-design.ts board reload").split('bun "${PARAX_ROOT}/bin/parax-design.ts" board reload')[0]!;
        const path = join(fx.design, "design-board.html");
        writeFileSync(path, "<main>Previous comparison</main>");
        const labels = ["A", "B", "C"];
        for (const label of labels) {
            writeFileSync(join(fx.design, `variant-${label}.png`), Buffer.concat([PNG, Buffer.from(label)]));
        }
        const result = run(fx, command);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).not.toContain("BOARD_PUBLISHED");
        const html = readFileSync(path, "utf8");
        expect(html).not.toContain("Previous comparison");
        const cards = [...html.matchAll(/<article class="variant" data-variant="([A-H])">[\s\S]*?<img src="data:image\/png;base64,([^"]+)"/g)];
        expect(cards.map(([, label, image]) => [label, image])).toEqual(labels.map(label =>
            [label, readFileSync(join(fx.design, `variant-${label}.png`), "base64")]));
    });
});
