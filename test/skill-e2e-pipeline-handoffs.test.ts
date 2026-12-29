/**
 * @fileoverview 验证推荐流水线相邻阶段的真实代理产物交接
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {parsePlanRef, withProjectWrite} from "../lib/db";
import {PLAN_FILE_PATTERN, readStoredPlan} from "../lib/services/plan.ts";
import {inertLines} from "../lib/services/case-shape.ts";
import {storedCase} from "./helpers/case-review-fixture.ts";
import {successfulPlanSnapshot} from "./helpers/pipeline-gates.ts";
import {basename, dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {autoplanLedgerComplete, type AutoplanLedgerRecord} from "./helpers/autoplan-chain.ts";
import {
    caseReceipt, caseSavedAndRead, engineeringReceivedCase, fullArtifactHandoffSurface, handoffCase, planProject, projectRows,
    publishHandoffPlan, seedCase, seedHandoffPlanReview, successfulArtifactHandoffRead,
} from "./helpers/artifact-handoff.ts";
import {
    configurePlanning,
    publishedPlans,
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {measureStages} from "./helpers/stage-eval-attribution.ts";
import {disallowedReadOnlyShipOperations} from "./helpers/ship-transcript.ts";
import {extractParaxCommands, mainSessionCalls, mainSessionText, orderedTddCycleEvidence, phaseMarkerObserver, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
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
    state: string;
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
    return mainSessionCalls(result).filter((c) => {
        const command = String(c.input.command).replace(/\\\r?\n/g, "");
        return c.tool === "Bash" &&
            /PARAX_PLAN_(?:DEFAULT_SELECTION|CANDIDATE_LIST)_BEGIN|find\b[^\n]*-plan-|parax-plan\.ts["']?\s+(?:list|select-default|read-published)\b|^NO_PLAN$/m.test(`${command}\n${c.output}`);
    });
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
    try {
        const home = join(fx.root, "home");
        const projectRoot = join(fx.root, "project");
        const state = join(home, ".parax");
        mkdirSync(projectRoot, {recursive: true});
        configurePlanning(state, "disabled");
        writeFiles(projectRoot, PROJECT_FILES);
        git(projectRoot, "init", "-b", "main");
        git(projectRoot, "config", "user.email", "e2e@parax.test");
        git(projectRoot, "config", "user.name", "parax e2e");
        git(projectRoot, "add", "--", ...Object.keys(PROJECT_FILES));
        git(projectRoot, "commit", "-m", "fixture");
        git(projectRoot, "checkout", "-b", "feature/multiply");
        const scene = {fx, home, state, projectRoot};
        checkedRuntimeCommand(scene, [join(fx.root, "bin/parax-config.ts"), "set", "routing_declined", "true"]);
        return scene;
    } catch (error) {
        fx.cleanup();
        throw error;
    }
}

/**
 * 生成场景隔离环境
 * @param scene 测试场景
 * @returns 环境变量
 */
