/**
 * @fileoverview 验证 Codex 正文的范围、门禁、账本和失败收尾命令
 */
import {claudeProductRoot} from "./helpers/autoplan-dual-voice.ts";
import {reviewDetails, projectRows, planBody} from "./helpers/artifact-handoff.ts";
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {publishExistingCase} from "./helpers/case-review-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const ENTRY = join(claudeProductRoot(), "skills/codex/SKILL.md");
const REVIEW = join(claudeProductRoot(), "skills/codex/sections/review-mode.md");
let home: string;
let repo: string;
let state: string;
let env: NodeJS.ProcessEnv;

/**
 * 提取生成正文中的命令
 * @param file 正文文件
 * @param heading 章节标题
 * @param index 本章节中的命令序号
 */
function block(file: string, heading: string, index = 0): string {
    const text = readFileSync(file, "utf8");
    const start = text.indexOf(`\n${heading}\n`);
    expect(start, heading).toBeGreaterThan(-1);
    const tail = text.slice(start + heading.length + 2);
    const end = tail.search(/^#{1,3} /m);
    const section = end < 0 ? tail : tail.slice(0, end);
    const commands = [...section.matchAll(/```bash\n([\s\S]*?)```/g)];
    expect(commands.length, heading).toBeGreaterThan(index);
    return commands[index]![1]!;
}

/**
 * 在隔离项目执行命令
 * @param args 命令参数
 * @param overrides 环境变量覆盖值
 * @param stdin 输入数据
 */
function run(args: string[], overrides: NodeJS.ProcessEnv = {}, stdin = "") {
    const result = Bun.spawnSync(args, {cwd: repo, env: {...env, ...overrides},
        stdin: Buffer.from(stdin), stdout: "pipe", stderr: "pipe"});
    return {code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
}

/**
 * 执行并确认 Git 命令成功
 * @param args Git 参数
 */
function git(...args: string[]): string {
    const result = run(["git", ...args]);
    expect(result.code, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 执行生成的固定命令
 * @param file 正文文件
 * @param heading 章节标题
 * @param overrides 环境变量覆盖值
 * @param index 命令序号
 */
function execute(file: string, heading: string, overrides: NodeJS.ProcessEnv = {}, index = 0) {
    return run(["bash", "-c", block(file, heading, index)], overrides);
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-codex-flow-"));
    repo = join(home, "repo's files");
    state = join(home, "state's files");
    mkdirSync(repo);
    const runtime = join(home, "runtime's files");
    symlinkSync(ROOT, runtime, process.platform === "win32" ? "junction" : "dir");
    env = {...process.env, HOME: home, TMPDIR: home, PARAX_ROOT: runtime,
        PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: "codex-flow", CODEX_HOME: join(home, ".codex"),
        CODEX_API_KEY: undefined, OPENAI_API_KEY: undefined,
        GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined,
        GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", REPO_ROOT: repo};
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    writeFileSync(join(repo, "tracked.txt"), "first\n");
    git("add", "tracked.txt");
    git("commit", "-qm", "seed");
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

describe("Codex generated Review commands", () => {
    for (const [text, status, code, gate, verified] of [
        ["[P2] Advisory", "ok", 0, "pass", true], ["P2: Advisory", "ok", 0, "pass", true],
        ["[P0] Stop", "ok", 0, "fail", true], ["P1: Stop", "ok", 0, "fail", true],
        ["No findings", "ok", 0, "fail", false], ["   ", "ok", 0, "fail", false],
        ["[P2] Partial", "failed", 0, "fail", false], ["[P2] Partial", "ok", 9, "fail", false],
        ["[P2] Partial", "timeout", -1, "fail", false],
    ] as const) {
        test(`${status}/${code}/${text} produces ${gate}`, () => {
            const resultFile = join(home, "result.json");
            writeFileSync(resultFile, JSON.stringify({agent_text: text, status, exit_code: code}));
            const result = execute(REVIEW, "### Gate and comparison", {RESULT_FILE: resultFile});
            expect(result.code, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout)).toEqual({gate, verified});
        });
    }

    test("custom base Review sends only the complete committed branch diff as data", () => {
        const base = git("rev-parse", "HEAD");
        writeFileSync(join(repo, "tracked.txt"), "committed marker\n");
        git("add", "tracked.txt");
        git("commit", "-qm", "change");
        writeFileSync(join(repo, "tracked.txt"), "uncommitted marker\n");
        const prompt = join(home, "prompt.txt");
        const focus = "Don't execute $(touch injected); inspect `literal` text";
        const result = execute(REVIEW, "### Custom Review", {CODEX_SCOPE: "base", CODEX_REF: base,
            CODEX_BOUNDARY: "BOUNDARY", CODEX_FOCUS: focus, PROMPT_FILE: prompt});
        expect(result.code, result.stderr).toBe(0);
        const text = readFileSync(prompt, "utf8");
        expect(text).toStartWith("BOUNDARY\n\n");
        expect(text).toContain(focus);
        expect(text.split("\n")).toContain("+committed marker");
        expect(text).not.toContain("uncommitted marker");
        expect(text).toContain("DIFF_START");
        expect(text).toEndWith("DIFF_END");
        expect(existsSync(join(repo, "injected"))).toBe(false);
    });

    test("custom uncommitted Review includes staged, unstaged, and untracked files", () => {
        writeFileSync(join(repo, "tracked.txt"), "staged marker\n");
        git("add", "tracked.txt");
        writeFileSync(join(repo, "tracked.txt"), "unstaged marker\n");
        writeFileSync(join(repo, "untracked's file.txt"), "untracked marker\n");
        const prompt = join(home, "prompt.txt");
        const result = execute(REVIEW, "### Custom Review", {CODEX_SCOPE: "uncommitted",
            CODEX_BOUNDARY: "BOUNDARY", CODEX_FOCUS: "scope", PROMPT_FILE: prompt});
        expect(result.code, result.stderr).toBe(0);
        const text = readFileSync(prompt, "utf8");
        for (const line of ["+staged marker", "-staged marker", "+unstaged marker", "+untracked marker"]) {
            expect(text.split("\n")).toContain(line);
        }
    });

    test("custom commit Review creates its staging directory and sends the complete selected commit", () => {
        const prompt = join(state, "tmp", "commit.txt");
        const content = "x".repeat(1_100_000) + "COMMIT_END";
        writeFileSync(join(repo, "tracked.txt"), content);
        git("add", "tracked.txt");
        git("commit", "-qm", "change");
        const commit = git("rev-parse", "HEAD");
        writeFileSync(join(repo, "tracked.txt"), "later change");
        git("commit", "-qam", "later");
        const result = execute(REVIEW, "### Custom Review", {CODEX_SCOPE: "commit", CODEX_REF: commit,
            CODEX_BOUNDARY: "BOUNDARY", CODEX_FOCUS: "scope", PROMPT_FILE: prompt});
        expect(result.code, result.stderr).toBe(0);
        const text = readFileSync(prompt, "utf8");
        expect(text).toContain(content);
        expect(text).not.toContain("later change");
    });

    test("custom commit Review sends only changes relative to the first parent of a clean merge", () => {
        git("switch", "-c", "topic");
        writeFileSync(join(repo, "topic.txt"), "topic marker\n");
        git("add", "topic.txt");
        git("commit", "-qm", "topic");
        git("switch", "main");
        writeFileSync(join(repo, "tracked.txt"), "main marker\n");
        git("commit", "-qam", "main");
        git("merge", "--no-ff", "-m", "merge topic", "topic");
        const prompt = join(home, "merge.txt");
        const result = execute(REVIEW, "### Custom Review", {CODEX_SCOPE: "commit", CODEX_REF: "HEAD",
            CODEX_BOUNDARY: "BOUNDARY", CODEX_FOCUS: "scope", PROMPT_FILE: prompt});
        expect(result.code, result.stderr).toBe(0);
        const text = readFileSync(prompt, "utf8");
        expect(text.split("\n")).toContain("+topic marker");
        expect(text).not.toContain("main marker");
    });

    test("an unreadable diff stops without publishing a prompt", () => {
        const prompt = join(home, "prompt.txt");
        const result = execute(REVIEW, "### Custom Review", {CODEX_SCOPE: "base", CODEX_REF: "missing-ref",
            CODEX_BOUNDARY: "BOUNDARY", CODEX_FOCUS: "scope", PROMPT_FILE: prompt});
        expect(result.code).not.toBe(0);
        expect(existsSync(prompt)).toBe(false);
    });
});

describe("Codex generated state commands", () => {
    test("the generated base branch command accepts an installation path with spaces", () => {
        const command = [...readFileSync(ENTRY, "utf8").matchAll(/```bash\n([\s\S]*?)```/g)]
            .map((match) => match[1]!).find((body) => body.includes("parax-base-branch.ts"));
        expect(command).toBeDefined();
        const bin = join(home, "local tools");
        mkdirSync(bin);
        symlinkSync(process.execPath, join(bin, "bun"));
        symlinkSync(Bun.which("git")!, join(bin, "git"));
        const result = run(["/bin/bash", "-c", command!], {PATH: bin});
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout).toContain("BASE_BRANCH: main");
    });

    test("model recovery returns only the selected model and migration", () => {
        mkdirSync(env.CODEX_HOME!);
        const file = join(env.CODEX_HOME!, "config.toml");
        const content = 'model = "old-model"\nunrelated = "not-output"\n[notice.model_migrations] # model replacements\n"old-model" = "new-model"\n[other]\nvalue = "not-output"\n';
        writeFileSync(file, content);
        const result = execute(ENTRY, "## Model rejection");
        expect(result.code, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({model: "old-model", replacement: "new-model"});
        expect(readFileSync(file, "utf8")).toBe(content);
        expect(existsSync(join(env.CODEX_HOME!, "auth.json"))).toBe(false);
    });

    test.each(['notice.model_migrations = { old = "new" }', 'notice.model_migrations.old = "new"'])("reads valid TOML migration: %s", (table) => {
        mkdirSync(env.CODEX_HOME!);
        writeFileSync(join(env.CODEX_HOME!, "config.toml"), `model = "old"\n${table}\n`);
        const result = execute(ENTRY, "## Model rejection", {HOME: undefined, CODEX_HOME: ` ${env.CODEX_HOME} `});
        expect(result.code, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({model: "old", replacement: "new"});
    });

    test.each(["CODEX_MODE", "CODEX_TIMEOUT_MS"])("missing %s leaves the learning ledger untouched", (missing) => {
        const result = execute(ENTRY, "### Actual timeout learning", {REVIEW_AGENT: "codex", CODEX_MODE: "review", CODEX_TIMEOUT_MS: "330000", [missing]: ""});
        expect(result.code).not.toBe(0);
        expect(existsSync(state)).toBe(false);
    });

    test("a timeout appends a writer-owned observed learning", () => {
        const result = execute(ENTRY, "### Actual timeout learning", {REVIEW_AGENT: "codex", CODEX_MODE: "review", CODEX_TIMEOUT_MS: "330000"});
        expect(result.code, result.stderr).toBe(0);
        const records = projectRows(join(state, "projects", "codex-flow"), "SELECT * FROM parax_learnings");
        expect(records).toHaveLength(1);
        expect(records[0]).toMatchObject({category: "operational", confidence: 8, source: "observed", skill_name: "codex", is_trusted: 0,
            insight: "codex timed out during review after 330000ms"});
        expect(records[0]!.created_at).toMatch(/\.\d{3}Z$/);
    });

    test("an unverified Review writes zero findings and strictly reads the branch record", () => {
        const input = JSON.stringify({type: "codex-review", status: "issues_found", gate: "fail", findings: 0, findings_fixed: 0, host: "codex", agent: "claude"});
        const script = block(ENTRY, "## Ledger and Plan report").replace("<one JSON object containing type, status, gate, findings, findings_fixed, host, agent>", input);
        const result = run(["bash", "-c", script]);
        expect(result.code, result.stderr).toBe(0);
        const project = join(state, "projects", "codex-flow");
        const record = JSON.parse(reviewDetails(project));
        const head = git("rev-parse", "--short", "HEAD");
        expect(record).toEqual({...JSON.parse(input), ts: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/), commit: head});
        const read = execute(ENTRY, "## Ledger and Plan report", {}, 1);
        expect(read.code, read.stderr).toBe(0);
        const [records, current] = read.stdout.trimEnd().split("\n---HEAD---\n");
        expect(JSON.parse(records!)).toEqual([record]);
        expect(current).toBe(head);
        projectRows(project, "UPDATE parax_reviews SET details_json = 'broken'");
        const broken = execute(ENTRY, "## Ledger and Plan report", {}, 1);
        expect(broken.code).not.toBe(0);
        expect(broken.stdout).toBe("");
    });
});

/**
 * 发布完整的最小计划并返回严格快照
 */
function publishPlan(): {planPath: string; body: string} {
    const input = {
        title: "Review this task", reviewerConcerns: null,
        problemStatement: "Review this task.", motivation: null, constraints: null,
        narrowestWedge: "Verify the current implementation.", nonGoals: null, premises: null,
        approachesConsidered: null, recommendedApproach: "Use a read-only consultation.",
        risksAndDrawbacks: null, dependencies: null, openQuestions: null, successCriteria: null,
        distributionPlan: null, nextSteps: null, independentReviewEvidence: null,
    };
    const result = run([process.execPath, join(ROOT, "bin/parax-plan.ts"), "publish"], {}, JSON.stringify(input));
    expect(result.code, result.stderr).toBe(0);
    const line = result.stdout.split("\n").find((item) => item.startsWith("PLAN_SNAPSHOT="));
    expect(line).toBeDefined();
    return JSON.parse(line!.slice("PLAN_SNAPSHOT=".length));
}

describe("Codex Plan publication", () => {
    test("selects no Plan or the exact strictly readable Plan without optional upstream nodes", () => {
        const selection = readFileSync(ENTRY, "utf8").match(/```bash\n(# PARAX_PLAN_DEFAULT_SELECTION_BEGIN[\s\S]*?)\n```/)![1]!;
        const empty = run(["bash", "-c", selection], {SLUG: "codex-flow", _BRANCH: "main"});
        expect(empty.code, empty.stderr).toBe(0);
        expect(empty.stdout).toBe("NO_PLAN\n");
        const snapshot = publishPlan();
        expect(basename(snapshot.planPath)).toMatch(/--main-plan-\d{8}-\d{6}\.md$/);
        expect(snapshot.planPath).toStartWith("parax-plan://codex-flow/");
        expect(snapshot.body).not.toContain("## Approved Mockups");
        const selected = run(["bash", "-c", selection], {SLUG: "codex-flow", _BRANCH: "main"});
        expect(selected.code, selected.stderr).toBe(0);
        expect(selected.stdout).toContain(`PLAN_SELECTED=${snapshot.planPath}`);
        const selectedSnapshot = JSON.parse(selected.stdout.trimEnd().split("\n").at(-1)!);
        expect(selectedSnapshot).toEqual(snapshot);
        expect(selectedSnapshot).toMatchObject({planBase: {title: "Review this task"}, failureModes: null,
            engFailureModes: null, implementationTasks: null, approvedMockups: []});
        projectRows(join(state, "projects", "codex-flow"), "UPDATE parax_plans SET title = ''");
        const broken = run(["bash", "-c", selection], {SLUG: "codex-flow", _BRANCH: "main"});
        expect(broken.code).not.toBe(0);
        expect(broken.stdout).not.toContain("PLAN_SELECTED=");
    });

    for (const withCase of [false, true]) {
        test(`publishes a unique final report with CASE link ${withCase ? "present" : "absent"}`, () => {
            const snapshot = publishPlan();
            const saved = withCase ? publishExistingCase(repo, env, snapshot.planPath) : null;
            const report = join(home, "report's body.md");
            /**
             * 发布一版报告并核对独立用例
             * @param finding 本轮评审意见
             */
            function publishReport(finding: string) {
                const body = [
                    "| Review | Trigger | Why | Runs | Status | Findings |",
                    "|---|---|---|---|---|---|",
                    `| Codex Review | /parax:codex | Independent advice | 1 | advisory | ${finding}; branch result |`,
                    ...(saved ? [`| Plan Case Review | /parax:plan-case-review | Business scenarios | 0 | NOT RUN | [${basename(saved.path)}](${saved.path}) |`] : []),
                    "", "**VERDICT:** eng review required", "", "NO UNRESOLVED DECISIONS", "",
                ].join("\n");
                writeFileSync(report, body);
                const values = {PLAN_FILE: snapshot.planPath, REPORT_TEMP: report};
                const prepared = execute(ENTRY, "### Publish the report to the selected Plan", values);
                expect(prepared.code, prepared.stderr).toBe(0);
                const revision = prepared.stdout.match(/^PLAN_TEMP=(.+)$/m)?.[1];
                expect(revision).toBeDefined();
                const result = execute(ENTRY, "### Publish the report to the selected Plan", {...values, PLAN_TEMP: revision!}, 1);
                expect(result.code, result.stderr).toBe(0);
                expect(result.stdout).toContain(`REVIEW_REPORT_PUBLISHED=${snapshot.planPath}`);
                expect(existsSync(report)).toBe(false);
                const read = run([process.execPath, join(ROOT, "bin/parax-plan.ts"), "read-published", snapshot.planPath]);
                expect(read.code, read.stderr).toBe(0);
                const current = JSON.parse(read.stdout);
                expect(current.planPath).toBe(snapshot.planPath);
                expect(current.body).toStartWith(snapshot.body.trimEnd());
                expect(current.body.match(/^## PARAX REVIEW REPORT$/gm)).toHaveLength(1);
                expect(current.body.match(/^## .+$/gm).at(-1)).toBe("## PARAX REVIEW REPORT");
                expect(current.body).not.toContain("## PARAX CASE REPORT");
                expect(current.body.trimEnd()).toEndWith("NO UNRESOLVED DECISIONS");
                expect(current.body).toContain(finding);
                if (finding === "Updated advice") {
                    expect(current.body).not.toContain("Initial advice");
                }
                if (saved) {
                    expect(current.body).toContain(`[${basename(saved.path)}](${saved.path})`);
                    expect(projectRows(join(state, "projects", "codex-flow"), "SELECT content FROM parax_cases")[0]!.content).toBe(saved.body);
                }
            }
            publishReport("Initial advice");
            publishReport("Updated advice");
        });
    }

    test("a rejected report preserves the published Plan and diagnostic inputs", () => {
        const snapshot = publishPlan();
        const report = join(home, "invalid-report.md");
        writeFileSync(report, "## Unexpected heading\nInvalid report\n");
        const values = {PLAN_FILE: snapshot.planPath, REPORT_TEMP: report};
        const prepared = execute(ENTRY, "### Publish the report to the selected Plan", values);
        expect(prepared.code, prepared.stderr).toBe(0);
        const revision = prepared.stdout.match(/^PLAN_TEMP=(.+)$/m)![1]!;
        const result = execute(ENTRY, "### Publish the report to the selected Plan", {...values, PLAN_TEMP: revision}, 1);
        expect(result.code).not.toBe(0);
        expect(result.stdout).not.toContain("REVIEW_REPORT_PUBLISHED=");
        expect(planBody(join(state, "projects", "codex-flow"), snapshot.planPath)).toBe(snapshot.body);
        expect(existsSync(report)).toBe(true);
        expect(existsSync(revision)).toBe(true);
    });
});


test("the generated mode detector passes the resolved baseline to the adapter", () => {
    git("branch", "release");
    writeFileSync(join(repo, "tracked.txt"), "main changes\n");
    git("add", "tracked.txt");
    git("commit", "-qm", "main changes");
    const command = "unset BASE_BRANCH\nBASE_BRANCH=release\n" + block(ENTRY, "## Step 1 — Pick the mode");
    const result = run(["bash", "-c", command]);
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({diff_exists: true, suggested_mode: "review"});
});


test("each generated invocation sends its selected prompt, scope and depth to the adapter", () => {
    const runtime = join(home, "capture");
    mkdirSync(join(runtime, "bin"), {recursive: true});
    writeFileSync(join(runtime, "bin/parax-agent.ts"), `console.log(JSON.stringify({args: process.argv.slice(2), input: await Bun.stdin.text()}));`);
    const boundary = readFileSync(ENTRY, "utf8").split("## The boundary (prepend to EVERY prompt)")[1]!
        .split("\n## ")[0]!.split("\n").filter((line) => line.startsWith("> ")).map((line) => line.slice(2)).join(" ");
    const consult = join(claudeProductRoot(), "skills/codex/sections/consult-mode.md");
    const challenge = join(claudeProductRoot(), "skills/codex/sections/challenge-mode.md");
    const id = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c";
    for (const [file, heading, index, args, suffix, tag] of [
        [REVIEW, "### Native scoped Review", 0, ["review"], ["--base", "main"], "native"],
        [REVIEW, "### Custom Review", 1, ["review"], [], "custom"],
        [challenge, "## Step 3 — Challenge mode", 0, ["run", "challenge"], [], "challenge"],
        [consult, "### Session continuity (consult only)", 0, ["consult"], [], "new"],
        [consult, "### Session continuity (consult only)", 1, ["consult"], ["--resume", id], "delta"],
    ] as const) {
        const prompt = join(home, tag + ".txt");
        const result = join(home, tag + ".json");
        let input = tag === "native" ? "" : `${boundary}\n\n${tag}`;
        if (tag === "custom") {
            const build = execute(REVIEW, "### Custom Review", {CODEX_SCOPE: "commit", CODEX_REF: "HEAD",
                CODEX_FOCUS: tag, CODEX_BOUNDARY: boundary, PROMPT_FILE: prompt});
            expect(build.code, build.stderr).toBe(0);
            input = readFileSync(prompt, "utf8");
            expect(input).toStartWith(boundary + "\n\nCustom focus: custom");
            expect(input).toContain("+first");
        } else {
            writeFileSync(prompt, tag === "native" ? "MUST_NOT_BE_SENT" : input);
        }
        for (const [depth, model] of [["", ""], ["", "selected"], ["xhigh", ""], ["xhigh", "selected"]] as const) {
            const call = execute(file, heading, {PARAX_ROOT: runtime, CODEX_SCOPE: "base", CODEX_REF: "main", REVIEW_AGENT: "codex",
                CODEX_EFFORT: depth, CODEX_MODEL: model, SESSION_ID: id, PROMPT_FILE: prompt, RESULT_FILE: result}, index);
            expect(call.code, call.stderr).toBe(0);
            const effort = depth ? ["xhigh"] : [];
            const tail = tag === "delta" ? [...suffix, ...effort] : [...effort, ...suffix];
            expect(JSON.parse(readFileSync(result, "utf8"))).toEqual({args: ["--host", "claude", ...args,
                "--agent", "codex", ...tail, ...(model ? ["--model", model] : [])], input});
        }
        expect(existsSync(state)).toBe(false);
    }
});


test("entry and Consult reject a relative state root before creating staging files", () => {
    const setup = [...readFileSync(ENTRY, "utf8").matchAll(/```bash\n([\s\S]*?)```/g)]
        .map((match) => match[1]!).find((body) => body.includes("printf 'REPO_ROOT:"));
    expect(setup).toBeDefined();
    const reader = block(join(claudeProductRoot(), "skills/codex/sections/consult-mode.md"), "## Step 4 — Consult mode");
    for (const command of [setup!, reader]) {
        const result = run(["bash", "-c", command], {PARAX_STATE_ROOT: "relative", CODEX_SAVE_SESSION: "1"});
        expect(result.code).toBe(1);
        expect(result.stderr).toContain("state root must be absolute");
        expect(existsSync(join(repo, "relative"))).toBe(false);
    }
});
