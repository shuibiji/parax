/**
 * @fileoverview 从设计评审正文提取命令并验证真实产物发布链
 */
import {afterEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {extractApprovedMockups, extractImplementationTasks} from "../lib/plan-artifact.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import {designCodexCapture} from "./helpers/design-e2e-stage.ts";

const ROOT = join(import.meta.dir, "..");
const MAIN = readFileSync(join(ROOT, "skills/plan-design-review/SKILL.md.tmpl"), "utf8");
const SECTION = renderTemplate(readFileSync(join(ROOT, "skills/plan-design-review/sections/review-sections.md.tmpl"), "utf8"), "plan-design-review");
const DESIGN = renderTemplate(MAIN, "plan-design-review");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");
const BASE_PLAN = "# Plan\n\n## Problem Statement\nComplete checkout states.\n\n## Constraints\nPreserve keyboard navigation.\n\n## Implementation Tasks\n_No new tasks from plan-eng-review._\n";
const roots: string[] = [];

interface Fixture {
    root: string;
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
 * @param marker 块内命令标记
 */
function block(text: string, marker: string): string {
    const found = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!).filter((value) => value.includes(marker));
    expect(found, `expected one production block for ${marker}`).toHaveLength(1);
    return found[0]!;
}

/**
 * 在隔离仓库运行抽取命令
 * @param fx 夹具
 * @param script 原始命令
 * @param env 当前步骤保留的变量
 */
function run(fx: Fixture, script: string, env: Record<string, string> = {}) {
    if (!roots.includes(fx.root) || !existsSync(fx.repo)) {
        throw new Error("Command fixture must use its existing isolated repository");
    }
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
        root, repo, plan: "", otherPlan: "", design: "", inputDir,
        env: {...process.env, HOME: home, PARAX_STATE_ROOT: state, TMPDIR: temp, PARAX_ROOT: ROOT,
            GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
            GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.test"},
    };
    writeFileSync(join(repo, "README.md"), "Fixture\n");
    ok(fx, "git init -q -b main && git add README.md && git commit -qm seed");
    const slug = ok(fx, 'bun "$PARAX_ROOT/bin/parax-slug.ts"').trim();
    fx.env.SLUG = slug;
    const project = join(state, "projects", slug);
    mkdirSync(project, {recursive: true});
    fx.plan = join(project, "fixture-main-plan-20260910-000000.md");
    fx.otherPlan = join(project, "fixture-main-plan-20260910-000001.md");
    fx.design = join(project, "designs", "checkout-20260910");
    mkdirSync(fx.design, {recursive: true});
    writeFileSync(fx.plan, BASE_PLAN);
    writeFileSync(fx.otherPlan, BASE_PLAN.replace("checkout", "profile"));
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
    const reader = block(MAIN, 'PLAN_SNAPSHOT=$(bun').replace('"<exact PLAN_TEMP path returned by prepare-revision>"', '"$PLAN_TEMP"');
    ok(fx, reader);
    return path;
}

/**
 * 将语义输入交给正文中的批准和 Mockups 写入命令
 * @param fx 夹具
 * @param label 用户确认的方案标签
 * @param direction 用户确认的设计方向
 */
function approve(fx: Fixture, label: string, direction: string): void {
    const approval = marker(ok(fx, block(DESIGN, "design-approval.XXXXXXXX.json")), "DESIGN_APPROVAL_INPUT");
    writeFileSync(approval, JSON.stringify({approved_variant: label, feedback: "Keep inline validation", screen: "Checkout"}));
    const saved = ok(fx, block(DESIGN, "parax-design.ts approval write"), {DESIGN_APPROVAL_INPUT: approval});
    expect(existsSync(approval)).toBe(true);
    const approved = JSON.parse(saved.trim().split("\n").at(-1)!);
    expect(approved).toMatchObject(JSON.parse(readFileSync(approval, "utf8")));
    expect(DESIGN).toContain("Only then remove `DESIGN_APPROVAL_INPUT`");
    rmSync(approval);
    expect(existsSync(approval)).toBe(false);
    const input = marker(ok(fx, block(SECTION, "approved-mockups.XXXXXXXX.json")), "APPROVED_MOCKUPS_INPUT");
    writeFileSync(input, JSON.stringify({mockups: [{
        screen: approved.screen,
        path: join(fx.design, `variant-${approved.approved_variant}.png`),
        direction,
        notes: approved.feedback,
    }]}));
    const result = ok(fx, block(SECTION, "parax-plan.ts replace-mockups"), {APPROVED_MOCKUPS_INPUT: input});
    expect(existsSync(input)).toBe(true);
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
    test("no-UI exit deletes only the unpublished business revision", () => {
        const fx = fixture();
        const staged = prepare(fx);
        ok(fx, block(MAIN, 'rm -f -- "$PLAN_TEMP"'));
        expect(existsSync(staged)).toBe(false);
        expect(readFileSync(fx.plan, "utf8")).toBe(BASE_PLAN);
    });

    test("accepted fields update the same revision while preserving unrelated Plan content", () => {
        const findingFlow = SECTION.slice(SECTION.indexOf("### Finding Decisions"), SECTION.indexOf("### Pass 1:"));
        const examples = [...findingFlow.matchAll(/```json\n([\s\S]*?)```/g)];
        expect(examples).toHaveLength(1);
        const input = JSON.parse(examples[0]![1]!);
        expect(Object.keys(input)).toEqual(["recommendedApproach", "successCriteria"]);
        input.recommendedApproach = "Show loading, empty, error, success, and partial states.";
        input.successCriteria = "Verify visible feedback for all five interaction states.";
        const fx = fixture();
        const staged = prepare(fx);
        const update = block(SECTION, 'update-base "$PLAN_TEMP"').replace(
            "<exact closed JSON object with changed fields and their complete bodies>",
            JSON.stringify(input),
        );
        const snapshot = JSON.parse(ok(fx, update).trim().split("\n").at(-1)!);
        expect(snapshot.planBase.sections).toMatchObject(input);
        expect(readFileSync(fx.plan, "utf8")).toBe(BASE_PLAN);
        expect(readFileSync(staged, "utf8")).toContain("Preserve keyboard navigation.");
        publish(fx);
        expect(readFileSync(fx.plan, "utf8")).toContain("Show loading, empty, error, success, and partial states.");
        expect(extractImplementationTasks(readFileSync(fx.plan, "utf8"))).toEqual(extractImplementationTasks(BASE_PLAN));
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
        expect(readFileSync(fx.plan, "utf8")).toBe(BASE_PLAN);
    });

    test.each([["A", "Original"], ["B", "Bold"], ["C", "Calm"]])("direct confirmed %s feedback uses strict approval and four-column mockup publication", (label, direction) => {
        const fx = fixture();
        prepare(fx);
        const other = readFileSync(fx.otherPlan, "utf8");
        approve(fx, label, direction);
        expect(readFileSync(fx.plan, "utf8")).toBe(BASE_PLAN);
        publish(fx);
        expect(extractApprovedMockups(readFileSync(fx.plan, "utf8"))).toEqual([
            {screen: "Checkout", path: join(fx.design, `variant-${label}.png`), direction, notes: "Keep inline validation"},
        ]);
        expect(readFileSync(fx.otherPlan, "utf8")).toBe(other);
        expect(Object.keys(JSON.parse(readFileSync(join(fx.design, "approved.json"), "utf8")))).toEqual([
            "approved_variant", "feedback", "date", "screen", "branch",
        ]);
    });

    test("invalid mockup input stops before formal Plan publication", () => {
        const fx = fixture();
        prepare(fx);
        const input = join(fx.inputDir, "invalid.json");
        writeFileSync(input, JSON.stringify({mockups: [{screen: "Checkout", path: "relative.png", direction: "Bold", notes: "Keep errors"}]}));
        const result = run(fx, block(SECTION, "parax-plan.ts replace-mockups"), {APPROVED_MOCKUPS_INPUT: input});
        expect(result.status).not.toBe(0);
        expect(existsSync(input)).toBe(true);
        expect(readFileSync(fx.plan, "utf8")).toBe(BASE_PLAN);
    });

    test("zero tasks, frozen log and a single generated report complete the publication chain", () => {
        const fx = fixture();
        prepare(fx);
        const tasksInput = marker(ok(fx, block(SECTION, "implementation-tasks.XXXXXXXX.json")), "IMPLEMENTATION_TASKS_INPUT");
        writeFileSync(tasksInput, JSON.stringify({tasks: [], placeholder: "No new tasks from plan-design-review."}));
        ok(fx, block(SECTION, "parax-plan.ts replace-tasks"), {IMPLEMENTATION_TASKS_INPUT: tasksInput});
        expect(readFileSync(fx.plan, "utf8")).toBe(BASE_PLAN);
        publish(fx);
        const publishedPlan = readFileSync(fx.plan, "utf8");
        const publishedTasks = {tasks: [], placeholder: "No new tasks from plan-design-review."};
        expect(extractImplementationTasks(publishedPlan)).toEqual(publishedTasks);
        const tasks = ok(fx, block(SECTION, "PHASE_TASKS_PUBLISHED=$(bun"), {IMPLEMENTATION_TASKS_INPUT: tasksInput});
        const taskPath = marker(tasks, "PHASE_TASKS_PUBLISHED");
        const phase = JSON.parse(readFileSync(taskPath, "utf8"));
        expect(phase).toMatchObject({kind: "phase-complete", phase: "plan-design-review", plan: basename(fx.plan), task_count: 0});
        expect(phase.commit).toMatch(/^[a-f0-9]{40}$/);
        expect(readFileSync(fx.plan, "utf8")).toBe(publishedPlan);
        rmSync(tasksInput);
        const log = block(SECTION, 'write-plan-design-review "$PLAN_FILE"')
            .replace('"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N', '"initial_score":4,"overall_score":9,"unresolved":0,"decisions_made":2');
        const logged = JSON.parse(ok(fx, log));
        const review = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
        expect(review.dashboard).toContain("score 4 → 9; 0 unresolved; 2 decisions");
        expect(existsSync(review.reportPath)).toBe(true);
        const retainedReport = readFileSync(review.reportPath, "utf8");
        writeFileSync(logged.ledgerPath, "unreadable after rendering\n");
        expect(run(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')).status).not.toBe(0);
        const prepared = ok(fx, block(SECTION, 'parax-plan.ts prepare-revision "$PLAN_FILE"'), {REVIEW_REPORT_TEMP: review.reportPath});
        const reportRevision = marker(prepared, "PLAN_TEMP");
        ok(fx, block(SECTION, 'replace-review-report \\\n'), {REPORT_PLAN_TEMP: reportRevision, REVIEW_REPORT_TEMP: review.reportPath});
        expect(readFileSync(fx.plan, "utf8")).toBe(`${publishedPlan.trimEnd()}\n\n## PARAX REVIEW REPORT\n\n${retainedReport.trim()}\n`);
        expect(readFileSync(logged.ledgerPath, "utf8")).toBe("unreadable after rendering\n");
        expect(retainedReport).toContain("score: 4/10 → 9/10, 2 decisions");
        expect(retainedReport.trimEnd().endsWith("NO UNRESOLVED DECISIONS")).toBe(true);
        expect(existsSync(review.reportPath)).toBe(false);
        expect(extractImplementationTasks(readFileSync(fx.plan, "utf8"))).toEqual(publishedTasks);
    });

    test("Decision failure preserves published evidence and permits the retained report to publish", () => {
        const fx = fixture();
        prepare(fx);
        publish(fx);
        const log = block(SECTION, 'write-plan-design-review "$PLAN_FILE"')
            .replace('"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N', '"initial_score":4,"overall_score":9,"unresolved":0,"decisions_made":2');
        const logged = JSON.parse(ok(fx, log));
        const before = readFileSync(logged.ledgerPath, "utf8");
        const decision = run(fx, block(SECTION, "parax-decision.ts write"), {
            DECISION_JSON: JSON.stringify({decision: "Keep the confirmed design", rationale: "User confirmation", alternatives_considered: "New layout", scope: "invalid", source: "skill", confidence: 8}),
        });
        expect(decision.status).not.toBe(0);
        expect(decision.stderr).toContain("scope must be repo, branch, or issue");
        expect(JSON.parse(ok(fx, block(SECTION, "parax-decision.ts read-active")))).toEqual([]);
        expect(readFileSync(fx.plan, "utf8")).toBe(BASE_PLAN);
        expect(readFileSync(logged.ledgerPath, "utf8")).toBe(before);
        const review = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
        expect(review.dashboard).toContain("score 4 → 9");
        const retainedReport = readFileSync(review.reportPath, "utf8");
        const reportRevision = marker(ok(fx, block(SECTION, 'parax-plan.ts prepare-revision "$PLAN_FILE"'), {REVIEW_REPORT_TEMP: review.reportPath}), "PLAN_TEMP");
        ok(fx, block(SECTION, "replace-review-report"), {REPORT_PLAN_TEMP: reportRevision, REVIEW_REPORT_TEMP: review.reportPath});
        expect(readFileSync(fx.plan, "utf8")).toBe(`${BASE_PLAN.trimEnd()}\n\n## PARAX REVIEW REPORT\n\n${retainedReport.trim()}\n`);
        expect(retainedReport).toContain("score: 4/10 → 9/10");
        expect(readFileSync(logged.ledgerPath, "utf8")).toBe(before);
    });

    test("Learning rejects invalid capture without changing the published Plan", () => {
        const fx = fixture();
        const learning = block(SECTION, "parax-learning.ts log");
        expect(learning).toContain('"skill":"plan-design-review"');
        const result = run(fx, learning);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toMatch(/type/i);
        expect(readFileSync(fx.plan, "utf8")).toBe(BASE_PLAN);
        expect(SECTION).toContain("report the exact validation or ledger error and STOP");
    });

    test.each([0, 7])("independent Codex command retains isolated stderr through synthetic SDK dispatch at exit %s", async (exitCode) => {
        const fx = fixture();
        const bin = join(fx.root, "fake-codex-bin");
        const codexHome = join(fx.root, "fake-codex-home");
        mkdirSync(bin);
        mkdirSync(codexHome);
        writeFileSync(join(bin, "codex"), `#!/bin/sh
printf '%s\\n' 'Synthetic Codex output; no model was called.'
printf '%s\\n' 'Synthetic Codex stderr; no model was called.' >&2
exit ${exitCode}
`, {mode: 0o755});
        const capture = designCodexCapture({root: fx.root, logDir: join(fx.root, "logs")}, "stderr", {
            ...fx.env, CODEX_HOME: codexHome, PATH: `${bin}:${process.env.PATH ?? ""}`,
        });
        const captureEnv: Record<string, string> = capture.env;
        let childEnv = captureEnv;
        await expect(runAgentSdkTest({
            systemPrompt: "", userPrompt: "Capture SDK environment without calling a model.",
            workingDirectory: fx.repo, runtimeRoot: fx.root, env: capture.env, maxRetries: 0,
            /**
             * 在 SDK 交接处截取环境，不启动真实代理
             * @param request SDK 请求参数
             */
            queryProvider: (request) => {
                childEnv = request.options!.env as Record<string, string>;
                throw new Error("Synthetic SDK environment captured; no model was called");
            },
        })).rejects.toThrow("Synthetic SDK environment captured; no model was called");
        for (const key of ["HOME", "PARAX_STATE_ROOT", "TMPDIR", "CODEX_HOME", "PATH"]) {
            expect(childEnv[key]).toBe(captureEnv[key]);
        }
        const command = block(DESIGN, "TMPERR_DESIGN=$(mktemp");
        const checked = run({...fx, env: childEnv}, command + '\nCHECK_EXIT=$?\nprintf "TMPERR_DESIGN=%s\\n" "$TMPERR_DESIGN"\nexit "$CHECK_EXIT"', {
            DESIGN_CHECK_PROMPT: "Synthetic complete input; no model was called.",
        });
        expect(checked.status, checked.stderr).toBe(exitCode);
        const stderrPath = marker(checked.stdout, "TMPERR_DESIGN");
        expect(stderrPath).toStartWith(`${fx.env.TMPDIR}/parax-design-check.`);
        expect(readFileSync(stderrPath, "utf8")).toBe("Synthetic Codex stderr; no model was called.\n");
        expect(checked.stdout).toContain("Synthetic Codex output; no model was called.");
        expect(checked.stderr).toBe("");
        expect(capture.read()).toEqual([expect.objectContaining({
            args: ["exec", "Synthetic complete input; no model was called.", "-C", fx.repo, "-s", "read-only", "-c", 'model_reasoning_effort="high"'],
            exitCode,
        })]);
        const consumed = ok({...fx, env: childEnv}, 'cat "$TMPERR_DESIGN" && rm -f -- "$TMPERR_DESIGN"', {TMPERR_DESIGN: stderrPath});
        expect(consumed).toBe("Synthetic Codex stderr; no model was called.\n");
        expect(existsSync(stderrPath)).toBe(false);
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
        expect(first.records[0]).toMatchObject({type: "plan-design-review", status, plan: basename(fx.plan), initial_score: 0, overall_score: score, unresolved, decisions_made: 2});
        expect(Object.keys(first.records[0])).toEqual(["type", "ts", "status", "plan", "initial_score", "overall_score", "unresolved", "decisions_made", "commit"]);
        expect(first.records[0].commit).toBe(ok(fx, "git rev-parse --short HEAD").trim());
        expect(first.records[0].ts).not.toBe(second.records[0].ts);
        const review = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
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
        const written = JSON.parse(ok(fx, command, {INPUT: JSON.stringify({planDesignReview: input})}));
        const before = readFileSync(written.ledgerPath, "utf8");
        const result = run(fx, command, {INPUT: JSON.stringify({planDesignReview: {...input, ...change}})});
        expect(result.status).not.toBe(0);
        expect(readFileSync(written.ledgerPath, "utf8")).toBe(before);
    });

    test.each(["write-plan-design-review", "write-design-outside-voices"])("%s rejects malformed closed inputs and preserves invalid artifacts", (command) => {
        const fx = fixture();
        const key = command === "write-plan-design-review" ? "planDesignReview" : "designOutsideVoices";
        const value: Record<string, unknown> = key === "planDesignReview"
            ? {initial_score: 4, overall_score: 9, unresolved: 0, decisions_made: 2}
            : {status: "clean", source: "unavailable"};
        const script = `printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" ${command} "$PLAN_FILE"`;
        const good = JSON.stringify({[key]: value});
        const written = JSON.parse(ok(fx, script, {INPUT: good}));
        const ledger = readFileSync(written.ledgerPath, "utf8");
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
            expect(readFileSync(written.ledgerPath, "utf8")).toBe(ledger);
        }
        writeFileSync(fx.plan, "invalid Plan\n");
        expect(run(fx, script, {INPUT: good}).status).toBe(1);
        expect(readFileSync(written.ledgerPath, "utf8")).toBe(ledger);
        writeFileSync(fx.plan, BASE_PLAN);
        writeFileSync(written.ledgerPath, "invalid ledger\n");
        expect(run(fx, script, {INPUT: good}).status).toBe(1);
        expect(readFileSync(written.ledgerPath, "utf8")).toBe("invalid ledger\n");
    });

    test("a clean design score preserves other review decisions and exact Plan filtering", () => {
        const fx = fixture();
        const design = 'printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" write-plan-design-review "$PLAN_FILE"';
        const first = JSON.parse(ok(fx, design, {INPUT: JSON.stringify({planDesignReview: {initial_score: 2, overall_score: 7, unresolved: 5, decisions_made: 1}})}));
        ok(fx, design, {INPUT: JSON.stringify({planDesignReview: {initial_score: 7, overall_score: 9, unresolved: 0, decisions_made: 3}})});
        ok(fx, design, {PLAN_FILE: fx.otherPlan, INPUT: JSON.stringify({planDesignReview: {initial_score: 1, overall_score: 3, unresolved: 8, decisions_made: 0}})});
        ok(fx, 'printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" write-plan-review "$PLAN_FILE"', {
            INPUT: JSON.stringify({planReview: {unresolved: 2, critical_gaps: 0, issues_found: 2, mode: "HOLD_SCOPE", scope_proposed: 0, scope_accepted: 0, scope_deferred: 0}, outsideVoice: null}),
        });
        ok(fx, 'printf %s "$INPUT" | bun "$PARAX_ROOT/bin/parax-review-log.ts" write', {
            INPUT: JSON.stringify({type: "plan-eng-review", plan: basename(fx.plan), status: "issues_found", unresolved: 1, critical_gaps: 0, issues_found: 1, design_review_run_id: "none", approved_mockup_run_ids: []}),
        });
        const output = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
        expect(output.dashboard).toContain("| Plan Design Review | 2 |");
        expect(output.dashboard).toContain("clean; score 7 → 9; 0 unresolved; 3 decisions");
        const report = readFileSync(output.reportPath, "utf8");
        expect(report).toContain("score: 7/10 → 9/10, 3 decisions");
        expect(report.trimEnd()).toEndWith("UNRESOLVED DECISIONS: 3");
        const rows = readFileSync(first.ledgerPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
        for (const row of rows) {
            if (row.type === "plan-design-review" && row.plan === basename(fx.plan)) {
                row.ts = "2020-01-01T00:00:00.000Z";
            }
        }
        writeFileSync(first.ledgerPath, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
        const expired = JSON.parse(ok(fx, block(SECTION, 'parax-review-log.ts render-report "$PLAN_FILE"')));
        expect(expired.dashboard).toContain("| Plan Design Review | 0 | — | not run |");
        expect(readFileSync(expired.reportPath, "utf8").trimEnd()).toEndWith("UNRESOLVED DECISIONS: 3");
    });

    test("design audit is excluded from Dashboard and Report", () => {
        const fx = fixture();
        const command = block(DESIGN, "write-design-outside-voices").replace("<clean|issues_found>", "issues_found").replace("<source>", "codex-only");
        const written = JSON.parse(ok(fx, command));
        expect(Object.keys(written.records[0])).toEqual(["type", "ts", "status", "source", "plan", "commit"]);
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
        const command = block(DESIGN, "parax-design.ts board reload").split("bun ${PARAX_ROOT}/bin/parax-design.ts board reload")[0]!;
        ok(fx, command);
        const html = readFileSync(join(fx.design, "design-board.html"), "utf8");
        expect(html).toContain("data:image/png;base64,");
        expect(html).toContain('data-variant="A"');
    });
});