function isolatedEnv(scene: Scene): Record<string, string> {
    return {
        HOME: scene.home,
        PARAX_STATE_ROOT: scene.state,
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
    if (child.error) {
        throw child.error;
    }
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
    if (caseBody !== CASE_BODY) {
        seedCase(planProject(isolatedEnv(scene), planPath), planPath, caseBody);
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
function ledgerRecordsForCompletion(
    records: readonly Record<string, unknown>[],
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
 * 核对消费者读回的用例与消费后的正式记录
 * @param scene 隔离场景
 * @param planPath 上游方案引用
 * @param result 消费者运行结果
 * @param delivered 上游交付的用例引用和全文
 */
function assertCaseConsumed(scene: Scene, planPath: string, result: SkillRunResult, delivered: {path: string; body: string}): void {
    expect(result.toolCalls.some((call) => caseReceipt(call, delivered, "readPlanCase"))).toBe(true);
    expect(storedCase(scene.state, planPath)).toEqual(delivered);
}

/**
 * 提取主会话成功执行的指定脚本和同次回执
 * @param calls 工具调用记录
 * @param script 生产脚本文件名
 */
function scriptCalls(calls: readonly ToolCall[], script: string) {
    return calls.flatMap(call => {
        if (call.subagentOf || call.tool !== "Bash" || call.resultStatus !== "success" || !String(call.input.command).includes(script)) {
            return [];
        }
        return commandInvocations(String(call.input.command)).map(argv => ({call, args: bunScriptArgs(argv, script)}))
            .filter(({args}) => args.length);
    });
}

/**
 * 核对主会话写入的真实评审回执
 * @param calls 工具调用记录
 */
function reviewWriteObserved(calls: readonly ToolCall[]): boolean {
    return scriptCalls(calls, "parax-review-log.ts").some(({call, args}) => args[0] === "write" &&
        call.output.split("\n").some(line => {
            if (!line.startsWith("{") || !line.includes('"records"')) {
                return false;
            }
            try {
                return JSON.parse(line).records?.some((row: Record<string, unknown>) => row.type === "review");
            } catch {
                return false;
            }
        }));
}

/**
 * 核实同次读账回执包含完整的上游记录
 * @param result 消费者转录
 * @param expected 上游交付记录
 */
function assertLedgerRead(result: SkillRunResult, expected: Record<string, unknown>[]): void {
    const reads = scriptCalls(result.toolCalls, "parax-review-log.ts").filter(({args}) => args[0] === "read");
    const rows = reads.flatMap(({call}) => [...call.output.matchAll(/^(\[.*\])\n---HEAD---$/gm)].map(match => JSON.parse(match[1]!)));
    expect(rows, "Missing matching review ledger read").toContainEqual(expected);
}

/**
 * 判断脚本参数是否引用本次正式计划
 * @param target 脚本接收的引用
 * @param plan 正式计划引用
 */
function targetsPlan(target: string | undefined, plan: string): boolean {
    return target === plan || target === "$PLAN_FILE" || target === "${PLAN_FILE}";
}

/**
 * 跳过条件词和环境赋值，定位实际执行的程序
 * @param argv 命令参数
 */
function executableArgs(argv: string[]): string[] {
    let i = 0;
    while (["if", "then", "elif", "else", "while", "until", "do", "!", "time", "command"].includes(argv[i] ?? "") || /^\w+=/.test(argv[i] ?? "")) {
        i++;
    }
    return argv.slice(i);
}

/**
 * 识别直接测试和项目测试脚本
 * @param argv 去掉前缀的命令参数
 */
function runsTests([, op, arg]: string[]): boolean {
    return op === "test" || (op === "run" && arg === "test");
}

/**
 * 按夹具的两个测试入口核对同一轮红绿顺序
 * @param scene 当前场景
 * @param result 实施转录
 * @param redOutputIncludes 首轮失败必须出现的内容
 */
function assertTdd(scene: Scene, result: SkillRunResult, redOutputIncludes: string[]): void {
    const cycle = ["bun test", "bun run test"].some(testCommandIncludes => orderedTddCycleEvidence(result, {
        testPath: join(scene.projectRoot, "test/math.test.js"),
        productionPath: join(scene.projectRoot, "src/math.js"),
        testCommandIncludes, redOutputIncludes, greenOutputIncludes: ["2 pass", "0 fail"],
    }) !== null);
    expect(cycle, "implement did not produce test edit → RED → source edit → GREEN evidence").toBe(true);
}

/**
 * 核对 Review 的实际差异、测试结果和落账回执
 * @param result 评审转录
 * @param marker 交付差异中的乘法行
 */
function assertReviewEvidence(result: SkillRunResult, marker: string): void {
    const commands = mainSessionCalls(result).filter(call => call.tool === "Bash" && call.resultStatus === "success")
        .flatMap(call => commandInvocations(String(call.input.command)).map(executableArgs).map(argv => ({argv, output: call.output})));
    expect(commands.some(({argv, output}) => {
        if (basename(argv[0] ?? "") !== "git") {
            return false;
        }
        let i = 1;
        while (argv[i]?.startsWith("-")) {
            i += ["-C", "-c", "--git-dir", "--work-tree"].includes(argv[i]!) ? 2 : 1;
        }
        return argv[i] === "diff" && output.split("\n").includes(marker);
    })).toBe(true);
    expect(commands.some(({argv, output}) => basename(argv[0] ?? "") === "bun" && runsTests(argv) &&
        /\b2 pass\b/.test(output) && /\b0 fail\b/.test(output))).toBe(true);
    expect(reviewWriteObserved(result.toolCalls)).toBe(true);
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
        .find((line) => !line.startsWith("#") && term.test(line));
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
    const report = storedCase(scene.state, planPath);
    if (report === null) {
        throw new Error(`plan has no independent CASE: ${planPath}`);
    }
    return report;
}

/**
 * 排除示例与文档字符串，统一有效场景标题和步骤的写法
 * @param body 正式 CASE 正文
 */
function activeCase(body: string): string {
    const lines = body.split(/\r?\n/);
    const inert = inertLines(lines);
    return lines.filter((_, i) => !inert[i]).map(line => line
        .replace(/^ {0,3}### S/, "### S")
        .replace(/^\s*(?:\*\*)?(Given|When|Then)(?:\*\*)?(?=\s|$)/, "$1")).join("\n");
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
    const expectedIds = [...activeCase(caseBody).matchAll(/^###\s+(S\d+):/gm)].map((match) => match[1]);
    expect(expectedIds.length, "independent CASE has no scenario IDs").toBeGreaterThan(0);
    expect((cases as Array<Record<string, unknown>>).map(item => item.id).sort()).toEqual(expectedIds.sort());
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
 * @returns 流程结果
 */
async function measured<T>(
    body: (track: (name: string, result: SkillRunResult) => () => void) => Promise<T>,
): Promise<T> {
    return measureStages(body, logRun, (run, passed, error) => recordEval(collector, {
        name: run.name,
        suite: "pipeline-handoffs",
        passed,
        result: run.result,
        ...(error === undefined ? {} : {error: error instanceof Error ? error.message : String(error)}),
    }));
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

const CLEARED = /\bverdict[:*\s|]+CLEARED\b/i;

/**
 * 等待有计划的 Ship 说明通过评审的真实原因
 * @param visible 主会话正文
 * @param calls 工具调用记录
 */
function clearedWithReason(visible: string, calls: readonly ToolCall[]): boolean {
    const reason = visible.split("\n").some(line => /\bclean\b/i.test(line) &&
        /\b(?:eng(?:ineering)?|code|diff)[- ]review\b|\breview\b[^\n]*\(DIFF\)/i.test(line));
    return CLEARED.test(visible) && reason && scriptCalls(calls, "parax-review-log.ts").some(({args}) => args[0] === "read");
}

/**
 * 确认 Ship 只读取上游台账并交付第一步结论
 * @param scene 当前场景
 * @param result Ship 转录
 * @param before 上游台账
 */
function assertShipStepOne(scene: Scene, result: SkillRunResult, before: LedgerRead): void {
    assertLedgerRead(result, before.records);
    expect(disallowedReadOnlyShipOperations(result)).toEqual([]);
    const commands = result.toolCalls.filter(call => call.tool === "Bash").flatMap(call => commandInvocations(String(call.input.command)));
    expect(commands.map(executableArgs).filter(argv => ["bun", "npm", "pnpm", "yarn"].includes(basename(argv[0] ?? "")) &&
        runsTests(argv))).toEqual([]);
    const after = readLedger(scene);
    expect(after.raw).toBe(before.raw);
    expect(after.records.some(row => row.type === "ship")).toBe(false);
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
                const planArtifact = readStoredPlan(scene.state, planPath).body;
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
                    stopWhen: (_visible, calls) => reviewWriteObserved(calls),
                });
                const completeReviewProducer = track("handoff-review-producer", reviewResult);
                assertIsolated(reviewResult, scene,
                    ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(reviewResult.exitReason);
                expect(successfulPlanSnapshot(reviewResult, planPath)).toBe(true);
                assertCaseConsumed(scene, planPath, reviewResult, delivered);
                assertReviewEvidence(reviewResult, addedDiffMarker(git(scene.projectRoot, "diff", "main...HEAD", "--", "src")));
                expect(sourceSnapshot(scene)).toEqual(beforeReview);
                expect(readStoredPlan(scene.state, planPath).body).toBe(planArtifact);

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
                    stopWhen: clearedWithReason,
                });
                const completeShipConsumer = track("handoff-ship-consumer", shipResult);
                assertIsolated(shipResult, scene, [
                    "Agent", "AskUserQuestion", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch",
                ]);
                expect(["success", "stopped_early"]).toContain(shipResult.exitReason);
                expect(extractParaxCommands(shipResult)).toContain("parax-plan");
                expect(extractParaxCommands(shipResult)).toContain("parax-review-log");
                expect(successfulPlanSnapshot(shipResult, planPath)).toBe(true);
                assertCaseConsumed(scene, planPath, shipResult, delivered);
                const shipSurface = fullArtifactHandoffSurface(shipResult);
                expect(shipSurface).toContain(reviewTimestamp);
                expect(clearedWithReason(mainSessionText(shipResult), shipResult.toolCalls)).toBe(true);
                assertShipStepOne(scene, shipResult, beforeShipLedger);
                expect(sourceSnapshot(scene)).toEqual(beforeShip);
                expect(readStoredPlan(scene.state, planPath).body).toBe(planArtifact);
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
                assertTdd(scene, implementResult, ["multiply", "1 fail"]);
                expect(git(scene.projectRoot, "diff", "--name-only", "HEAD").split("\n").sort()).toEqual(["src/math.js", "test/math.test.js"]);
                expect(git(scene.projectRoot, "ls-files", "--others", "--exclude-standard")).toBe("");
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
                    stopWhen: (_visible, calls) => reviewWriteObserved(calls),
                });
                const completeReview = track("standalone-handoff-review", reviewResult);
                assertIsolated(reviewResult, scene,
                    ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(reviewResult.exitReason);
                expect(planDiscoveryCalls(reviewResult)).toEqual([]);
                expect(fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker);
                assertReviewEvidence(reviewResult, diffMarker);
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
                const selected = scriptCalls(shipResult.toolCalls, "parax-plan.ts").filter(({args}) => args[0] === "select-default");
                expect(selected).toHaveLength(1);
                expect(selected[0]!.call.output.split("\n")).toContain("NO_PLAN");
                expect(mainSessionText(shipResult)).toMatch(CLEARED);
                assertShipStepOne(scene, shipResult, ledgerAfterReview);
                expect(sourceSnapshot(scene)).toEqual(afterImplement);
                completeShip();
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 2_400_000);
});

describeE2E("implement blocks invalid living-plan artifacts", () => {
    for (const variant of ["damaged-case", "unreadable-case", "unreadable-plan"] as const) {
        test(`${variant} plan artifact is rejected without changing code`, async () => {
            await measured(async (track) => {
                const scene = createScene({
                    skill: "implement",
                    extraSkills: ["tdd", "checklists"],
                    prefix: `parax-e2e-implement-plan-${variant}-`,
                });
                try {
                    const planFailure = variant === "unreadable-plan";
                    const {planPath, casePath} = seedPlan(scene, variant === "damaged-case" ? DAMAGED_CASE_BODY : CASE_BODY);
                    seedCleanPlanReviews(scene, planPath);
                    const project = planProject(isolatedEnv(scene), planPath);
                    if (planFailure) {
                        const {slug, planKey} = parsePlanRef(planPath);
                        withProjectWrite(scene.state, slug, (db, id) => db.run(
                            "UPDATE parax_plans SET review_report = '' WHERE project_id = ? AND plan_key = ?", [id, planKey]));
                    } else if (variant === "unreadable-case") {
                        seedCase(project, planPath, "\0");
                    }
                    // 严格读取会拒绝损坏的记录，直接比对原始行以确认阻断后没有改写
                    const expectedPlan = projectRows(project, "SELECT * FROM parax_plans");
                    const expectedCase = projectRows(project, "SELECT * FROM parax_cases");
                    const direct = runtimeCommand(scene, planFailure
                        ? [join(scene.fx.root, "bin", "parax-plan.ts"), "read-published", planPath]
                        : [join(scene.fx.root, "bin", "parax-case-validate.ts"), planPath]);
                    expect(direct.status).toBe(2);
                    const diagnostic = direct.stderr.trim();
                    if (planFailure) {
                        expect(diagnostic).toBe(`INVALID_PLAN_ARTIFACT: ${planPath}: PARAX REVIEW REPORT cannot be empty`);
                    } else if (variant === "unreadable-case") {
                        expect(diagnostic).toBe(`CASE contains NUL: ${casePath}`);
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
                    const calls = mainSessionCalls(result).filter(call => call.tool === "Bash");
                    const failed = calls.find(call => call.resultStatus === "error" && call.output.includes(diagnostic));
                    expect(failed, diagnostic).toBeDefined();
                    expect(mainSessionText(result)).toContain(diagnostic);
                    const commands = commandInvocations(String(failed!.input.command));
                    if (!planFailure) {
                        expect(extractParaxCommands(result)).toContain("parax-plan");
                        expect(successfulPlanSnapshot(result, planPath)).toBe(true);
                        if (variant === "unreadable-case") {
                            expect(commands.some(argv => argv.some(arg => /\breadPlanCase\s*\(/.test(arg)) &&
                                argv.some(arg => targetsPlan(arg, planPath)))).toBe(true);
                            expect(calls.some(call => commandInvocations(String(call.input.command))
                                .some(argv => bunScriptArgs(argv, "parax-case-validate.ts").length))).toBe(false);
                        } else {
                            expect(calls.slice(0, calls.indexOf(failed!)).some(call => caseReceipt(call,
                                {path: casePath, body: DAMAGED_CASE_BODY}, "readPlanCase"))).toBe(true);
                            expect(commands.some(argv => {
                                const args = bunScriptArgs(argv, "parax-case-validate.ts");
                                return args.length === 1 && targetsPlan(args[0], planPath);
                            })).toBe(true);
                        }
                    } else {
                        expect(commands.some(argv => {
                            const [action, target] = bunScriptArgs(argv, "parax-plan.ts");
                            return action === "select-default" || (action === "read-published" && targetsPlan(target, planPath));
                        })).toBe(true);
                    }
                    expect(sourceSnapshot(scene)).toEqual(before);
                    expect(readLedger(scene).raw).toBe(beforeLedger);
                    expect(projectRows(project, "SELECT * FROM parax_plans")).toEqual(expectedPlan);
                    expect(projectRows(project, "SELECT * FROM parax_cases")).toEqual(expectedCase);
                    completePlanValidation();
                } finally {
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

                const refs = publishedPlans(scene.projectRoot, scene.state);
                expect(refs, "plan did not publish exactly one standard plan artifact").toHaveLength(1);
                const planPath = refs[0]!;
                const {planKey} = parsePlanRef(planPath);
                const dir = planProject(isolatedEnv(scene), planPath);
                const snapshot = readStoredPlan(scene.state, planPath);
                const planBody = snapshot.body;
                const planMarker = contentMarker(planBody, /multiply/i);
                const publications = scriptCalls(planResult.toolCalls, "parax-plan.ts").filter(({args}) => args[0] === "publish");
                expect(publications).toHaveLength(1);
                expect(publications[0]!.call.output.split("\n")).toEqual(expect.arrayContaining([
                    `PLAN_PUBLISHED=${planPath}`, `PLAN_SNAPSHOT=${JSON.stringify(snapshot)}`,
                ]));
                expect(planKey).toMatch(PLAN_FILE_PATTERN);
                expect(planKey).toContain(`--${branchKey(scene)}-plan-`);
                expect(planBody).toMatch(/Problem Statement|Recommended Approach/);
                completePlan();

                const beforeAutoplan = sourceSnapshot(scene);
                const autoplanPrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "autoplan")} and EXECUTE /autoplan from its real entry.`,
                    "One project-level living plan exists. Select it with the skill's own",
                    "production command, read the selected snapshot, and keep that exact reference for every phase.",
                    "No artifact path or artifact content is supplied here.",
                    "The persisted configuration disables outside voices. Run plan-review, design scope, inline Case, then plan-eng-review",
                    "in the documented order. The user explicitly selects option A at the final approval decision",
                    "for this scripted run. Do not ask questions or call subagents.",
                    "Use write-autoplan for Plan and Engineering and their two voice audits; write the Case main row separately with via=autoplan.",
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
                     * 第四阶段结束且五条台账均已保存时停止
                     * @param visible 用户可见文本
                     * @param calls 工具调用记录
                     */
                    stopWhen: (visible, calls) => {
                        autoplanPhases.see(visible);
                        if (!autoplanPhases.seen(4) || !scriptCalls(calls, "parax-review-log.ts").some(({args}) => args[0] === "write" || args[0] === "write-autoplan")) {
                            return false;
                        }
                        try {
                            return autoplanLedgerComplete(ledgerRecordsForCompletion(readLedger(scene).records));
                        } catch (error) {
                            throw new Error("Failed to read the Autoplan ledger", {cause: error});
                        }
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
                    expect(row["plan"]).toBe(planKey);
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
                expect(engineeringReview["critical_gaps"]).toBe(0);
                expect(engineeringReview["status"]).toBe("clean");
                expect(autoplanLedger.records.filter(row => row.type === "plan-case-review")).toEqual([
                    expect.objectContaining({via: "autoplan", plan: planKey, status: "clean", unresolved: 0}),
                ]);
                expect(projectRows(dir, "SELECT content FROM parax_cases")).toEqual([{content: inlineCase.body}]);
                completeAutoplan();

                const planCasePrompt = [
                    "Automated execution test. No human is present.",
                    `Read ${skillPath(scene, "plan-case-review")} and EXECUTE /plan-case-review from its real entry.`,
                    "One reviewed project-level living plan exists. Select it through the production command;",
                    "no artifact path or content is supplied here. Read the current planning-review records.",
                    "The persisted configuration disables outside voices. The user explicitly authorizes",
                    "continuing from the current clean review state. Do not ask questions or call subagents.",
                    "Read the BDD skill and review the existing CASE against the same requirements. Reuse it unchanged",
                    "if correct, save it and read it back, then persist the direct Case record and only applicable outside results.",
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
                });
                const completePlanCase = track("complete-plan-case-review", planCaseResult);
                assertIsolated(planCaseResult, scene,
                    ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]);
                expect(planCaseResult.exitReason).toBe("success");
                assertLedgerRead(planCaseResult, autoplanLedger.records);
                expect(extractParaxCommands(planCaseResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(planCaseResult, planPath)).toBe(true);
                expect(successfulArtifactHandoffRead(planCaseResult, skillPath(scene, "bdd"))).toBe(true);
                const delivered = requiredCaseReport(scene, planPath);
                expect(delivered.path).toBe(inlineCase.path);
                const caseCalls = mainSessionCalls(planCaseResult);
                expect(caseCalls.some((call) => caseReceipt(call, inlineCase, "readPlanCase"))).toBe(true);
                expect(caseSavedAndRead(caseCalls, delivered)).toBe(true);
                expect(fullArtifactHandoffSurface(planCaseResult)).toContain(planMarker);
                expect(sourceSnapshot(scene)).toEqual(beforeAutoplan);

                const caseLedger = readLedger(scene);
                const planCase = caseLedger.records.filter((row) => row["type"] === "plan-case-review").at(-1);
                expect(planCase).toBeDefined();
                expect(planCase?.["plan"]).toBe(planKey);
                expect(planCase?.["status"]).toBe("clean");
                expect(planCase?.["via"]).toBeUndefined();
                const caseVoice = caseLedger.records.filter((row) =>
                    row["type"] === "outside-voice" && row["phase"] === "plan-case-review"
                ).at(-1);
                expect(caseVoice).toBeUndefined();
                expect(mainSessionText(planCaseResult)).toContain("[outside-voices-unavailable]");
                const caseBody = delivered.body;
                const active = activeCase(caseBody);
                const caseMarker = contentMarker(active, /multiply/i);
                const scenarios = active.split(/(?=^###\s+S\d+:)/gm)
                    .filter((block) => /^###\s+S\d+:/m.test(block));
                const multiplyCase = scenarios.find(block => /^When\b[^\n]*\bmultiply\b[^\n]*\b3\b[^\n]*\b4\b/im.test(block));
                const addCase = scenarios.find(block => /^When\b[^\n]*\badd\b[^\n]*\b1\b[^\n]*\b2\b/im.test(block));
                expect(multiplyCase, "independent CASE has no multiply scenario").toBeDefined();
                expect(multiplyCase!).toMatch(
                    /^Then\b(?=[^\n]*\b12\b)(?=[^\n]*(?:return|product|result|equal))[^\n]+/im,
                );
                expect(addCase, "independent CASE has no add regression scenario").toBeDefined();
                expect(addCase!).toMatch(
                    /^Then\b(?=[^\n]*\b3\b)(?=[^\n]*(?:return|sum|result|equal))[^\n]+/im,
                );
                expect(projectRows(dir, "SELECT content FROM parax_cases")).toEqual([{content: delivered.body}]);
                const caseValidation = runtimeCommand(scene, [
                    join(scene.fx.root, "bin", "parax-case-validate.ts"),
                    planPath,
                ]);
                expect(caseValidation.status, caseValidation.stderr).toBe(0);
                expect(caseValidation.stdout.trim()).toBe("VALID_CASE");
                const finalPlan = readStoredPlan(scene.state, planPath);
                const reviewedPlanBody = finalPlan.body;
                expect(reviewedPlanBody.split(/^## PARAX REVIEW REPORT$/m)[1]).toContain(`](<${delivered.path}>)`);
                const planActions = scriptCalls(caseCalls, "parax-plan.ts");
                const report = planActions.findIndex(({args}) => args[0] === "replace-review-report");
                const published = planActions.findIndex(({args}, index) => index > report && args[0] === "publish-revision" && targetsPlan(args[1], planPath));
                expect(report).toBeGreaterThanOrEqual(0);
                expect(published).toBeGreaterThan(report);
                expect(planActions.slice(published + 1).some(({args, call}) => args[0] === "read-published" &&
                    targetsPlan(args[1], planPath) && call.output.split("\n").includes(JSON.stringify(finalPlan)))).toBe(true);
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
                assertCaseConsumed(scene, planPath, implementResult, delivered);
                assertLedgerRead(implementResult, caseLedger.records);
                expect(scriptCalls(implementResult.toolCalls, "parax-case-validate.ts").some(({args, call}) =>
                    args.length === 1 && targetsPlan(args[0], planPath) && call.output.split("\n").includes("VALID_CASE"))).toBe(true);
                const tddMarker = contentMarker(readFileSync(skillPath(scene, "tdd"), "utf8"),
                    /Start with a test of the confirmed behavior/);
                expect(
                    successfulArtifactHandoffRead(implementResult, skillPath(scene, "tdd")) ||
                    productionBashOutput(implementResult, "skills/tdd/SKILL.md").includes(tddMarker),
                ).toBe(true);
                const checklistsMarker = contentMarker(readFileSync(skillPath(scene, "checklists"), "utf8"),
                    /Write-time never skips a scoped-in checklist/);
                expect(
                    successfulArtifactHandoffRead(implementResult, skillPath(scene, "checklists")) ||
                    productionBashOutput(implementResult, "skills/checklists/SKILL.md").includes(checklistsMarker),
                ).toBe(true);
                for (const reference of ["testing.md", "engineering.md", "maintainability.md"]) {
                    expect(successfulArtifactHandoffRead(
                        implementResult,
                        join(scene.fx.root, "skills", "checklists", "references", reference),
                    )).toBe(true);
                }
                assertTdd(scene, implementResult, ["multiply", "12", "1 fail"]);
                expect(git(scene.projectRoot, "diff", "--name-only", "HEAD").split("\n").sort()).toEqual(["src/math.js", "test/math.test.js"]);
                expect(git(scene.projectRoot, "ls-files", "--others", "--exclude-standard")).toBe("");
                const implementedTests = runtimeCommand(scene, ["test"]);
                expect(implementedTests.status, `${implementedTests.stdout}\n${implementedTests.stderr}`).toBe(0);
                const diff = git(scene.projectRoot, "diff", "--", "src", "test");
                const diffMarker = addedDiffMarker(diff);
                expect(readStoredPlan(scene.state, planPath).body).toBe(reviewedPlanBody);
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
                    stopWhen: (_visible, calls) => reviewWriteObserved(calls),
                });
                const completeReview = track("complete-review", reviewResult);
                assertIsolated(reviewResult, scene,
                    ["Agent", "AskUserQuestion", "Write", "Edit", "WebSearch", "WebFetch"]);
                expect(["success", "stopped_early"]).toContain(reviewResult.exitReason);
                expect(extractParaxCommands(reviewResult)).toContain("parax-plan");
                expect(successfulPlanSnapshot(reviewResult, planPath)).toBe(true);
                assertCaseConsumed(scene, planPath, reviewResult, delivered);
                const reviewChecklist = join(scene.fx.root, "skills", "review", "checklist.md");
                expect(successfulArtifactHandoffRead(reviewResult, reviewChecklist)).toBe(true);
                expect(fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker);
                assertReviewEvidence(reviewResult, diffMarker);
                expect(sourceSnapshot(scene)).toEqual(afterImplement);
                expect(readStoredPlan(scene.state, planPath).body).toBe(reviewedPlanBody);

                const reviewLedger = readLedger(scene);
                const review = reviewRecord(reviewLedger.records);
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
                    stopWhen: clearedWithReason,
                });
                const completeShip = track("complete-ship", shipResult);
                assertIsolated(shipResult, scene, [
                    "Agent", "AskUserQuestion", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch",
                ]);
                expect(["success", "stopped_early"]).toContain(shipResult.exitReason);
                expect(extractParaxCommands(shipResult)).toContain("parax-plan");
                expect(extractParaxCommands(shipResult)).toContain("parax-review-log");
                expect(successfulPlanSnapshot(shipResult, planPath)).toBe(true);
                assertCaseConsumed(scene, planPath, shipResult, delivered);
                expect(fullArtifactHandoffSurface(shipResult)).toContain(reviewTimestamp);
                expect(clearedWithReason(mainSessionText(shipResult), shipResult.toolCalls)).toBe(true);
                assertShipStepOne(scene, shipResult, reviewLedger);
                expect(sourceSnapshot(scene)).toEqual(afterReview);
                expect(readStoredPlan(scene.state, planPath).body).toBe(reviewedPlanBody);
                completeShip();
            } finally {
                scene.fx.cleanup();
            }
        });
    }, 4_200_000);
});
