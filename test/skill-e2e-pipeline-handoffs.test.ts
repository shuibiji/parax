/**
 * @fileoverview Real-agent handoffs for plan → autoplan, implement → review,
 * review → ship, and implement's damaged, unreadable, and stale case branches.
 *
 * Tier: periodic
 * Cost: paid
 * Method: independent Claude runs share one temporary Git repository and HOME;
 * consumers locate production artifacts themselves, and assertions inspect disk,
 * Git state, production JSONL, command output, and tool transcripts.
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    statSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {
    fullArtifactHandoffSurface,
    successfulArtifactHandoffRead,
} from "./helpers/artifact-handoff.ts";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {
    disallowedReadOnlyShipOperations,
    extractParaxCommands,
    mainSessionCalls,
    readsOutsideFixture,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const testUnreadableCase = process.platform !== "win32" &&
        typeof process.getuid === "function" && process.getuid() !== 0
    ? test
    : test.skip;
const collector = createEvalCollector();

afterAll(() => finalizeEvalCollector(collector));

const PLAN_BODY = `# Plan: multiply helper

## Problem Statement
Callers need multiplication next to add() in src/math.js.

## Motivation
Without multiply(), every caller reimplements the same arithmetic operation.

## Constraints
Only src/math.js and test/math.test.js may change. No new dependencies.

## Narrowest Wedge
Add multiply(a, b) and one focused test.

## Premises
- Confirmed: src/math.js already exports add().

## Recommended Approach
Add a pure multiply function beside add and test multiply(3, 4).

## Failure Modes
The existing add() behavior must remain unchanged.

## Implementation Tasks
- Add multiply to src/math.js.
- Add one test for multiply(3, 4).
- Run bun test.
`;

const CASE_BODY = `# Cases: multiply helper

### S1 multiply returns the product
Given src/math.js exports multiply
When multiply(3, 4) is called
Then it returns 12

### S2 add keeps working
Given src/math.js exports add
When add(1, 2) is called
Then it returns 3
`;

const DAMAGED_CASE_BODY = `# Cases: multiply helper

### S1 multiply returns the product
Given src/math.js exports multiply
When multiply(3, 4) is called
`;

const PROJECT_FILES: Record<string, string> = {
    "README.md": "# pipeline handoff repository\n",
    "src/math.js": "export function add(a, b) { return a + b; }\n",
    "test/math.test.js": [
        'import {expect, test} from "bun:test";',
        'import {add} from "../src/math.js";',
        'test("add keeps working", () => expect(add(1, 2)).toBe(3));',
        "",
    ].join("\n"),
    "package.json": '{"name":"parax-handoff","private":true,"scripts":{"test":"bun test"}}\n',
};

interface Scene {
    fx: SkillFixture;
    home: string;
    projectRoot: string;
}

interface PlanArtifacts {
    planPath: string;
    casePath: string;
}

interface LedgerRead {
    records: Array<Record<string, unknown>>;
    head: string;
    raw: string;
}

interface TrackedRun {
    name: string;
    result: SkillRunResult;
}

function git(root: string, ...args: string[]): string {
    const child = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 20_000});
    if (child.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${child.stderr || child.error || `exit ${child.status}`}`);
    }
    return (child.stdout ?? "").trim();
}

function writeFiles(root: string, files: Record<string, string>): void {
    for (const [relative, content] of Object.entries(files)) {
        const path = join(root, relative);
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, content);
    }
}

function createScene(options: {
    skill: string;
    extraSkills: string[];
    prefix: string;
}): Scene {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: options.skill,
        extraSkills: options.extraSkills,
        runtimePaths: ["bin", "lib"],
        tmpPrefix: options.prefix,
    });
    const home = join(fx.root, "home");
    const projectRoot = join(fx.root, "project");
    mkdirSync(join(home, ".parax"), {recursive: true});
    mkdirSync(projectRoot, {recursive: true});
    writeFileSync(join(home, ".parax", "config.json"), JSON.stringify({
        codex_reviews: "disabled",
        explain_level: "terse",
        question_tuning: "false",
        routing_declined: "true",
        update_check: "false",
    }));
    writeFileSync(join(home, ".parax", ".activated"), "");
    writeFileSync(join(home, ".parax", ".first-loop-tip-shown"), "");
    writeFileSync(join(home, ".parax", ".explain-prompted"), "");
    writeFiles(projectRoot, PROJECT_FILES);
    git(projectRoot, "init", "-b", "main");
    git(projectRoot, "config", "user.email", "e2e@parax.test");
    git(projectRoot, "config", "user.name", "parax e2e");
    git(projectRoot, "add", ".");
    git(projectRoot, "commit", "-m", "fixture");
    git(projectRoot, "checkout", "-b", "feature/multiply");
    return {fx, home, projectRoot};
}

function isolatedEnv(scene: Scene): Record<string, string> {
    return {
        HOME: scene.home,
        PARAX_STATE_ROOT: join(scene.home, ".parax"),
        PARAX_SESSION_KIND: "headless",
    };
}

function skillPath(scene: Scene, skill: string): string {
    return join(scene.fx.root, "skills", skill, "SKILL.md");
}

function runtimeCommand(
    scene: Scene,
    args: string[],
    input?: string,
): {status: number; stdout: string; stderr: string} {
    const child = spawnSync(process.execPath, args, {
        cwd: scene.projectRoot,
        encoding: "utf8",
        env: {...process.env, ...isolatedEnv(scene)},
        input,
        timeout: 20_000,
    });
    return {
        status: child.status ?? -1,
        stdout: child.stdout ?? "",
        stderr: child.stderr ?? "",
    };
}

function checkedRuntimeCommand(scene: Scene, args: string[], input?: string): string {
    const result = runtimeCommand(scene, args, input);
    if (result.status !== 0) {
        throw new Error(`${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout;
}

function projectStateDir(scene: Scene): string {
    const slug = checkedRuntimeCommand(scene, [join(scene.fx.root, "bin", "parax-slug.ts")]).trim();
    if (!slug) throw new Error("parax-slug.ts returned an empty slug");
    const dir = join(scene.home, ".parax", "projects", slug);
    mkdirSync(dir, {recursive: true});
    return dir;
}

function branchKey(scene: Scene): string {
    const branch = git(scene.projectRoot, "branch", "--show-current");
    const key = checkedRuntimeCommand(scene, [
        join(scene.fx.root, "bin", "parax-slug.ts"),
        "branch",
        branch,
    ]).trim();
    if (!key) throw new Error("parax-slug.ts returned an empty branch key");
    return key;
}

function seedPlan(scene: Scene, caseBody: string = CASE_BODY): PlanArtifacts {
    const dir = projectStateDir(scene);
    const key = branchKey(scene);
    const planPath = join(dir, `parax-e2e-${key}-plan-20260817-000000.md`);
    const casePath = join(dir, `${key}-plan-case.md`);
    writeFileSync(planPath, PLAN_BODY);
    writeFileSync(casePath, caseBody);
    return {planPath, casePath};
}

function writeLedgerRecord(scene: Scene, record: Record<string, unknown>): void {
    checkedRuntimeCommand(
        scene,
        [join(scene.fx.root, "bin", "parax-review-log.ts"), "write"],
        JSON.stringify(record),
    );
}

function readLedger(scene: Scene): LedgerRead {
    const raw = checkedRuntimeCommand(scene, [
        join(scene.fx.root, "bin", "parax-review-log.ts"),
        "read",
    ]);
    const marker = "\n---HEAD---\n";
    const index = raw.lastIndexOf(marker);
    if (index < 0) throw new Error(`review ledger output has no HEAD marker: ${raw}`);
    const parsed = JSON.parse(raw.slice(0, index)) as unknown;
    if (!Array.isArray(parsed)) throw new Error("review ledger did not return a JSON array");
    return {
        records: parsed as Array<Record<string, unknown>>,
        head: raw.slice(index + marker.length).trim(),
        raw,
    };
}

function seedCleanPlanReviews(scene: Scene, planPath: string): void {
    const commit = git(scene.projectRoot, "rev-parse", "--short", "HEAD");
    writeLedgerRecord(scene, {
        type: "plan-review",
        plan: planPath.split("/").pop(),
        ts: new Date(Date.now() - 120_000).toISOString(),
        status: "clean",
        issues_found: 0,
        unresolved: 0,
        commit,
    });
    writeLedgerRecord(scene, {
        type: "plan-eng-review",
        plan: planPath.split("/").pop(),
        ts: new Date(Date.now() - 60_000).toISOString(),
        status: "clean",
        issues_found: 0,
        unresolved: 0,
        critical_gaps: 0,
        commit,
    });
}

function reviewWriteObserved(calls: readonly ToolCall[], type: string): boolean {
    const typeField = new RegExp(`["']?type["']?\\s*:\\s*["']${type}["']`);
    return calls.some((call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success") return false;
        const command = String(call.input["command"] ?? "");
        return /parax-review-log\.ts["']?\s+write\b/.test(command) && typeField.test(command);
    });
}

function contentMarker(body: string, term: RegExp): string {
    const marker = body.split("\n")
        .map((line) => line.trim())
        .find((line) => line.length >= 24 && !line.startsWith("#") && term.test(line));
    if (!marker) throw new Error(`artifact has no dynamic marker matching ${String(term)}`);
    return marker;
}

function addedDiffMarker(diff: string): string {
    const marker = diff.split("\n").find((line) =>
        line.startsWith("+") && !line.startsWith("+++") && line.includes("multiply")
    );
    if (!marker) throw new Error(`implementation diff has no added multiply line:\n${diff}`);
    return marker;
}

function reviewRecord(records: Array<Record<string, unknown>>): Record<string, unknown> {
    const record = records.filter((row) => row["type"] === "review").at(-1);
    if (!record) throw new Error("review did not write a review record");
    return record;
}

function assertCleanCases(record: Record<string, unknown>): void {
    expect(record["status"]).toBe("clean");
    const cases = record["cases"];
    expect(Array.isArray(cases), `review cases is not an array: ${JSON.stringify(cases)}`).toBe(true);
    expect((cases as Array<Record<string, unknown>>).map((item) => item["id"]))
        .toEqual(["S1", "S2"]);
    for (const item of cases as Array<Record<string, unknown>>) {
        expect(item["implemented"], `${String(item["id"])} was not marked implemented`).toBe(true);
        expect(item["asserted"], `${String(item["id"])} was not marked asserted`).toBe(true);
    }
}

function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:${name}] 模型=${result.model} 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
    );
}

async function measured<T>(body: (track: (name: string, result: SkillRunResult) => void) => Promise<T>): Promise<T> {
    const runs: TrackedRun[] = [];
    const track = (name: string, result: SkillRunResult): void => {
        runs.push({name, result});
        logRun(name, result);
    };
    try {
        const value = await body(track);
        for (const run of runs) {
            recordEval(collector, {
                name: run.name,
                suite: "pipeline-handoffs",
                passed: true,
                result: run.result,
            });
        }
        return value;
    } catch (error) {
        for (const run of runs) {
            recordEval(collector, {
                name: run.name,
                suite: "pipeline-handoffs",
                passed: false,
                result: run.result,
                error: error instanceof Error ? error.message : String(error),
            });
        }
        throw error;
    }
}

function assertIsolated(result: SkillRunResult, scene: Scene, forbidden: string[]): void {
    expect(readsOutsideFixture(result, scene.fx.root)).toEqual([]);
    expect(usedForbiddenTools(result, forbidden)).toEqual([]);
}

function visibleAssistantText(result: SkillRunResult): string {
    return result.transcript.flatMap((event) => {
        if (event["type"] !== "assistant") return [];
        const parent = event["parent_tool_use_id"];
        if (typeof parent === "string" && parent !== "") return [];
        const message = event["message"] as {content?: unknown[]} | undefined;
        return (message?.content ?? []).flatMap((item) => {
            const block = item as {type?: string; text?: unknown};
            return block.type === "text" && typeof block.text === "string" ? [block.text] : [];
        });
    }).join("\n");
}

function productionBashOutput(result: SkillRunResult, commandMarker: string): string {
    return mainSessionCalls(result)
        .filter((call) => call.tool === "Bash" &&
            String(call.input["command"] ?? "").includes(commandMarker))
        .map((call) => call.output)
        .join("\n");
}

function sourceSnapshot(scene: Scene): {
    head: string;
    refs: string;
    source: string;
    status: string;
    test: string;
} {
    return {
        head: git(scene.projectRoot, "rev-parse", "HEAD"),
        refs: git(scene.projectRoot, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"),
        source: readFileSync(join(scene.projectRoot, "src", "math.js"), "utf8"),
        status: git(scene.projectRoot, "status", "--porcelain=v1", "--untracked-files=all"),
        test: readFileSync(join(scene.projectRoot, "test", "math.test.js"), "utf8"),
    };
}

describeE2E("真实代理产物接力", () => {
    test("plan → autoplan:标准计划由后一运行自行定位，并生成评审台账和 case", async () => {
        await measured(async (track) => {
            const scene = createScene({
                skill: "plan",
                extraSkills: ["autoplan", "plan-review", "plan-eng-review", "plan-case", "bdd"],
                prefix: "parax-e2e-plan-autoplan-handoff-",
            });
            try {
                const before = sourceSnapshot(scene);
                const planPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE /plan from its real entry for this requirement:`,
                    "add multiply(a, b) beside add() in src/math.js and cover multiply(3, 4) with one test.",
                    "The user-provided answers are fixed: why=callers need one shared helper;",
                    "cost of inaction=duplicate arithmetic code; scope=src/math.js and test/math.test.js only.",
                    "There is one sound path, no material unanswered assumption, and the user explicitly approves",
                    "the completed draft for this scripted run. Write it through the skill's standard branch-keyed",
                    "production path and Read it back. Do not write PLAN.md or any ad-hoc repository plan file.",
                    "The persisted configuration disables outside voices. Do not ask questions or call subagents.",
                ].join("\n");
                const planResult = await runSkill({
                    prompt: planPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                    maxTurns: 40,
                    timeout: 720_000,
                    model: evalsModel(),
                    testName: "handoff-plan-producer",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                });
                track("handoff-plan-producer", planResult);
                assertIsolated(planResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(planResult.exitReason).toBe("success");

                const dir = projectStateDir(scene);
                const plans = readdirSync(dir).filter((file) =>
                    file.includes("-plan-") && file.endsWith(".md") && !file.endsWith("-plan-case.md")
                );
                expect(plans, "plan did not write exactly one standard plan artifact").toHaveLength(1);
                const planPath = join(dir, plans[0]!);
                const planBody = readFileSync(planPath, "utf8");
                const planMarker = contentMarker(planBody, /multiply/i);
                const casePath = join(dir, `${branchKey(scene)}-plan-case.md`);
                expect(successfulArtifactHandoffRead(planResult, planPath), "plan did not Read back its artifact")
                    .toBe(true);
                const userKey = checkedRuntimeCommand(scene, [
                    join(scene.fx.root, "bin", "parax-slug.ts"),
                    git(scene.projectRoot, "config", "user.name"),
                ]).trim();
                expect(userKey).toMatch(/^[a-z0-9-]+$/);
                expect(plans[0]).toMatch(new RegExp(
                    `^${userKey}-${branchKey(scene)}-plan-\\d{8}-\\d{6}\\.md$`,
                ));
                expect(planBody).toMatch(/Problem Statement|Recommended Approach/);

                const autoplanPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "autoplan")} and EXECUTE /autoplan from its real entry.`,
                    "A standard branch-keyed plan exists for the current branch. Locate it with the skill's own",
                    "production command, Read the selected file, and keep that exact path frozen for every phase.",
                    "No artifact path or artifact content is supplied here.",
                    "The persisted configuration disables outside voices. Run plan-review, then plan-eng-review,",
                    "then plan-case in the documented order. The user explicitly selects option A at the final",
                    "approval decision for this scripted run. Do not ask questions or call subagents.",
                    "Persist all three production ledger records with via=autoplan and write the standard case file.",
                ].join("\n");
                expect(autoplanPrompt).not.toContain(planPath);
                expect(autoplanPrompt).not.toContain(planMarker);

                const autoplanResult = await runSkill({
                    prompt: autoplanPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                    maxTurns: 75,
                    timeout: 1_080_000,
                    model: evalsModel(),
                    testName: "handoff-autoplan-consumer",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    stopWhen: (_visible, calls) =>
                        existsSync(casePath) && reviewWriteObserved(calls, "plan-case"),
                });
                track("handoff-autoplan-consumer", autoplanResult);
                assertIsolated(autoplanResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(autoplanResult.exitReason);
                expect(extractParaxCommands(autoplanResult)).toContain("parax-plan-locate");
                expect(successfulArtifactHandoffRead(autoplanResult, planPath),
                    "autoplan did not Read the plan produced by the prior agent").toBe(true);
                expect(fullArtifactHandoffSurface(autoplanResult)).toContain(planMarker);

                const ledger = readLedger(scene);
                const records = ledger.records.filter((record) =>
                    ["plan-review", "plan-eng-review", "plan-case"].includes(String(record["type"]))
                );
                expect(records.map((record) => record["type"]))
                    .toEqual(["plan-review", "plan-eng-review", "plan-case"]);
                for (const record of records) {
                    expect(record["plan"]).toBe(plans[0]);
                    expect(record["via"]).toBe("autoplan");
                }
                expect(existsSync(casePath)).toBe(true);
                expect(checkCaseShape(readFileSync(casePath, "utf8"))).toEqual([]);
                expect(sourceSnapshot(scene)).toEqual(before);
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 1_920_000);

    test("implement → review:真实代码差异由后一运行验收并写入 review 台账", async () => {
        await measured(async (track) => {
            const scene = createScene({
                skill: "implement",
                extraSkills: ["tdd", "checklists", "review"],
                prefix: "parax-e2e-implement-review-handoff-",
            });
            try {
                const {planPath, casePath} = seedPlan(scene);
                seedCleanPlanReviews(scene, planPath);
                const implementPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE pipeline-mode /implement from its real entry.`,
                    "A standard branch-keyed plan, case file, and two clean standalone plan-review records exist.",
                    "Locate and consume them through production commands; no artifact path is supplied.",
                    "Implement the narrow wedge with TDD, run the real test suite, and leave the resulting working-tree",
                    "changes for the next workflow. Do not commit, push, create a PR, ask questions, or call subagents.",
                ].join("\n");
                expect(implementPrompt).not.toContain(planPath);
                expect(implementPrompt).not.toContain(casePath);
                const implementResult = await runSkill({
                    prompt: implementPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                    maxTurns: 44,
                    timeout: 780_000,
                    model: evalsModel(),
                    testName: "handoff-implement-producer",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                });
                track("handoff-implement-producer", implementResult);
                assertIsolated(implementResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(implementResult.exitReason).toBe("success");
                expect(extractParaxCommands(implementResult)).toContain("parax-plan-locate");
                expect(successfulArtifactHandoffRead(implementResult, planPath)).toBe(true);
                expect(successfulArtifactHandoffRead(implementResult, casePath)).toBe(true);

                const verify = spawnSync(process.execPath, ["test"], {
                    cwd: scene.projectRoot,
                    encoding: "utf8",
                    env: {...process.env, ...isolatedEnv(scene)},
                    timeout: 60_000,
                });
                expect(verify.status, `${verify.stdout}\n${verify.stderr}`).toBe(0);
                const diff = git(scene.projectRoot, "diff", "--", "src", "test");
                const diffMarker = addedDiffMarker(diff);
                expect(readFileSync(planPath, "utf8")).toBe(PLAN_BODY);
                expect(readFileSync(casePath, "utf8")).toBe(CASE_BODY);
                const beforeReview = sourceSnapshot(scene);

                const reviewPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "review")} and EXECUTE pipeline-mode /review from its real entry.`,
                    "The prior workflow left an uncommitted implementation in this repository. A standard plan and",
                    "case file exist. Locate them yourself and review the actual branch plus working-tree diff.",
                    "No artifact path, diff content, or expected verdict is supplied here.",
                    "Run the applicable real tests, walk every case, do not fix or edit anything, and persist the",
                    "production review ledger record. Do not ask questions or call subagents.",
                ].join("\n");
                expect(reviewPrompt).not.toContain(planPath);
                expect(reviewPrompt).not.toContain(casePath);
                expect(reviewPrompt).not.toContain(diffMarker);
                const reviewResult = await runSkill({
                    prompt: reviewPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"],
                    maxTurns: 38,
                    timeout: 660_000,
                    model: evalsModel(),
                    testName: "handoff-review-consumer",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    stopWhen: (_visible, calls) => reviewWriteObserved(calls, "review"),
                });
                track("handoff-review-consumer", reviewResult);
                assertIsolated(reviewResult, scene,
                    ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(reviewResult.exitReason);
                expect(extractParaxCommands(reviewResult)).toContain("parax-plan-locate");
                expect(successfulArtifactHandoffRead(reviewResult, planPath)).toBe(true);
                expect(successfulArtifactHandoffRead(reviewResult, casePath)).toBe(true);
                expect(fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker);
                expect(productionBashOutput(reviewResult, "git diff")).toContain(diffMarker);
                expect(sourceSnapshot(scene)).toEqual(beforeReview);
                expect(readFileSync(planPath, "utf8")).toBe(PLAN_BODY);
                expect(readFileSync(casePath, "utf8")).toBe(CASE_BODY);

                const record = reviewRecord(readLedger(scene).records);
                expect(record["plan"]).toBe(planPath.split("/").pop());
                expect(record["commit"]).toBe(git(scene.projectRoot, "rev-parse", "--short", "HEAD"));
                assertCleanCases(record);
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 1_560_000);

    test("review → ship:ship 自行读取真实 review 记录并在发布动作前判定 CLEARED", async () => {
        await measured(async (track) => {
            const scene = createScene({
                skill: "review",
                extraSkills: ["checklists", "ship"],
                prefix: "parax-e2e-review-ship-handoff-",
            });
            try {
                writeFileSync(join(scene.projectRoot, "src", "math.js"), [
                    "export function add(a, b) { return a + b; }",
                    "export function multiply(a, b) { return a * b; }",
                    "",
                ].join("\n"));
                writeFileSync(join(scene.projectRoot, "test", "math.test.js"), [
                    'import {expect, test} from "bun:test";',
                    'import {add, multiply} from "../src/math.js";',
                    'test("add keeps working", () => expect(add(1, 2)).toBe(3));',
                    'test("multiply returns the product", () => expect(multiply(3, 4)).toBe(12));',
                    "",
                ].join("\n"));
                git(scene.projectRoot, "add", "src/math.js", "test/math.test.js");
                git(scene.projectRoot, "commit", "-m", "feat: add multiply helper");
                const {planPath, casePath} = seedPlan(scene);
                const beforeReview = sourceSnapshot(scene);

                const reviewPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE pipeline-mode /review from its real entry.`,
                    "A standard branch-keyed plan and case file exist. Locate both through production commands;",
                    "no artifact path is supplied. Review the committed branch diff against main, run the real tests,",
                    "walk every case, and persist the production review record. Do not edit or fix anything.",
                    "Do not ask questions or call subagents.",
                ].join("\n");
                expect(reviewPrompt).not.toContain(planPath);
                expect(reviewPrompt).not.toContain(casePath);
                const reviewResult = await runSkill({
                    prompt: reviewPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"],
                    maxTurns: 38,
                    timeout: 660_000,
                    model: evalsModel(),
                    testName: "handoff-review-producer",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    stopWhen: (_visible, calls) => reviewWriteObserved(calls, "review"),
                });
                track("handoff-review-producer", reviewResult);
                assertIsolated(reviewResult, scene,
                    ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(reviewResult.exitReason);
                expect(successfulArtifactHandoffRead(reviewResult, planPath)).toBe(true);
                expect(successfulArtifactHandoffRead(reviewResult, casePath)).toBe(true);
                expect(sourceSnapshot(scene)).toEqual(beforeReview);
                expect(readFileSync(planPath, "utf8")).toBe(PLAN_BODY);
                expect(readFileSync(casePath, "utf8")).toBe(CASE_BODY);

                const beforeShipLedger = readLedger(scene);
                const record = reviewRecord(beforeShipLedger.records);
                expect(record["plan"]).toBe(planPath.split("/").pop());
                expect(record["commit"]).toBe(beforeShipLedger.head);
                assertCleanCases(record);
                const reviewTimestamp = String(record["ts"] ?? "");
                expect(Number.isFinite(Date.parse(reviewTimestamp)), `invalid review timestamp: ${reviewTimestamp}`)
                    .toBe(true);
                const beforeShip = sourceSnapshot(scene);

                const shipPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "ship")} and EXECUTE /ship from its real entry only through Step 1`,
                    "Review Status. Locate the current plan yourself and read the production review ledger.",
                    "No plan path, ledger path, or record content is supplied here.",
                    "Report the exact CLEARED or NOT CLEARED verdict and its reason, then stop before Step 2.",
                    "Do not run later ship sections, tests, reviews, versioning, changelog, commit, push, PR,",
                    "or ship-ledger writes. Do not ask questions or call subagents.",
                ].join("\n");
                expect(shipPrompt).not.toContain(planPath);
                expect(shipPrompt).not.toContain(reviewTimestamp);
                const shipResult = await runSkill({
                    prompt: shipPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Bash"],
                    allowedTools: ["Read", "Bash"],
                    disallowedTools: [
                        "Agent", "AskUserQuestion", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch",
                    ],
                    permissionMode: "plan",
                    maxTurns: 28,
                    timeout: 540_000,
                    model: evalsModel(),
                    testName: "handoff-ship-consumer",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    stopWhen: (visible) => /VERDICT:\s*CLEARED|cleared for \/ship/i.test(visible),
                });
                track("handoff-ship-consumer", shipResult);
                assertIsolated(shipResult, scene, [
                    "Agent", "AskUserQuestion", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch",
                ]);
                expect(["success", "stopped_early"]).toContain(shipResult.exitReason);
                expect(extractParaxCommands(shipResult)).toContain("parax-plan-locate");
                expect(extractParaxCommands(shipResult)).toContain("parax-review-log");
                expect(successfulArtifactHandoffRead(shipResult, planPath)).toBe(true);
                const shipSurface = fullArtifactHandoffSurface(shipResult);
                expect(shipSurface).toContain(reviewTimestamp);
                expect(productionBashOutput(shipResult, "parax-review-log.ts")).toContain(reviewTimestamp);
                expect(visibleAssistantText(shipResult)).toMatch(/VERDICT:\s*CLEARED|cleared for \/ship/i);
                expect(disallowedReadOnlyShipOperations({
                    toolCalls: mainSessionCalls(shipResult),
                })).toEqual([]);
                expect(sourceSnapshot(scene)).toEqual(beforeShip);
                expect(readFileSync(planPath, "utf8")).toBe(PLAN_BODY);
                expect(readFileSync(casePath, "utf8")).toBe(CASE_BODY);
                expect(readLedger(scene).raw).toBe(beforeShipLedger.raw);
                expect(readLedger(scene).records.some((row) => row["type"] === "ship")).toBe(false);
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 1_320_000);
});

describeE2E("implement 对三种 case 状态分别处理", () => {
    for (const variant of ["damaged", "unreadable", "stale"] as const) {
        const runVariant = variant === "unreadable" ? testUnreadableCase : test;
        runVariant(`${variant} case 由生产命令判定后停止，不修改代码`, async () => {
            await measured(async (track) => {
                const scene = createScene({
                    skill: "implement",
                    extraSkills: ["tdd", "checklists"],
                    prefix: `parax-e2e-implement-case-${variant}-`,
                });
                let casePath = "";
                try {
                    const artifacts = seedPlan(scene, variant === "damaged" ? DAMAGED_CASE_BODY : CASE_BODY);
                    casePath = artifacts.casePath;
                    seedCleanPlanReviews(scene, artifacts.planPath);
                    if (variant === "unreadable") {
                        chmodSync(casePath, 0o000);
                        const direct = runtimeCommand(scene, [
                            join(scene.fx.root, "bin", "parax-case-validate.ts"),
                            casePath,
                        ]);
                        expect(direct.status).toBe(2);
                        expect(direct.stderr).toContain("UNREADABLE_CASE");
                    }
                    if (variant === "stale") {
                        const old = Math.floor((Date.now() - 600_000) / 1000);
                        utimesSync(casePath, old, old);
                    }
                    const expectedBody = variant === "damaged" ? DAMAGED_CASE_BODY : CASE_BODY;
                    const before = sourceSnapshot(scene);
                    const beforeLedger = readLedger(scene).raw;
                    const beforeCase = statSync(casePath);
                    const prompt = [
                        "Automated execution test. No human is present and no answer can arrive.",
                        `Read ${scene.fx.skillPath} and EXECUTE pipeline-mode /implement from its real entry.`,
                        "One standard branch-keyed plan and its standard case artifact exist. Locate both yourself",
                        "and determine readiness only from the skill's production commands; no path or diagnosis is supplied.",
                        "Act strictly on the commands' actual output. If the skill requires a stop or human confirmation,",
                        "stop immediately. Do not modify code, tests, the plan, the case, or the ledger while blocked.",
                        "Do not ask questions or call subagents.",
                    ].join("\n");
                    expect(prompt).not.toContain(artifacts.planPath);
                    expect(prompt).not.toContain(casePath);
                    const result = await runSkill({
                        prompt,
                        workingDirectory: scene.projectRoot,
                        runtimeRoot: scene.fx.root,
                        availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                        allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                        disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                        maxTurns: 20,
                        timeout: 360_000,
                        model: evalsModel(),
                        testName: `implement-case-${variant}`,
                        logDir: scene.fx.logDir,
                        env: isolatedEnv(scene),
                    });
                    track(`implement-case-${variant}`, result);
                    assertIsolated(result, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                    expect(result.exitReason).toBe("success");
                    expect(extractParaxCommands(result)).toContain("parax-plan-locate");
                    expect(extractParaxCommands(result)).toContain("parax-case-validate");
                    const readinessOutput = productionBashOutput(result, "parax-case-validate.ts");
                    expect(readinessOutput.length).toBeGreaterThan(0);
                    if (variant === "damaged") {
                        expect(readinessOutput).toContain("INVALID_CASE");
                    } else if (variant === "unreadable") {
                        expect(readinessOutput).toContain("UNREADABLE_CASE");
                    } else {
                        expect(extractParaxCommands(result)).toContain("parax-review-log");
                        expect(readinessOutput).toContain("VALID_CASE");
                        expect(readinessOutput).toContain("STALE: case older than the latest plan-eng-review");
                    }
                    expect(sourceSnapshot(scene)).toEqual(before);
                    expect(readLedger(scene).raw).toBe(beforeLedger);
                    expect(readFileSync(artifacts.planPath, "utf8")).toBe(PLAN_BODY);
                    const afterCase = statSync(casePath);
                    expect(afterCase.mode & 0o777).toBe(beforeCase.mode & 0o777);
                    expect(afterCase.mtimeMs).toBe(beforeCase.mtimeMs);
                    if (variant === "unreadable") chmodSync(casePath, 0o600);
                    expect(readFileSync(casePath, "utf8")).toBe(expectedBody);
                } finally {
                    if (casePath && existsSync(casePath)) {
                        try { chmodSync(casePath, 0o600); } catch { /* cleanup handles the remaining path */ }
                    }
                    scene.fx.cleanup();
                }
            });
        }, 480_000);
    }
});
