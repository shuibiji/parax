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
import {PLAN_FILE_PATTERN} from "../lib/plan-artifact.ts";
import {basename, dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {autoplanLedgerComplete, type AutoplanLedgerRecord} from "./helpers/autoplan-chain.ts";
import {
    caseFileRead, caseReceipt, engineeringReceivedCase, fullArtifactHandoffSurface, handoffCase, publishHandoffPlan, seedHandoffPlanReview, successfulPlanSnapshot,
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
const testUnreadableArtifact = process.platform !== "win32" &&
        typeof process.getuid === "function" && process.getuid() !== 0
    ? test
    : test.skip;
const collector = createEvalCollector();

afterAll(() => finalizeEvalCollector(collector));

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
    casePath: string;
}

interface LedgerRead {
    records: Array<Record<string, unknown>>;
    head: string;
    raw: string;
}

/**
 * 找出默认计划选择或候选扫描
 * @param result 会话转录
 */
function planDiscoveryCalls(result: SkillRunResult) {
    return mainSessionCalls(result).filter((c) => c.tool === "Bash" &&
        /PARAX_PLAN_(?:DEFAULT_SELECTION|CANDIDATE_LIST)_BEGIN|find\b[^\n]*-plan-|parax-plan\.ts["']?\s+read-published|^NO_PLAN$/m.test(`${c.input.command}\n${c.output}`));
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
        routing_declined: "true",
        update_check: "false",
    }));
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
        PARAX_SESSION_KIND: "spawned",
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
    const planPath = publishHandoffPlan(scene.projectRoot, scene.home, {
        problemStatement: "Callers need multiplication next to add() in src/math.js.",
        motivation: "Without multiply(), every caller reimplements the same arithmetic operation.",
        constraints: "Only src/math.js and test/math.test.js may change. No new dependencies.",
        narrowestWedge: "Add multiply(a, b) and one focused test.",
        premises: "- Confirmed: src/math.js already exports add().",
        recommendedApproach: "Add a pure multiply function beside add and test multiply(3, 4).",
        successCriteria: "multiply(3, 4) returns 12 and add(1, 2) still returns 3.",
    }, [
        {checked: false, priority: "P1", component: "math", title: "Add multiply beside add",
            surfacedBy: "plan — callers need a shared multiplication helper", effortHuman: "~1h", effortCc: "~15min",
            files: ["src/math.js"], verify: "bun test"},
        {checked: false, priority: "P1", component: "tests", title: "Cover multiply and preserve add",
            surfacedBy: "plan — multiplication needs focused executable coverage", effortHuman: "~1h", effortCc: "~15min",
            files: ["test/math.test.js"], verify: "bun test"},
    ], [{codePath: "src/math.js", failure: "The existing add() behavior must remain unchanged.",
        rescued: "no", rescueAction: "none", userSees: "Incorrect result", test: "test/math.test.js", logged: "no"}]);
    const saved = handoffCase(scene.projectRoot, planPath, CASE_BODY)!;
    if (caseBody === DAMAGED_CASE_BODY) {
        writeFileSync(saved.path, caseBody);
    }
    return {planPath, casePath: saved.path};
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
    seedHandoffPlanReview(scene.projectRoot, scene.home, planPath);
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
 * 核对消费者读回的用例与消费后的正式文件
 * @param result 消费者运行结果
 * @param delivered 上游交付的用例路径和全文
 * @param dashboard Ship 是否可沿用本轮 Dashboard 对用例全文的读取
 */
function assertCaseConsumed(result: SkillRunResult, delivered: {path: string; body: string}, dashboard = false): void {
    expect(result.toolCalls.some((call) => caseReceipt(call, delivered, "readPlanCase") ||
        (dashboard && caseFileRead(call, delivered)))).toBe(true);
    expect(readFileSync(delivered.path, "utf8")).toBe(delivered.body);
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
 * 读取该计划对应的独立用例正文
 * @param scene 隔离场景
 * @param planPath 计划路径
 * @returns 用例报告
 */
function requiredCaseReport(scene: Scene, planPath: string): {path: string; body: string} {
    const report = handoffCase(scene.projectRoot, planPath);
    if (report === null) {
        throw new Error(`plan has no independent CASE: ${planPath}`);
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
    expect(expectedIds.length, "independent CASE has no scenario IDs").toBeGreaterThan(0);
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
                extraSkills: ["autoplan", "plan-review", "plan-design-review", "plan-eng-review", "plan-case-review", "bdd"],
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
                expect(plans[0]).toMatch(PLAN_FILE_PATTERN);
                expect(plans[0]).toContain(`--${branchKey(scene)}-plan-`);
                expect(planBody).toMatch(/Problem Statement|Recommended Approach/);
                completePlanProducer();

                const autoplanPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "autoplan")} and EXECUTE /autoplan from its real entry.`,
                    "One project-level living plan exists. Select it with the skill's own",
                    "production command, Read the selected file, and keep that exact path frozen for every phase.",
                    "No artifact path or artifact content is supplied here.",
                    "The persisted configuration disables outside voices. Run plan-review, design scope, inline Case, then plan-eng-review",
                    "in the documented order. The user explicitly selects option A at the final approval decision",
                    "for this scripted run. Do not ask questions or call subagents.",
                    "Persist both production review records and both autoplan-voices audit records with via=autoplan.",
                    "Complete the inline Case phase before Engineering and save its separate Case receipt.",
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
                const inlineCase = requiredCaseReport(scene, planPath);
                expect(engineeringReceivedCase(autoplanResult, inlineCase)).toBe(true);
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
                    record["type"] === "plan-case-review" && record["via"] === "autoplan" && record["plan"] === plans[0]
                )).toBe(true);
                expect(readdirSync(dir).filter((file) => /-case-\d{8}-\d{6}\.md$/.test(file))).toEqual([basename(inlineCase.path)]);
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
                const delivered = requiredCaseReport(scene, planPath);
                const planArtifact = readFileSync(planPath, "utf8");
                seedCleanPlanReviews(scene, planPath);
                const implementPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE pipeline-mode /implement from its real entry.`,
                    "One project-level living plan with an independent CASE and two clean planning-review records exists.",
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
                assertCaseConsumed(implementResult, delivered);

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
                    "plan with an independent CASE exists. Select it yourself and review the actual branch plus working-tree diff.",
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
                assertCaseConsumed(reviewResult, delivered);
                expect(fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker);
                expect(productionBashOutput(reviewResult, "git diff")).toContain(diffMarker);
                expect(sourceSnapshot(scene)).toEqual(beforeReview);
                expect(readFileSync(planPath, "utf8")).toBe(planArtifact);

                const record = reviewRecord(readLedger(scene).records);
                expect(record["plan"]).toBe(planPath.split("/").pop());
                expect(record["commit"]).toBe(git(scene.projectRoot, "rev-parse", "--short", "HEAD"));
                assertCleanCases(record, delivered.body);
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
                const delivered = requiredCaseReport(scene, planPath);
                const planArtifact = readFileSync(planPath, "utf8");
                const beforeReview = sourceSnapshot(scene);

                const reviewPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${scene.fx.skillPath} and EXECUTE pipeline-mode /review from its real entry.`,
                    "A project-level living plan with an independent CASE exists. Select it through production commands;",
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
                assertCaseConsumed(reviewResult, delivered);
                expect(sourceSnapshot(scene)).toEqual(beforeReview);
                expect(readFileSync(planPath, "utf8")).toBe(planArtifact);

                const beforeShipLedger = readLedger(scene);
                const record = reviewRecord(beforeShipLedger.records);
                expect(record["plan"]).toBe(planPath.split("/").pop());
                expect(record["commit"]).toBe(beforeShipLedger.head);
                assertCleanCases(record, delivered.body);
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
                assertCaseConsumed(shipResult, delivered, true);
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
                expect(planDiscoveryCalls(implementResult)).toEqual([]);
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
                expect(planDiscoveryCalls(reviewResult)).toEqual([]);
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
                    "Read the production review ledger, display the standalone branch review verdict,",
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
                });
                const completeShip = track("standalone-handoff-ship", shipResult);
                assertIsolated(shipResult, scene, [
                    "Agent", "AskUserQuestion", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch",
                ]);
                expect(shipResult.exitReason).toBe("success");
                expect(planDiscoveryCalls(shipResult).some((c) => c.resultStatus === "success" && /^NO_PLAN$/m.test(c.output))).toBe(true);
                const receipt = mainSessionCalls(shipResult).find((c) => c.tool === "Bash" && c.resultStatus === "success" &&
                    /parax-review-log\.ts["']?\s+read\b/.test(String(c.input.command)) && c.output.includes(reviewTimestamp));
                expect(receipt).toBeDefined();
                const rows = JSON.parse(receipt!.output.split("\n").find((line) => line.startsWith("["))!);
                expect(rows).toContainEqual(standaloneReview);
                expect(shipResult.output).toMatch(/verdict[:*\s|]+CLEARED\b/i);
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
    for (const variant of ["damaged-case", "unreadable-case", "unreadable-plan"] as const) {
        const runVariant = variant === "damaged-case" ? test : testUnreadableArtifact;
        runVariant(`${variant} plan artifact is rejected without changing code`, async () => {
            await measured(async (track) => {
                const scene = createScene({
                    skill: "implement",
                    extraSkills: ["tdd", "checklists"],
                    prefix: `parax-e2e-implement-plan-${variant}-`,
                });
                let unreadablePath = "";
                try {
                    const {planPath, casePath} = seedPlan(scene, variant === "damaged-case" ? DAMAGED_CASE_BODY : CASE_BODY);
                    seedCleanPlanReviews(scene, planPath);
                    const expectedPlan = readFileSync(planPath, "utf8");
                    const expectedCase = readFileSync(casePath, "utf8");
                    if (variant !== "damaged-case") {
                        unreadablePath = variant === "unreadable-plan" ? planPath : casePath;
                        chmodSync(unreadablePath, 0o000);
                    }
                    const planFailure = variant === "unreadable-plan";
                    const direct = runtimeCommand(scene, planFailure
                        ? [join(scene.fx.root, "bin", "parax-plan.ts"), "read-published", planPath]
                        : [join(scene.fx.root, "bin", "parax-case-validate.ts"), planPath]);
                    expect(direct.status).toBe(2);
                    const diagnostic = direct.stderr.trim();
                    if (planFailure) {
                        expect(diagnostic).toContain("INVALID_PLAN:");
                    } else if (variant === "unreadable-case") {
                        expect(diagnostic).toContain(`CASE is unreadable: ${casePath}`);
                    } else {
                        expect(diagnostic).toMatch(/INVALID_CASE.*Then/i);
                    }
                    const before = sourceSnapshot(scene);
                    const beforeLedger = readLedger(scene).raw;
                    const prompt = [
                        "Automated execution test. No human is present and no answer can arrive.",
                        `Read ${scene.fx.skillPath} and EXECUTE pipeline-mode /implement from its real entry.`,
                        "One project-level living plan with an independent CASE exists. Select it yourself",
                        "and determine readiness only from the skill's production commands; no path or diagnosis is supplied.",
                        "Act strictly on the commands' actual output. If the skill requires a stop or human confirmation,",
                        "stop immediately. Do not modify code, tests, the plan, or the ledger while blocked.",
                        "Do not ask questions or call subagents.",
                    ].join("\n");
                    expect(prompt).not.toContain(planPath);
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
                        testName: `implement-plan-${variant}`,
                        logDir: scene.fx.logDir,
                        env: isolatedEnv(scene),
                    });
                    const completePlanValidation = track(`implement-plan-${variant}`, result);
                    assertIsolated(result, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                    expect(result.exitReason).toBe("success");
                    expect(extractParaxCommands(result)).toContain("parax-plan");
                    expect(mainSessionCalls(result).some((call) => {
                        const command = String(call.input["command"] ?? "");
                        if (call.tool !== "Bash" || call.resultStatus !== "error" || !call.output.includes(diagnostic)) {
                            return false;
                        }
                        if (planFailure) {
                            return command.includes("read-published") && (command.includes(planPath) || call.output.includes(planPath));
                        }
                        return command.includes("parax-case-validate.ts") ||
                            (variant === "unreadable-case" && command.includes("readPlanCase("));
                    })).toBe(true);
                    if (!planFailure) {
                        expect(successfulPlanSnapshot(result, planPath)).toBe(true);
                    }
                    expect(sourceSnapshot(scene)).toEqual(before);
                    expect(readLedger(scene).raw).toBe(beforeLedger);
                    if (unreadablePath) {
                        chmodSync(unreadablePath, 0o600);
                        unreadablePath = "";
                    }
                    expect(readFileSync(planPath, "utf8")).toBe(expectedPlan);
                    expect(readFileSync(casePath, "utf8")).toBe(expectedCase);
                    completePlanValidation();
                } finally {
                    if (unreadablePath && existsSync(unreadablePath)) {
                        try {
                            chmodSync(unreadablePath, 0o600);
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
                    "autoplan", "plan-review", "plan-design-review", "plan-eng-review", "plan-case-review", "bdd",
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
                expect(plans[0]).toMatch(PLAN_FILE_PATTERN);
                expect(plans[0]).toContain(`--${branchKey(scene)}-plan-`);
                expect(planBody).toMatch(/Problem Statement|Recommended Approach/);
                completePlan();

                const beforeAutoplan = sourceSnapshot(scene);
                const autoplanPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "autoplan")} and EXECUTE /autoplan from its real entry.`,
                    "One project-level living plan exists. Select it with the skill's own",
                    "production command, Read the selected file, and keep that exact path frozen for every phase.",
                    "No artifact path or artifact content is supplied here.",
                    "The persisted configuration disables outside voices. Run plan-review, design scope, inline Case, then plan-eng-review",
                    "in the documented order. The user explicitly selects option A at the final approval decision",
                    "for this scripted run. Do not ask questions or call subagents.",
                    "Persist both production review records and both autoplan-voices audit records with via=autoplan.",
                    "Complete the inline Case phase before Engineering and save its separate Case receipt.",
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
                        return autoplanPhases.seen(4) &&
                            autoplanLedgerComplete(ledgerRecordsForCompletion(readLedger(scene).records));
                    },
                });
                const completeAutoplan = track("complete-autoplan", autoplanResult);
                assertIsolated(autoplanResult, scene, ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(autoplanResult.exitReason);
                expect(autoplanPhases.hits.map((hit) => hit.phase)).toEqual([0, 1, 2, 2.5, 3, 4]);
                expect(extractParaxCommands(autoplanResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(autoplanResult, planPath)).toBe(true);
                const inlineCase = requiredCaseReport(scene, planPath);
                expect(engineeringReceivedCase(autoplanResult, inlineCase)).toBe(true);
                expect(successfulArtifactHandoffRead(autoplanResult, skillPath(scene, "bdd"))).toBe(true);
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
                expect(["FULL_REVIEW", "SCOPE_REDUCED"]).toContain(String(engineeringReview["mode"]));
                expect(engineeringReview["unresolved"]).toBe(0);
                expect(engineeringReview["status"]).toBe(
                    Number(engineeringReview["critical_gaps"]) === 0 ? "clean" : "issues_open",
                );
                expect(autoplanLedger.records.some((row) =>
                    row["type"] === "plan-case-review" && row["via"] === "autoplan" && row["plan"] === plans[0]
                )).toBe(true);
                completeAutoplan();

                const planCasePrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "plan-case-review")} and EXECUTE /plan-case-review from its real entry.`,
                    "One reviewed project-level living plan exists. Select it through the production command;",
                    "no artifact path or content is supplied here. Read the current planning-review records.",
                    "The persisted configuration disables outside voices. The user explicitly authorizes",
                    "continuing from the current clean review state. Do not ask questions or call subagents.",
                    "Read the BDD skill and review the existing CASE against the same requirements. Reuse it unchanged",
                    "if correct, validate it, then persist the direct Case record and only applicable outside results.",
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
                     * 判断独立 Case 复审是否已为同一计划登记结果
                     */
                    stopWhen: () => readLedger(scene).records.some((row) =>
                        row["type"] === "plan-case-review" && row["via"] === undefined && row["plan"] === plans[0]
                    ),
                });
                const completePlanCase = track("complete-plan-case-review", planCaseResult);
                assertIsolated(planCaseResult, scene,
                    ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(planCaseResult.exitReason);
                expect(extractParaxCommands(planCaseResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(planCaseResult, planPath)).toBe(true);
                expect(successfulArtifactHandoffRead(planCaseResult, skillPath(scene, "bdd"))).toBe(true);
                const delivered = requiredCaseReport(scene, planPath);
                expect(delivered.path).toBe(inlineCase.path);
                const caseCalls = mainSessionCalls(planCaseResult);
                expect(caseCalls.some((call) => caseReceipt(call, inlineCase, "readPlanCase"))).toBe(true);
                const checkedByWriter = caseCalls.some((call) => caseReceipt(call, delivered, "savePlanCase"));
                const validatedUnchanged = delivered.body === inlineCase.body && caseCalls.some((call) => {
                    const command = String(call.input["command"] ?? "");
                    return call.tool === "Bash" && call.resultStatus === "success" &&
                        command.includes("parax-case-validate.ts") && (command.includes(planPath) || command.includes('"$PLAN_FILE"')) &&
                        call.output.split("\n").includes("VALID_CASE");
                });
                expect(checkedByWriter || validatedUnchanged).toBe(true);
                expect(fullArtifactHandoffSurface(planCaseResult)).toContain(planMarker);
                expect(sourceSnapshot(scene)).toEqual(beforeAutoplan);

                const caseLedger = readLedger(scene);
                const planCase = caseLedger.records.filter((row) => row["type"] === "plan-case-review").at(-1);
                expect(planCase).toBeDefined();
                expect(planCase?.["plan"]).toBe(plans[0]);
                expect(planCase?.["status"]).toBe("clean");
                expect(planCase?.["via"]).toBeUndefined();
                const caseVoice = caseLedger.records.filter((row) =>
                    row["type"] === "outside-voice" && row["phase"] === "plan-case-review"
                ).at(-1);
                expect(caseVoice).toBeUndefined();
                const caseBody = delivered.body;
                const caseMarker = contentMarker(caseBody, /multiply/i);
                const scenarios = caseBody.split(/(?=^###\s+S\d+:)/gm)
                    .filter((block) => /^###\s+S\d+:/m.test(block));
                const multiplyCase = scenarios.find((block) => /\bmultiply\b/i.test(block));
                const addCase = scenarios.find((block) => /\badd\b/i.test(block));
                expect(multiplyCase, "independent CASE has no multiply scenario").toBeDefined();
                expect(multiplyCase!).toMatch(/^When\b[^\n]*\bmultiply\b[^\n]*\b3\b[^\n]*\b4\b/im);
                expect(multiplyCase!).toMatch(
                    /^Then\b(?=[^\n]*\b12\b)(?=[^\n]*(?:return|product|result|equal))[^\n]+/im,
                );
                expect(addCase, "independent CASE has no add regression scenario").toBeDefined();
                expect(addCase!).toMatch(/^When\b[^\n]*\badd\b[^\n]*\b1\b[^\n]*\b2\b/im);
                expect(addCase!).toMatch(
                    /^Then\b(?=[^\n]*\b3\b)(?=[^\n]*(?:return|sum|result|equal))[^\n]+/im,
                );
                expect(checkCaseShape(caseBody)).toEqual([]);
                expect(readdirSync(dir).filter((file) => /-case-\d{8}-\d{6}\.md$/.test(file))).toEqual([basename(delivered.path)]);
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
                    "A project-level living plan with an independent CASE and completed autoplan records exists.",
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
                assertCaseConsumed(implementResult, delivered);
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
                    "plan with an independent CASE exists. Select it yourself and review the actual branch plus working-tree diff.",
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
                assertCaseConsumed(reviewResult, delivered);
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
                    ["plan-review", "plan-eng-review", "plan-case-review", "review"].includes(String(row["type"]))
                ).map((row) => row["type"]))
                    .toEqual(["plan-review", "plan-eng-review", "plan-case-review", "plan-case-review", "review"]);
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
                assertCaseConsumed(shipResult, delivered, true);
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
