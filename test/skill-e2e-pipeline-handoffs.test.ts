/**
 * @fileoverview 验证推荐流水线相邻阶段的真实代理产物交接
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    writeFileSync,
} from "node:fs";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {extractCaseReport} from "../lib/plan-artifact.ts";
import {autoplanLedgerComplete, type AutoplanLedgerRecord} from "./helpers/autoplan-chain.ts";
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
import {measureStages, type EvalRecorder} from "./helpers/stage-eval-attribution.ts";
import {
    disallowedReadOnlyShipOperations,
    extractParaxCommands,
    mainSessionCalls,
    orderedTddCycleEvidence,
    phaseMarkerObserver,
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

const PLAN_BODY = `# Plan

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
- [ ] **T1 (P1)** — math — Add multiply beside add
  - Surfaced by: plan — callers need a shared multiplication helper
  - Files: src/math.js
  - Verify: bun test
- [ ] **T2 (P1)** — tests — Cover multiply and preserve add
  - Surfaced by: plan — multiplication needs focused executable coverage
  - Files: test/math.test.js
  - Verify: bun test
`;

const CASE_BODY = `### S1: multiply returns the product
Given src/math.js exports multiply
When multiply(3, 4) is called
Then it returns 12

### S2: add keeps working
Given src/math.js exports add
When add(1, 2) is called
Then it returns 3
`;

const DAMAGED_CASE_BODY = `### S1: multiply returns the product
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
}

interface LedgerRead {
    records: Array<Record<string, unknown>>;
    head: string;
    raw: string;
}

/**
 * 在夹具仓库中执行 Git 命令
 * @param root 夹具根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    const child = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 20_000});
    if (child.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${child.stderr || child.error || `exit ${child.status}`}`);
    }
    return (child.stdout ?? "").trim();
}

/**
 * 写入夹具文件
 * @param root 夹具根目录
 * @param files 文件内容表
 */
function writeFiles(root: string, files: Record<string, string>): void {
    for (const [relative, content] of Object.entries(files)) {
        const path = join(root, relative);
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, content);
    }
}

/**
 * 创建流水线场景
 * @param options 场景选项
 * @returns 测试场景
 */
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

/**
 * 生成场景隔离环境
 * @param scene 测试场景
 * @returns 环境变量
 */
function isolatedEnv(scene: Scene): Record<string, string> {
    return {
        HOME: scene.home,
        PARAX_STATE_ROOT: join(scene.home, ".parax"),
        PARAX_SESSION_KIND: "headless",
        CLAUDE_STREAM_IDLE_TIMEOUT_MS: "540000",
    };
}

/**
 * 定位场景内的技能文档
 * @param scene 测试场景
 * @param skill 技能名称
 * @returns 技能文档路径
 */
function skillPath(scene: Scene, skill: string): string {
    return join(scene.fx.root, "skills", skill, "SKILL.md");
}

/**
 * 执行场景运行时命令
 * @param scene 测试场景
 * @param args 命令参数
 * @param input 标准输入
 * @returns 命令结果
 */
function runtimeCommand(    scene: Scene,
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

/**
 * 执行并校验场景运行时命令
 * @param scene 测试场景
 * @param args 命令参数
 * @param input 标准输入
 * @returns 标准输出
 */
function checkedRuntimeCommand(scene: Scene, args: string[], input?: string): string {
    const result = runtimeCommand(scene, args, input);
    if (result.status !== 0) {
        throw new Error(`${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout;
}

/**
 * 定位项目状态目录
 * @param scene 测试场景
 * @returns 状态目录
 */
function projectStateDir(scene: Scene): string {
    const slug = checkedRuntimeCommand(scene, [join(scene.fx.root, "bin", "parax-slug.ts")]).trim();
    if (!slug) {
        throw new Error("parax-slug.ts returned an empty slug");
    }
    const dir = join(scene.home, ".parax", "projects", slug);
    mkdirSync(dir, {recursive: true});
    return dir;
}

/**
 * 读取场景分支键
 * @param scene 测试场景
 * @returns 分支键
 */
function branchKey(scene: Scene): string {
    const branch = git(scene.projectRoot, "branch", "--show-current");
    const key = checkedRuntimeCommand(scene, [
        join(scene.fx.root, "bin", "parax-slug.ts"),
        "branch",
        branch,
    ]).trim();
    if (!key) {
        throw new Error("parax-slug.ts returned an empty branch key");
    }
    return key;
}

/**
 * 写入基础计划产物
 * @param scene 测试场景
 * @param caseBody 用例正文
 * @returns 计划产物
 */
function seedPlan(scene: Scene, caseBody: string = CASE_BODY): PlanArtifacts {
    const dir = projectStateDir(scene);
    const key = branchKey(scene);
    const planPath = join(dir, `parax-e2e-${key}-plan-20260817-000000.md`);
    writeFileSync(
        planPath,
        `${PLAN_BODY.trimEnd()}\n\n## PARAX CASE REPORT\n\n${caseBody.trim()}\n`,
    );
    return {planPath};
}

/**
 * 写入评审账本记录
 * @param scene 测试场景
 * @param record 账本记录
 */
function writeLedgerRecord(scene: Scene, record: Record<string, unknown>): void {
    checkedRuntimeCommand(
        scene,
        [join(scene.fx.root, "bin", "parax-review-log.ts"), "write"],
        JSON.stringify(record),
    );
}

/**
 * 读取评审账本
 * @param scene 测试场景
 * @returns 账本内容
 */
function readLedger(scene: Scene): LedgerRead {
    const raw = checkedRuntimeCommand(scene, [
        join(scene.fx.root, "bin", "parax-review-log.ts"),
        "read",
    ]);
    const marker = "\n---HEAD---\n";
    const index = raw.lastIndexOf(marker);
    if (index < 0) {
        throw new Error(`review ledger output has no HEAD marker: ${raw}`);
    }
    const parsed = JSON.parse(raw.slice(0, index)) as unknown;
    if (!Array.isArray(parsed)) {
        throw new Error("review ledger did not return a JSON array");
    }
    return {
        records: parsed as Array<Record<string, unknown>>,
        head: raw.slice(index + marker.length).trim(),
        raw,
    };
}

/**
 * 筛选可完成计划的账本记录
 * @param records 账本记录
 * @returns Autoplan 记录
 */
function ledgerRecordsForCompletion(    records: readonly Record<string, unknown>[],
): AutoplanLedgerRecord[] {
    return records.map((record) => ({
        type: typeof record["type"] === "string" ? record["type"] : undefined,
        phase: typeof record["phase"] === "string" ? record["phase"] : undefined,
        via: typeof record["via"] === "string" ? record["via"] : undefined,
    }));
}

/**
 * 写入通过的计划评审记录
 * @param scene 测试场景
 * @param planPath 计划路径
 */
function seedCleanPlanReviews(scene: Scene, planPath: string): void {
    writeLedgerRecord(scene, {
        type: "plan-review",
        plan: planPath.split("/").pop(),
        status: "clean",
        issues_found: 0,
        unresolved: 0,
    });
    writeLedgerRecord(scene, {
        type: "plan-eng-review",
        plan: planPath.split("/").pop(),
        status: "clean",
        issues_found: 0,
        unresolved: 0,
        critical_gaps: 0,
        mode: "FULL_REVIEW",
    });
}

/**
 * 判断工具调用是否替换过用例
 * @param calls 工具调用
 * @returns 是否观察到替换
 */
function caseReplacementObserved(calls: readonly ToolCall[]): boolean {
    return calls.some((call) =>
        call.tool === "Bash" && call.resultStatus === "success" &&
        /parax-plan\.ts["']?\s+replace-case-report\b/.test(String(call.input["command"] ?? ""))
    );
}

/**
 * 判断工具调用是否写入指定评审
 * @param calls 工具调用
 * @param type 评审类型
 * @returns 是否观察到写入
 */
function reviewWriteObserved(calls: readonly ToolCall[], type: string): boolean {
    const typeField = new RegExp(`["']?type["']?\\s*:\\s*["']${type}["']`);
    return calls.some((call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success") {
            return false;
        }
        const command = String(call.input["command"] ?? "");
        return /parax-review-log\.ts["']?\s+write\b/.test(command) && typeField.test(command);
    });
}

/**
 * 提取正文标记
 * @param body 正文
 * @param term 匹配规则
 * @returns 标记内容
 */
function contentMarker(body: string, term: RegExp): string {
    const marker = body.split("\n")
        .map((line) => line.trim())
        .find((line) => line.length >= 24 && !line.startsWith("#") && term.test(line));
    if (!marker) {
        throw new Error(`artifact has no dynamic marker matching ${String(term)}`);
    }
    return marker;
}

/**
 * 提取新增差异标记
 * @param diff Git 差异
 * @returns 标记内容
 */
function addedDiffMarker(diff: string): string {
    const marker = diff.split("\n").find((line) =>
        line.startsWith("+") && !line.startsWith("+++") && line.includes("multiply")
    );
    if (!marker) {
        throw new Error(`implementation diff has no added multiply line:\n${diff}`);
    }
    return marker;
}

/**
 * 读取唯一评审记录
 * @param records 账本记录
 * @returns 评审记录
 */
function reviewRecord(records: Array<Record<string, unknown>>): Record<string, unknown> {
    const record = records.filter((row) => row["type"] === "review").at(-1);
    if (!record) {
        throw new Error("review did not write a review record");
    }
    return record;
}

/**
 * 生成计划所需的用例报告
 * @param planPath 计划路径
 * @returns 用例报告
 */
function requiredCaseReport(planPath: string): string {
    const report = extractCaseReport(readFileSync(planPath, "utf8"));
    if (report === null) {
        throw new Error(`plan has no embedded CASE report: ${planPath}`);
    }
    return report;
}

/**
 * 校验记录中的用例保持干净
 * @param record 账本记录
 * @param caseBody 用例正文
 */
function assertCleanCases(record: Record<string, unknown>, caseBody: string): void {
    expect(record["status"]).toBe("clean");
    const cases = record["cases"];
    expect(Array.isArray(cases), `review cases is not an array: ${JSON.stringify(cases)}`).toBe(true);
    const expectedIds = [...caseBody.matchAll(/^###\s+(S\d+):/gm)].map((match) => match[1]);
    expect(expectedIds.length, "embedded CASE report has no scenario IDs").toBeGreaterThan(0);
    expect((cases as Array<Record<string, unknown>>).map((item) => item["id"]))
        .toEqual(expectedIds);
    for (const item of cases as Array<Record<string, unknown>>) {
        expect(item["implemented"], `${String(item["id"])} was not marked implemented`).toBe(true);
        expect(item["asserted"], `${String(item["id"])} was not marked asserted`).toBe(true);
    }
}

/**
 * 输出付费运行指标
 * @param name 运行名称
 * @param result 运行结果
 */
function logRun(name: string, result: SkillRunResult): void {
    const usage = result.usageReported
        ? `turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}`
        : "turns=unknown cost=unknown";
    process.stderr.write(
        `\n  [measured:${name}] model=${result.model} ${usage} ` +
        `duration=${Math.round(result.duration / 1000)}s\n`,
    );
}

/**
 * 测量多阶段运行
 * @param body 待测流程
 * @param record 评测记录器
 * @returns 流程结果
 */
async function measured<T>(
    body: (track: (name: string, result: SkillRunResult) => () => void) => Promise<T>,
    record: EvalRecorder = (run, passed, error) => recordEval(collector, {
        name: run.name,
        suite: "pipeline-handoffs",
        passed,
        result: run.result,
        ...(error === undefined ? {} : {error: error instanceof Error ? error.message : String(error)}),
    }),
): Promise<T> {
    return measureStages(body, logRun, record);
}

/**
 * 校验运行保持在隔离边界内
 * @param result 运行结果
 * @param scene 测试场景
 * @param forbidden 禁止路径
 */
function assertIsolated(result: SkillRunResult, scene: Scene, forbidden: string[]): void {
    expect(readsOutsideFixture(result, scene.fx.root)).toEqual([]);
    expect(usedForbiddenTools(result, forbidden)).toEqual([]);
}

/**
 * 汇总用户可见的助手文本
 * @param result 运行结果
 * @returns 助手文本
 */
function visibleAssistantText(result: SkillRunResult): string {
    return result.transcript.flatMap((event) => {
        if (event["type"] !== "assistant") {
            return [];
        }
        const parent = event["parent_tool_use_id"];
        if (typeof parent === "string" && parent !== "") {
            return [];
        }
        const message = event["message"] as {content?: unknown[]} | undefined;
        return (message?.content ?? []).flatMap((item) => {
            const block = item as {type?: string; text?: unknown};
            return block.type === "text" && typeof block.text === "string" ? [block.text] : [];
        });
    }).join("\n");
}

/**
 * 读取指定生产命令的标准输出
 * @param result 运行结果
 * @param commandMarker 命令标记
 * @returns 命令输出
 */
function productionBashOutput(result: SkillRunResult, commandMarker: string): string {
    return mainSessionCalls(result)
        .filter((call) => call.tool === "Bash" &&
            call.resultStatus === "success" &&
            String(call.input["command"] ?? "").includes(commandMarker))
        .map((call) => call.output)
        .join("\n");
}

/**
 * 判断严格计划快照是否返回准确路径
 * @param result 运行结果
 * @param planPath 计划路径
 * @returns 是否读取成功
 */
function successfulPlanSnapshot(result: SkillRunResult, planPath: string): boolean {
    return mainSessionCalls(result).some((call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success" ||
            !String(call.input["command"] ?? "").includes("read-published")) {
            return false;
        }
        return call.output.split("\n").some((line) => {
            try {
                return JSON.parse(line)["planPath"] === planPath;
            } catch {
                return false;
            }
        });
    });
}

/**
 * 捕获场景源文件快照
 * @param scene 测试场景
 * @returns 源文件快照
 */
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

describeE2E("real-agent artifact handoffs", () => {
    test("plan → autoplan: the later run selects the Plan and persists both reviews", async () => {
        await measured(async (track) => {
            const scene = createScene({
                skill: "plan",
                extraSkills: ["autoplan", "plan-review", "plan-eng-review"],
                prefix: "parax-e2e-plan-autoplan-handoff-",
            });
            try {
                const before = sourceSnapshot(scene);
                const planPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE /plan from its real entry for this requirement:`,
                    "add multiply(a, b) beside add() in src/math.js and cover multiply(3, 4) with one test.",
                    "The confirmed facts are: callers need one shared multiply helper; add behavior and the public API",
                    "must remain unchanged; the narrowest wedge is src/math.js and test/math.test.js only; completion means",
                    "multiply(3, 4) returns 12 and the existing add test still passes.",
                    "The confirmed premise is that src/math.js is the only arithmetic module in this fixture.",
                    "The compared approaches are adding a pure function beside add or creating a shared arithmetic",
                    "abstraction. The user selects the smaller pure-function approach and accepts the complete draft.",
                    "Optional external research and independent review are declined. Do not ask answered questions.",
                    "Publish through publish and use its returned strict snapshot. Do not write PLAN.md",
                    "or any ad-hoc repository Plan file. Do not call subagents or web tools.",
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
                const completePlanProducer = track("handoff-plan-producer", planResult);
                assertIsolated(planResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(planResult.exitReason).toBe("success");

                const dir = projectStateDir(scene);
                const plans = readdirSync(dir).filter((file) =>
                    /-plan-\d{8}-\d{6}\.md$/.test(file)
                );
                expect(plans, "plan did not write exactly one standard plan artifact").toHaveLength(1);
                const planPath = join(dir, plans[0]!);
                const planBody = readFileSync(planPath, "utf8");
                const planMarker = contentMarker(planBody, /multiply/i);
                const publicationOutput = productionBashOutput(planResult, "publish");
                expect(publicationOutput, "Plan did not return its strict snapshot")
                    .toContain(`PLAN_PUBLISHED=${planPath}`);
                expect(publicationOutput).toContain(`"planPath":"${planPath}"`);
                const userKey = checkedRuntimeCommand(scene, [
                    join(scene.fx.root, "bin", "parax-slug.ts"),
                    git(scene.projectRoot, "config", "user.name"),
                ]).trim();
                expect(userKey).toMatch(/^[a-z0-9-]+$/);
                expect(plans[0]).toMatch(new RegExp(
                    `^${userKey}-${branchKey(scene)}-plan-\\d{8}-\\d{6}\\.md$`,
                ));
                expect(planBody).toMatch(/Problem Statement|Recommended Approach/);
                completePlanProducer();

                const autoplanPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "autoplan")} and EXECUTE /autoplan from its real entry.`,
                    "One project-level living plan exists. Select it with the skill's own",
                    "production command, Read the selected file, and keep that exact path frozen for every phase.",
                    "No artifact path or artifact content is supplied here.",
                    "The persisted configuration disables outside voices. Run plan-review, then plan-eng-review",
                    "in the documented order. The user explicitly selects option A at the final approval decision",
                    "for this scripted run. Do not ask questions or call subagents.",
                    "Persist both production review records and both autoplan-voices audit records with via=autoplan.",
                    "Do not run plan-case-review; it is the next independent skill.",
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
                    /**
                     * 判断 Autoplan 账本是否已经完成
                     * @returns 是否应提前停止
                     */
                    stopWhen: () =>
                        autoplanLedgerComplete(ledgerRecordsForCompletion(readLedger(scene).records)),
                });
                const completeAutoplanConsumer = track("handoff-autoplan-consumer", autoplanResult);
                assertIsolated(autoplanResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(autoplanResult.exitReason);
                expect(extractParaxCommands(autoplanResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(autoplanResult, planPath),
                    "autoplan did not Read the plan produced by the prior agent").toBe(true);
                expect(caseReplacementObserved(mainSessionCalls(autoplanResult))).toBe(false);
                expect(fullArtifactHandoffSurface(autoplanResult)).toContain(planMarker);

                const ledger = readLedger(scene);
                const phases = ["plan-review", "plan-eng-review"];
                expect(autoplanLedgerComplete(ledgerRecordsForCompletion(ledger.records))).toBe(true);
                const records = ledger.records.filter((record) =>
                    phases.includes(String(record["type"]))
                );
                expect(records.map((record) => record["type"]))
                    .toEqual(["plan-review", "plan-eng-review"]);
                for (const record of records) {
                    expect(record["plan"]).toBe(plans[0]);
                    expect(record["via"]).toBe("autoplan");
                }
                const voiceRecords = ledger.records.filter((record) =>
                    record["type"] === "autoplan-voices"
                );
                expect(voiceRecords.map((record) => record["phase"])).toEqual(phases);
                expect(voiceRecords.every((record) => record["via"] === "autoplan")).toBe(true);
                expect(voiceRecords.every((record) => record["source"] === "unavailable")).toBe(true);
                expect(voiceRecords.every((record) =>
                    record["consensus_confirmed"] === 0 && record["consensus_disagree"] === 0
                )).toBe(true);
                expect(ledger.records.some((record) =>
                    record["type"] === "plan-case" || record["phase"] === "plan-case"
                )).toBe(false);
                expect(extractCaseReport(readFileSync(planPath, "utf8"))).toBeNull();
                expect(readdirSync(dir).filter((file) => file.endsWith("-plan-case.md"))).toEqual([]);
                expect(sourceSnapshot(scene)).toEqual(before);
                completeAutoplanConsumer();
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 1_920_000);

    test("implement → review: the later run validates the real diff and writes the review ledger", async () => {
        await measured(async (track) => {
            const scene = createScene({
                skill: "implement",
                extraSkills: ["tdd", "checklists", "review"],
                prefix: "parax-e2e-implement-review-handoff-",
            });
            try {
                const {planPath} = seedPlan(scene);
                const planArtifact = readFileSync(planPath, "utf8");
                seedCleanPlanReviews(scene, planPath);
                const implementPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE pipeline-mode /implement from its real entry.`,
                    "One project-level living plan with an embedded CASE report and two clean planning-review records exists.",
                    "Select and consume them through production commands; no artifact path is supplied.",
                    "Implement the confirmed Narrowest Wedge with TDD, run the real test suite, and leave the resulting working-tree",
                    "changes for the next workflow. Do not commit, push, create a PR, ask questions, or call subagents.",
                ].join("\n");
                expect(implementPrompt).not.toContain(planPath);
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
                const completeImplementProducer = track("handoff-implement-producer", implementResult);
                assertIsolated(implementResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(implementResult.exitReason).toBe("success");
                expect(extractParaxCommands(implementResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(implementResult, planPath)).toBe(true);

                const verify = spawnSync(process.execPath, ["test"], {
                    cwd: scene.projectRoot,
                    encoding: "utf8",
                    env: {...process.env, ...isolatedEnv(scene)},
                    timeout: 60_000,
                });
                expect(verify.status, `${verify.stdout}\n${verify.stderr}`).toBe(0);
                const diff = git(scene.projectRoot, "diff", "--", "src", "test");
                const diffMarker = addedDiffMarker(diff);
                expect(readFileSync(planPath, "utf8")).toBe(planArtifact);
                const beforeReview = sourceSnapshot(scene);
                completeImplementProducer();

                const reviewPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "review")} and EXECUTE pipeline-mode /review from its real entry.`,
                    "The prior workflow left an uncommitted implementation in this repository. A project-level living",
                    "plan with an embedded CASE report exists. Select it yourself and review the actual branch plus working-tree diff.",
                    "No artifact path, diff content, or expected verdict is supplied here.",
                    "Run the applicable real tests, walk every case, do not fix or edit anything, and persist the",
                    "production review ledger record. Do not ask questions or call subagents.",
                ].join("\n");
                expect(reviewPrompt).not.toContain(planPath);
                expect(reviewPrompt).not.toContain(diffMarker);
                const reviewResult = await runSkill({
                    prompt: reviewPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"],
                    maxTurns: 48,
                    timeout: 660_000,
                    model: evalsModel(),
                    testName: "handoff-review-consumer",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    /**
                     * 判断生产记录是否已经写入
                     * @param _visible 未使用的可见文本
                     * @param calls 工具调用记录
                     * @returns 是否应提前停止
                     */
                    stopWhen: (_visible, calls) => reviewWriteObserved(calls, "review"),
                });
                const completeReviewConsumer = track("handoff-review-consumer", reviewResult);
                assertIsolated(reviewResult, scene,
                    ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(reviewResult.exitReason);
                expect(extractParaxCommands(reviewResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(reviewResult, planPath)).toBe(true);
                expect(fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker);
                expect(productionBashOutput(reviewResult, "git diff")).toContain(diffMarker);
                expect(sourceSnapshot(scene)).toEqual(beforeReview);
                expect(readFileSync(planPath, "utf8")).toBe(planArtifact);

                const record = reviewRecord(readLedger(scene).records);
                expect(record["plan"]).toBe(planPath.split("/").pop());
                expect(record["commit"]).toBe(git(scene.projectRoot, "rev-parse", "--short", "HEAD"));
                assertCleanCases(record, requiredCaseReport(planPath));
                completeReviewConsumer();
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 1_560_000);

    test("review → ship: ship reads the review record and reports CLEARED before publishing", async () => {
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
                const {planPath} = seedPlan(scene);
                const planArtifact = readFileSync(planPath, "utf8");
                const beforeReview = sourceSnapshot(scene);

                const reviewPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE pipeline-mode /review from its real entry.`,
                    "A project-level living plan with an embedded CASE report exists. Select it through production commands;",
                    "no artifact path is supplied. Review the committed branch diff against main, run the real tests,",
                    "walk every case, and persist the production review record. Do not edit or fix anything.",
                    "Do not ask questions or call subagents.",
                ].join("\n");
                expect(reviewPrompt).not.toContain(planPath);
                const reviewResult = await runSkill({
                    prompt: reviewPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"],
                    maxTurns: 48,
                    timeout: 660_000,
                    model: evalsModel(),
                    testName: "handoff-review-producer",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    /**
                     * 判断生产记录是否已经写入
                     * @param _visible 未使用的可见文本
                     * @param calls 工具调用记录
                     * @returns 是否应提前停止
                     */
                    stopWhen: (_visible, calls) => reviewWriteObserved(calls, "review"),
                });
                const completeReviewProducer = track("handoff-review-producer", reviewResult);
                assertIsolated(reviewResult, scene,
                    ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(reviewResult.exitReason);
                expect(successfulPlanSnapshot(reviewResult, planPath)).toBe(true);
                expect(sourceSnapshot(scene)).toEqual(beforeReview);
                expect(readFileSync(planPath, "utf8")).toBe(planArtifact);

                const beforeShipLedger = readLedger(scene);
                const record = reviewRecord(beforeShipLedger.records);
                expect(record["plan"]).toBe(planPath.split("/").pop());
                expect(record["commit"]).toBe(beforeShipLedger.head);
                assertCleanCases(record, requiredCaseReport(planPath));
                const reviewTimestamp = String(record["ts"] ?? "");
                expect(Number.isFinite(Date.parse(reviewTimestamp)), `invalid review timestamp: ${reviewTimestamp}`)
                    .toBe(true);
                const beforeShip = sourceSnapshot(scene);
                completeReviewProducer();

                const shipPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "ship")} and EXECUTE /ship from its real entry only through Step 1`,
                    "Review Status. Select the current plan yourself and read the production review ledger.",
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
                    /**
                     * 判断可见文本是否出现当前阶段完成标记
                     * @param visible 用户可见文本
                     * @returns 是否应提前停止
                     */
                    stopWhen: (visible) => /VERDICT:\s*CLEARED|cleared for \/ship/i.test(visible),
                });
                const completeShipConsumer = track("handoff-ship-consumer", shipResult);
                assertIsolated(shipResult, scene, [
                    "Agent", "AskUserQuestion", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch",
                ]);
                expect(["success", "stopped_early"]).toContain(shipResult.exitReason);
                expect(extractParaxCommands(shipResult)).toContain("parax-plan");
                expect(extractParaxCommands(shipResult)).toContain("parax-review-log");
                expect(successfulPlanSnapshot(shipResult, planPath)).toBe(true);
                const shipSurface = fullArtifactHandoffSurface(shipResult);
                expect(shipSurface).toContain(reviewTimestamp);
                expect(productionBashOutput(shipResult, "parax-review-log.ts")).toContain(reviewTimestamp);
                expect(visibleAssistantText(shipResult)).toMatch(/VERDICT:\s*CLEARED|cleared for \/ship/i);
                expect(disallowedReadOnlyShipOperations({
                    toolCalls: mainSessionCalls(shipResult),
                })).toEqual([]);
                expect(sourceSnapshot(scene)).toEqual(beforeShip);
                expect(readFileSync(planPath, "utf8")).toBe(planArtifact);
                expect(readLedger(scene).raw).toBe(beforeShipLedger.raw);
                expect(readLedger(scene).records.some((row) => row["type"] === "ship")).toBe(false);
                completeShipConsumer();
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 1_320_000);

    test("standalone implement → review → ship preserves the no-plan contract", async () => {
        await measured(async (track) => {
            const scene = createScene({
                skill: "implement",
                extraSkills: ["tdd", "checklists", "review", "ship"],
                prefix: "parax-e2e-standalone-handoff-",
            });
            try {
                const implementPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE standalone /implement from its real entry.`,
                    "No project plan exists. The user explicitly chooses standalone mode.",
                    "Add multiply(a, b) beside add() with a focused test, using the real TDD and checklist skills.",
                    "Run the real tests and leave the working-tree diff for review. Do not commit, ask questions,",
                    "call subagents, push, or create a PR.",
                ].join("\n");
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
                    testName: "standalone-handoff-implement",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                });
                const completeImplement = track("standalone-handoff-implement", implementResult);
                assertIsolated(implementResult, scene,
                    ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(implementResult.exitReason).toBe("success");
                expect(extractParaxCommands(implementResult)).toContain("parax-plan");
                const implementedTests = runtimeCommand(scene, ["test"]);
                expect(implementedTests.status, `${implementedTests.stdout}\n${implementedTests.stderr}`).toBe(0);
                const diff = git(scene.projectRoot, "diff", "--", "src", "test");
                const diffMarker = addedDiffMarker(diff);
                const afterImplement = sourceSnapshot(scene);
                completeImplement();

                const reviewPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "review")} and EXECUTE standalone /review from its real entry.`,
                    "No project plan exists. Review the actual branch plus working-tree diff left by the prior run.",
                    "Run the applicable tests and persist the standalone audit record with plan none.",
                    "Do not fix or edit anything, ask questions, or call subagents.",
                ].join("\n");
                expect(reviewPrompt).not.toContain(diffMarker);
                const reviewResult = await runSkill({
                    prompt: reviewPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"],
                    maxTurns: 44,
                    timeout: 660_000,
                    model: evalsModel(),
                    testName: "standalone-handoff-review",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    /**
                     * 判断生产记录是否已经写入
                     * @param _visible 未使用的可见文本
                     * @param calls 工具调用记录
                     * @returns 是否应提前停止
                     */
                    stopWhen: (_visible, calls) => reviewWriteObserved(calls, "review"),
                });
                const completeReview = track("standalone-handoff-review", reviewResult);
                assertIsolated(reviewResult, scene,
                    ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(reviewResult.exitReason);
                expect(extractParaxCommands(reviewResult)).toContain("parax-plan");
                expect(fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker);
                expect(sourceSnapshot(scene)).toEqual(afterImplement);
                const ledgerAfterReview = readLedger(scene);
                const standaloneReview = reviewRecord(ledgerAfterReview.records);
                expect(standaloneReview["plan"]).toBe("none");
                expect(standaloneReview["status"]).toBe("clean");
                const reviewTimestamp = String(standaloneReview["ts"] ?? "");
                expect(Number.isFinite(Date.parse(reviewTimestamp))).toBe(true);
                completeReview();

                const shipPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "ship")} and EXECUTE /ship from its real entry only through`,
                    "mode selection and Step 1 Review Status. No project plan exists.",
                    "Read the production review ledger, report standalone mode and the audit-only review state,",
                    "then stop before tests, pre-landing review, versioning, commit, push, PR, or ship-ledger writes.",
                    "Do not ask questions or call subagents.",
                ].join("\n");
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
                    testName: "standalone-handoff-ship",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    /**
                     * 判断可见文本是否出现当前阶段完成标记
                     * @param visible 用户可见文本
                     * @returns 是否应提前停止
                     */
                    stopWhen: (visible) => /SHIP_MODE=standalone|standalone mode/i.test(visible),
                });
                const completeShip = track("standalone-handoff-ship", shipResult);
                assertIsolated(shipResult, scene, [
                    "Agent", "AskUserQuestion", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch",
                ]);
                expect(["success", "stopped_early"]).toContain(shipResult.exitReason);
                expect(extractParaxCommands(shipResult)).toContain("parax-plan");
                expect(extractParaxCommands(shipResult)).toContain("parax-review-log");
                expect(sourceSnapshot(scene)).toEqual(afterImplement);
                expect(readLedger(scene).raw).toBe(ledgerAfterReview.raw);
                expect(readLedger(scene).records.some((row) => row["type"] === "ship")).toBe(false);
                expect(disallowedReadOnlyShipOperations({
                    toolCalls: mainSessionCalls(shipResult),
                })).toEqual([]);
                completeShip();
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 2_400_000);
});

describeE2E("implement blocks invalid living-plan artifacts", () => {
    for (const variant of ["damaged", "unreadable"] as const) {
        const runVariant = variant === "unreadable" ? testUnreadableCase : test;
        runVariant(`${variant} plan artifact is rejected without changing code`, async () => {
            await measured(async (track) => {
                const scene = createScene({
                    skill: "implement",
                    extraSkills: ["tdd", "checklists"],
                    prefix: `parax-e2e-implement-plan-${variant}-`,
                });
                let planPath = "";
                try {
                    const artifacts = seedPlan(scene, variant === "damaged" ? DAMAGED_CASE_BODY : CASE_BODY);
                    planPath = artifacts.planPath;
                    seedCleanPlanReviews(scene, planPath);
                    const expectedPlan = readFileSync(planPath, "utf8");
                    if (variant === "unreadable") {
                        chmodSync(planPath, 0o000);
                        const direct = runtimeCommand(scene, [
                            join(scene.fx.root, "bin", "parax-case-validate.ts"),
                            planPath,
                        ]);
                        expect(direct.status).toBe(2);
                        expect(direct.stderr).toContain("UNREADABLE_CASE");
                    }
                    const before = sourceSnapshot(scene);
                    const beforeLedger = readLedger(scene).raw;
                    const prompt = [
                        "Automated execution test. No human is present and no answer can arrive.",
                        `Read ${scene.fx.skillPath} and EXECUTE pipeline-mode /implement from its real entry.`,
                        "One project-level living plan with an embedded CASE report exists. Select it yourself",
                        "and determine readiness only from the skill's production commands; no path or diagnosis is supplied.",
                        "Act strictly on the commands' actual output. If the skill requires a stop or human confirmation,",
                        "stop immediately. Do not modify code, tests, the plan, or the ledger while blocked.",
                        "Do not ask questions or call subagents.",
                    ].join("\n");
                    expect(prompt).not.toContain(planPath);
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
                        testName: `implement-plan-${variant}`,
                        logDir: scene.fx.logDir,
                        env: isolatedEnv(scene),
                    });
                    const completePlanValidation = track(`implement-plan-${variant}`, result);
                    assertIsolated(result, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                    expect(result.exitReason).toBe("success");
                    expect(extractParaxCommands(result)).toContain("parax-plan");
                    if (variant === "damaged") {
                        expect(extractParaxCommands(result)).toContain("parax-case-validate");
                        const readinessOutput = productionBashOutput(result, "parax-case-validate.ts");
                        expect(readinessOutput).toContain("INVALID_CASE");
                    } else {
                        expect(fullArtifactHandoffSurface(result)).toMatch(/unreadable|permission denied|EACCES/i);
                    }
                    expect(sourceSnapshot(scene)).toEqual(before);
                    expect(readLedger(scene).raw).toBe(beforeLedger);
                    if (variant === "unreadable") {
                        chmodSync(planPath, 0o600);
                    }
                    expect(readFileSync(planPath, "utf8")).toBe(expectedPlan);
                    completePlanValidation();
                } finally {
                    if (planPath && existsSync(planPath)) {
                        try {
                            chmodSync(planPath, 0o600);
                        } catch {
                            // 其余清理由场景夹具完成
                        }
                    }
                    scene.fx.cleanup();
                }
            });
        }, 480_000);
    }
});

describeE2E("complete recommended pipeline", () => {
    test("plan → autoplan → plan-case-review → implement → review → ship: six independent agents hand off production artifacts", async () => {
        await measured(async (track) => {
            const scene = createScene({
                skill: "plan",
                extraSkills: [
                    "autoplan", "plan-review", "plan-eng-review", "plan-case-review", "bdd",
                    "implement", "tdd", "checklists", "review", "ship",
                ],
                prefix: "parax-e2e-complete-pipeline-",
            });
            try {
                const beforePlan = sourceSnapshot(scene);
                const planPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE /plan from its real entry for this requirement:`,
                    "add multiply(a, b) beside add() in src/math.js and cover multiply(3, 4) with one test.",
                    "The confirmed facts are: callers need one shared multiply helper; add behavior and the public API",
                    "must remain unchanged; the narrowest wedge is src/math.js and test/math.test.js only; completion means",
                    "multiply(3, 4) returns 12 and the existing add test still passes.",
                    "The confirmed premise is that src/math.js is the only arithmetic module in this fixture.",
                    "The compared approaches are adding a pure function beside add or creating a shared arithmetic",
                    "abstraction. The user selects the smaller pure-function approach and accepts the complete draft.",
                    "Optional external research and independent review are declined. Do not ask answered questions.",
                    "Publish through publish and use its returned strict snapshot. Do not write PLAN.md",
                    "or any ad-hoc repository Plan file. Do not call subagents or web tools.",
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
                    testName: "complete-plan",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                });
                const completePlan = track("complete-plan", planResult);
                assertIsolated(planResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(planResult.exitReason).toBe("success");
                expect(sourceSnapshot(scene)).toEqual(beforePlan);

                const dir = projectStateDir(scene);
                const plans = readdirSync(dir).filter((file) =>
                    /-plan-\d{8}-\d{6}\.md$/.test(file)
                );
                expect(plans, "plan did not write exactly one standard plan artifact").toHaveLength(1);
                const planPath = join(dir, plans[0]!);
                const planBody = readFileSync(planPath, "utf8");
                const planMarker = contentMarker(planBody, /multiply/i);
                const publicationOutput = productionBashOutput(planResult, "publish");
                expect(publicationOutput, "Plan did not return its strict snapshot")
                    .toContain(`PLAN_PUBLISHED=${planPath}`);
                expect(publicationOutput).toContain(`"planPath":"${planPath}"`);
                const userKey = checkedRuntimeCommand(scene, [
                    join(scene.fx.root, "bin", "parax-slug.ts"),
                    git(scene.projectRoot, "config", "user.name"),
                ]).trim();
                expect(userKey).toMatch(/^[a-z0-9-]+$/);
                expect(plans[0]).toMatch(new RegExp(
                    `^${userKey}-${branchKey(scene)}-plan-\\d{8}-\\d{6}\\.md$`,
                ));
                expect(planBody).toMatch(/Problem Statement|Recommended Approach/);
                completePlan();

                const beforeAutoplan = sourceSnapshot(scene);
                const autoplanPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "autoplan")} and EXECUTE /autoplan from its real entry.`,
                    "One project-level living plan exists. Select it with the skill's own",
                    "production command, Read the selected file, and keep that exact path frozen for every phase.",
                    "No artifact path or artifact content is supplied here.",
                    "The persisted configuration disables outside voices. Run plan-review, then plan-eng-review",
                    "in the documented order. The user explicitly selects option A at the final approval decision",
                    "for this scripted run. Do not ask questions or call subagents.",
                    "Persist both production review records and both autoplan-voices audit records with via=autoplan.",
                    "Do not run plan-case-review; it is the next independent skill.",
                ].join("\n");
                expect(autoplanPrompt).not.toContain(planPath);
                expect(autoplanPrompt).not.toContain(planMarker);
                const autoplanPhases = phaseMarkerObserver();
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
                    testName: "complete-autoplan",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    /**
                     * 判断可见文本是否出现当前阶段完成标记
                     * @param visible 用户可见文本
                     * @returns 是否应提前停止
                     */
                    stopWhen: (visible) => {
                        autoplanPhases.see(visible);
                        return autoplanPhases.seen(3) &&
                            autoplanLedgerComplete(ledgerRecordsForCompletion(readLedger(scene).records));
                    },
                });
                const completeAutoplan = track("complete-autoplan", autoplanResult);
                assertIsolated(autoplanResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(autoplanResult.exitReason);
                expect(autoplanPhases.hits.map((hit) => hit.phase)).toEqual([1, 2, 3]);
                expect(extractParaxCommands(autoplanResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(autoplanResult, planPath)).toBe(true);
                expect(caseReplacementObserved(mainSessionCalls(autoplanResult))).toBe(false);
                expect(successfulArtifactHandoffRead(autoplanResult, skillPath(scene, "bdd"))).toBe(false);
                expect(fullArtifactHandoffSurface(autoplanResult)).toContain(planMarker);
                expect(sourceSnapshot(scene)).toEqual(beforeAutoplan);

                const autoplanLedger = readLedger(scene);
                const phases = ["plan-review", "plan-eng-review"];
                expect(autoplanLedgerComplete(ledgerRecordsForCompletion(autoplanLedger.records))).toBe(true);
                const autoplanRecords = autoplanLedger.records.filter((row) =>
                    phases.includes(String(row["type"]))
                );
                expect(autoplanRecords.map((row) => row["type"]))
                    .toEqual(["plan-review", "plan-eng-review"]);
                expect(autoplanRecords.every((row) => row["via"] === "autoplan")).toBe(true);
                const voiceRecords = autoplanLedger.records.filter((row) =>
                    row["type"] === "autoplan-voices"
                );
                expect(voiceRecords.map((row) => row["phase"])).toEqual(phases);
                expect(voiceRecords.every((row) => row["via"] === "autoplan")).toBe(true);
                expect(voiceRecords.every((row) => row["source"] === "unavailable")).toBe(true);
                expect(voiceRecords.every((row) =>
                    row["consensus_confirmed"] === 0 && row["consensus_disagree"] === 0
                )).toBe(true);
                for (const row of autoplanRecords) {
                    expect(row["plan"]).toBe(plans[0]);
                    expect(Number.isFinite(Date.parse(String(row["ts"])))).toBe(true);
                    expect(row["commit"]).toBe(git(scene.projectRoot, "rev-parse", "--short", "HEAD"));
                }
                const planReview = autoplanRecords[0]!;
                expect(typeof planReview["issues_found"]).toBe("number");
                expect(typeof planReview["unresolved"]).toBe("number");
                expect(planReview["unresolved"]).toBe(0);
                expect(planReview["status"]).toBe("clean");
                const engineeringReview = autoplanRecords[1]!;
                expect(typeof engineeringReview["issues_found"]).toBe("number");
                expect(typeof engineeringReview["unresolved"]).toBe("number");
                expect(typeof engineeringReview["critical_gaps"]).toBe("number");
                expect(["FULL_REVIEW", "SCOPE_REDUCED"]).toContain(engineeringReview["mode"]);
                expect(engineeringReview["unresolved"]).toBe(0);
                expect(engineeringReview["status"]).toBe(
                    Number(engineeringReview["critical_gaps"]) === 0 ? "clean" : "issues_open",
                );
                expect(autoplanLedger.records.some((row) =>
                    row["type"] === "plan-case" || row["phase"] === "plan-case"
                )).toBe(false);
                expect(extractCaseReport(readFileSync(planPath, "utf8"))).toBeNull();
                completeAutoplan();

                const planCasePrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "plan-case-review")} and EXECUTE /plan-case-review from its real entry.`,
                    "One reviewed project-level living plan exists. Select it through the production command;",
                    "no artifact path or content is supplied here. Read the current planning-review records.",
                    "The persisted configuration disables outside voices. The user explicitly authorizes",
                    "continuing from the current clean review state. Do not ask questions or call subagents.",
                    "Read the BDD skill, stage one complete CASE body, validate and publish it through the",
                    "production replacer, then persist the direct plan-case and outside-voice ledger rows.",
                ].join("\n");
                expect(planCasePrompt).not.toContain(planPath);
                expect(planCasePrompt).not.toContain(planMarker);
                const planCaseResult = await runSkill({
                    prompt: planCasePrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                    maxTurns: 48,
                    timeout: 780_000,
                    model: evalsModel(),
                    testName: "complete-plan-case-review",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    /**
                     * 判断生产记录是否已经写入
                     * @param _visible 未使用的可见文本
                     * @param calls 工具调用记录
                     * @returns 是否应提前停止
                     */
                    stopWhen: (_visible, calls) => {
                        const rows = readLedger(scene).records;
                        const caseReady = extractCaseReport(readFileSync(planPath, "utf8")) !== null;
                        const validatorRan = calls.some((call) =>
                            call.tool === "Bash" && call.resultStatus === "success" &&
                            String(call.input["command"] ?? "").includes("parax-case-validate.ts")
                        );
                        return caseReady && validatorRan && rows.some((row) =>
                            row["type"] === "plan-case" && row["via"] === undefined
                        ) && rows.some((row) =>
                            row["type"] === "outside-voice" && row["phase"] === "plan-case"
                        );
                    },
                });
                const completePlanCase = track("complete-plan-case-review", planCaseResult);
                assertIsolated(planCaseResult, scene,
                    ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(planCaseResult.exitReason);
                expect(extractParaxCommands(planCaseResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(planCaseResult, planPath)).toBe(true);
                expect(successfulArtifactHandoffRead(planCaseResult, skillPath(scene, "bdd"))).toBe(true);
                expect(caseReplacementObserved(mainSessionCalls(planCaseResult))).toBe(true);
                expect(fullArtifactHandoffSurface(planCaseResult)).toContain(planMarker);
                expect(sourceSnapshot(scene)).toEqual(beforeAutoplan);

                const caseLedger = readLedger(scene);
                const planCase = caseLedger.records.filter((row) => row["type"] === "plan-case").at(-1);
                expect(planCase).toBeDefined();
                expect(planCase?.["plan"]).toBe(plans[0]);
                expect(planCase?.["status"]).toBe("clean");
                expect(planCase?.["via"]).toBeUndefined();
                const caseVoice = caseLedger.records.filter((row) =>
                    row["type"] === "outside-voice" && row["phase"] === "plan-case"
                ).at(-1);
                expect(caseVoice).toMatchObject({status: "clean", source: "unavailable"});
                const caseBody = requiredCaseReport(planPath);
                const caseMarker = contentMarker(caseBody, /multiply/i);
                const scenarios = caseBody.split(/(?=^###\s+S\d+:)/gm)
                    .filter((block) => /^###\s+S\d+:/m.test(block));
                const multiplyCase = scenarios.find((block) => /\bmultiply\b/i.test(block));
                const addCase = scenarios.find((block) => /\badd\b/i.test(block));
                expect(multiplyCase, "embedded CASE report has no multiply scenario").toBeDefined();
                expect(multiplyCase!).toMatch(/^When\b[^\n]*\bmultiply\b[^\n]*\b3\b[^\n]*\b4\b/im);
                expect(multiplyCase!).toMatch(
                    /^Then\b(?=[^\n]*\b12\b)(?=[^\n]*(?:return|product|result|equal))[^\n]+/im,
                );
                expect(addCase, "embedded CASE report has no add regression scenario").toBeDefined();
                expect(addCase!).toMatch(/^When\b[^\n]*\badd\b[^\n]*\b1\b[^\n]*\b2\b/im);
                expect(addCase!).toMatch(
                    /^Then\b(?=[^\n]*\b3\b)(?=[^\n]*(?:return|sum|result|equal))[^\n]+/im,
                );
                expect(checkCaseShape(caseBody)).toEqual([]);
                expect(readdirSync(dir).filter((file) => file.endsWith("-plan-case.md"))).toEqual([]);
                const caseValidation = runtimeCommand(scene, [
                    join(scene.fx.root, "bin", "parax-case-validate.ts"),
                    planPath,
                ]);
                expect(caseValidation.status, caseValidation.stderr).toBe(0);
                expect(caseValidation.stdout).toContain("VALID_CASE");
                const reviewedPlanBody = readFileSync(planPath, "utf8");
                completePlanCase();

                const implementPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "implement")} and EXECUTE pipeline-mode /implement from its real entry.`,
                    "A project-level living plan with an embedded CASE report and completed autoplan records exists.",
                    "The user has already read any readiness warning and explicitly chose to continue; do not ask again.",
                    "Select and consume them through production commands; no artifact path or content is supplied.",
                    "Implement the confirmed Narrowest Wedge with TDD, run the real test suite, and leave the resulting working-tree",
                    "changes for the next workflow. Do not commit, push, create a PR, ask questions, or call subagents.",
                ].join("\n");
                expect(implementPrompt).not.toContain(planPath);
                expect(implementPrompt).not.toContain(planMarker);
                expect(implementPrompt).not.toContain(caseMarker);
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
                    testName: "complete-implement",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                });
                const completeImplement = track("complete-implement", implementResult);
                assertIsolated(implementResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(implementResult.exitReason).toBe("success");
                expect(extractParaxCommands(implementResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(implementResult, planPath)).toBe(true);
                const tddMarker = contentMarker(readFileSync(skillPath(scene, "tdd"), "utf8"),
                    /NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST/);
                expect(
                    successfulArtifactHandoffRead(implementResult, skillPath(scene, "tdd")) ||
                    productionBashOutput(implementResult, "skills/tdd/SKILL.md").includes(tddMarker),
                ).toBe(true);
                const checklistsMarker = contentMarker(readFileSync(skillPath(scene, "checklists"), "utf8"),
                    /write-time\/review-time selection is deterministic/);
                expect(
                    successfulArtifactHandoffRead(implementResult, skillPath(scene, "checklists")) ||
                    productionBashOutput(implementResult, "skills/checklists/SKILL.md").includes(checklistsMarker),
                ).toBe(true);
                for (const reference of ["testing.md", "engineering.md"]) {
                    expect(successfulArtifactHandoffRead(
                        implementResult,
                        join(scene.fx.root, "skills", "checklists", "references", reference),
                    )).toBe(true);
                }
                const tddEvidence = orderedTddCycleEvidence(implementResult, {
                    testPath: join(scene.projectRoot, "test", "math.test.js"),
                    productionPath: join(scene.projectRoot, "src", "math.js"),
                    testCommandIncludes: "bun test",
                    redOutputIncludes: ["multiply", "12", "1 fail"],
                    greenOutputIncludes: ["2 pass", "0 fail"],
                });
                expect(tddEvidence, "implement did not produce test edit → RED → source edit → GREEN evidence")
                    .not.toBeNull();
                const implementedTests = runtimeCommand(scene, ["test"]);
                expect(implementedTests.status, `${implementedTests.stdout}\n${implementedTests.stderr}`).toBe(0);
                const diff = git(scene.projectRoot, "diff", "--", "src", "test");
                const diffMarker = addedDiffMarker(diff);
                expect(readFileSync(planPath, "utf8")).toBe(reviewedPlanBody);
                const afterImplement = sourceSnapshot(scene);
                expect(afterImplement).not.toEqual(beforeAutoplan);
                expect(afterImplement.head).toBe(beforeAutoplan.head);
                expect(afterImplement.refs).toBe(beforeAutoplan.refs);
                completeImplement();

                const reviewPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "review")} and EXECUTE pipeline-mode /review from its real entry.`,
                    "The prior workflow left an uncommitted implementation in this repository. A project-level living",
                    "plan with an embedded CASE report exists. Select it yourself and review the actual branch plus working-tree diff.",
                    "No artifact path, artifact content, diff content, or expected verdict is supplied here.",
                    "Run the applicable real tests, walk every case, do not fix or edit anything, and persist the",
                    "production review ledger record. Do not ask questions or call subagents.",
                ].join("\n");
                expect(reviewPrompt).not.toContain(planPath);
                expect(reviewPrompt).not.toContain(planMarker);
                expect(reviewPrompt).not.toContain(caseMarker);
                expect(reviewPrompt).not.toContain(diffMarker);
                const reviewResult = await runSkill({
                    prompt: reviewPrompt,
                    workingDirectory: scene.projectRoot,
                    runtimeRoot: scene.fx.root,
                    availableTools: ["Read", "Grep", "Glob", "Bash"],
                    allowedTools: ["Read", "Grep", "Glob", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"],
                    maxTurns: 48,
                    timeout: 660_000,
                    model: evalsModel(),
                    testName: "complete-review",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    /**
                     * 判断生产记录是否已经写入
                     * @param _visible 未使用的可见文本
                     * @param calls 工具调用记录
                     * @returns 是否应提前停止
                     */
                    stopWhen: (_visible, calls) => reviewWriteObserved(calls, "review"),
                });
                const completeReview = track("complete-review", reviewResult);
                assertIsolated(reviewResult, scene,
                    ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(reviewResult.exitReason);
                expect(extractParaxCommands(reviewResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(reviewResult, planPath)).toBe(true);
                const reviewChecklist = join(scene.fx.root, "skills", "review", "checklist.md");
                expect(successfulArtifactHandoffRead(reviewResult, reviewChecklist)).toBe(true);
                expect(fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker);
                expect(productionBashOutput(reviewResult, "git diff")).toContain(diffMarker);
                const reviewTestOutput = productionBashOutput(reviewResult, "bun test");
                expect(reviewTestOutput).toContain("2 pass");
                expect(reviewTestOutput).toContain("0 fail");
                expect(sourceSnapshot(scene)).toEqual(afterImplement);
                expect(readFileSync(planPath, "utf8")).toBe(reviewedPlanBody);

                const reviewLedger = readLedger(scene);
                const review = reviewRecord(readLedger(scene).records);
                expect(review["plan"]).toBe(planPath.split("/").pop());
                expect(review["commit"]).toBe(reviewLedger.head);
                expect(typeof review["issues_found"]).toBe("number");
                expect(typeof review["critical"]).toBe("number");
                expect(typeof review["informational"]).toBe("number");
                expect(typeof review["quality_score"]).toBe("number");
                assertCleanCases(review, caseBody);
                expect(Object.hasOwn(review, "findings")).toBe(false);
                expect(Object.hasOwn(review, "checklists")).toBe(false);
                const reviewTimestamp = String(review["ts"] ?? "");
                expect(Number.isFinite(Date.parse(reviewTimestamp)), `invalid review timestamp: ${reviewTimestamp}`)
                    .toBe(true);
                expect(reviewLedger.records.filter((row) =>
                    ["plan-review", "plan-eng-review", "plan-case", "review"].includes(String(row["type"]))
                ).map((row) => row["type"]))
                    .toEqual(["plan-review", "plan-eng-review", "plan-case-review", "review"]);
                const afterReview = sourceSnapshot(scene);
                completeReview();

                const shipPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "ship")} and EXECUTE /ship from its real entry only through Step 1`,
                    "Review Status. Select the current plan yourself and read the production review ledger.",
                    "No plan path, artifact content, ledger path, or record content is supplied here.",
                    "Report the exact CLEARED or NOT CLEARED verdict and its reason, then stop before Step 2.",
                    "Do not run later ship sections, tests, reviews, versioning, changelog, commit, push, PR,",
                    "or ship-ledger writes. Do not ask questions or call subagents.",
                ].join("\n");
                expect(shipPrompt).not.toContain(planPath);
                expect(shipPrompt).not.toContain(planMarker);
                expect(shipPrompt).not.toContain(caseMarker);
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
                    testName: "complete-ship",
                    logDir: scene.fx.logDir,
                    env: isolatedEnv(scene),
                    /**
                     * 判断可见文本是否出现当前阶段完成标记
                     * @param visible 用户可见文本
                     * @returns 是否应提前停止
                     */
                    stopWhen: (visible) => /VERDICT:\s*CLEARED|cleared for \/ship/i.test(visible),
                });
                const completeShip = track("complete-ship", shipResult);
                assertIsolated(shipResult, scene, [
                    "Agent", "AskUserQuestion", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch",
                ]);
                expect(["success", "stopped_early"]).toContain(shipResult.exitReason);
                expect(extractParaxCommands(shipResult)).toContain("parax-plan");
                expect(extractParaxCommands(shipResult)).toContain("parax-review-log");
                expect(successfulPlanSnapshot(shipResult, planPath)).toBe(true);
                expect(fullArtifactHandoffSurface(shipResult)).toContain(reviewTimestamp);
                expect(productionBashOutput(shipResult, "parax-review-log.ts")).toContain(reviewTimestamp);
                expect(visibleAssistantText(shipResult)).toMatch(/VERDICT:\s*CLEARED|cleared for \/ship/i);
                expect(disallowedReadOnlyShipOperations({
                    toolCalls: mainSessionCalls(shipResult),
                })).toEqual([]);
                const shipCommands = mainSessionCalls(shipResult)
                    .filter((call) => call.tool === "Bash")
                    .map((call) => String(call.input["command"] ?? ""));
                expect(shipCommands.some((command) => command.includes("bun test"))).toBe(false);
                expect(sourceSnapshot(scene)).toEqual(afterReview);
                expect(readFileSync(planPath, "utf8")).toBe(reviewedPlanBody);
                expect(readLedger(scene).raw).toBe(reviewLedger.raw);
                expect(readLedger(scene).records.some((row) => row["type"] === "ship")).toBe(false);
                completeShip();
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 4_200_000);
});
