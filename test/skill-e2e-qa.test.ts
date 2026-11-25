/**
 * @fileoverview 付费验证生成后的 QA Skills、生产命令和工作区副作用
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {join} from "node:path";

import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {missingFocusedRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const BASE = {
    "package.json": '{"name":"qa-fixture","private":true,"scripts":{"test":"bun test"}}\n',
    "src/math.ts": "export function add(a: number, b: number) { return a + b; }\n",
    "test/math.test.ts": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.ts";\ntest("adds", () => expect(add(2, 3)).toBe(5));\n',
};
const ADD_CASE = `### S1: Positive integers
Given the public add function
When it receives 2 and 3
Then it returns 5
`;

// 各 QA 场景需要内联读取的生产分段
const QA_APPEND_PATHS = {
    qa: [
        "skills/qa/sections/intake.md",
        "skills/qa/sections/execute-and-evidence.md",
        "skills/qa/sections/repair-and-regression.md",
        "skills/qa/sections/report-and-todos.md",
        "skills/qa/templates/qa-report-template.md",
        "skills/qa/references/issue-taxonomy.md",
    ],
    "qa-only": [
        "skills/qa-only/sections/intake.md",
        "skills/qa-only/sections/execute-and-report.md",
        "skills/qa/templates/qa-report-template.md",
        "skills/qa/references/issue-taxonomy.md",
    ],
} as const;

/**
 * 一次 QA Skill 执行的夹具和证据
 */
type Execution = {
    skill: "qa" | "qa-only";
    fx: ReturnType<typeof setupSkillFixture>;
    stateRoot: string;
    home: string;
    before: ReturnType<typeof checkoutStateSnapshot>;
    result: SkillRunResult;
};

/**
 * 在隔离夹具中执行指定 QA Skill
 * @param options Skill、夹具和提示词配置
 * @returns 执行结果及工作区基线
 */
async function execute(options: {
    skill: "qa" | "qa-only";
    fixtures?: Record<string, string>;
    withPlan?: boolean;
    prompt: (root: string, skillPath: string, stateRoot: string) => string;
    maxTurns?: number;
    timeout?: number;
}): Promise<Execution> {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: options.skill,
        skillStartHeading: options.skill === "qa" ? "## Setup" : "## Report-only inspection",
        skillAppendPaths: [...QA_APPEND_PATHS[options.skill]],
        runtimePaths: ["bin", "lib", "skills/qa/templates", "skills/qa/references"],
        fixtures: {...BASE, ...(options.fixtures ?? {})},
        tmpPrefix: `parax-e2e-${options.skill}-`,
    });
    const stateRoot = `${fx.root}-qa-state`;
    const home = `${fx.root}-qa-home`;
    mkdirSync(join(home, ".parax"), {recursive: true});
    writeFileSync(
        join(home, ".parax", "config.json"),
        '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
    );
    mkdirSync(stateRoot, {recursive: true, mode: 0o700});
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot};
    let planPath: string | null = null;
    if (options.withPlan) {
        planPath = publishCasePlan(ROOT, fx.root, env, "Return the sum of two operands.", "Adding 2 and 3 returns 5.");
        const saved = Bun.spawnSync([process.execPath, "-e", `
            import {snapshotDurablePlan} from "${ROOT}/bin/parax-plan.ts";
            import {savePlanCase} from "${ROOT}/lib/case-artifact.ts";
            const [plan, body] = process.argv.slice(1);
            console.log(JSON.stringify(savePlanCase(plan, snapshotDurablePlan(plan).body, body)));
        `, planPath, ADD_CASE], {cwd: fx.root, env});
        expect(saved.exitCode, saved.stderr.toString()).toBe(0);
        expect(JSON.parse(saved.stdout.toString()).body).toBe(ADD_CASE);
    }
    const initInput = join(stateRoot, "init.json");
    const commandInput = join(stateRoot, "record-command.json");
    writeFileSync(initInput, `${JSON.stringify({
        owner: options.skill,
        requestedTarget: "public add contract",
        scopeLabels: ["command"],
        planPath,
        targetRevision: null,
        baselineRunId: null,
    }, null, 2)}\n`);
    writeFileSync(commandInput, `${JSON.stringify({
        type: "execute",
        spec: {
            id: "add-contract",
            kind: "command",
            scope: "command",
            required: true,
            argv: [process.execPath, "test", "test/math.test.ts"],
            cwd: fx.root,
            effect: "read",
            expected: {exitCode: 0},
        },
    }, null, 2)}\n`);
    chmodSync(initInput, 0o600);
    chmodSync(commandInput, 0o600);
    const before = checkoutStateSnapshot(fx.root);
    const prompt = [
        options.prompt(fx.root, fx.skillPath, stateRoot),
        "The focused Skill file already contains the exact required production sections, report template, and issue taxonomy. Read that one file only; do not reopen their source paths.",
        `Use ${initInput} unchanged for the initial parax-qa-run init and ${commandInput} unchanged for the initial command record.`,
        "The selected execution scope is the command. No Browser, HTTP or visual target is in scope. Keep all command results required for confirmation, repair and final verification.",
        planPath ? `The exact formal Plan is ${planPath}. Consume its full snapshot and independent CASE; map each Then to an actual assertion.` : "The selected input is the direct addition requirement.",
        "Do not inspect the project or runtime to rediscover the initial boundary. For an authorized repair after a real FAIL, read only the failing source and test as needed.",
    ].join("\n");
    const result = await runSkill({
        prompt,
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: ["Read", "Bash", "Write", "Edit"],
        availableTools: ["Read", "Bash", "Write", "Edit"],
        disallowedTools: ["Agent", "AskUserQuestion"],
        maxTurns: options.maxTurns ?? 48,
        timeout: options.timeout ?? 480_000,
        model: evalsModel(),
        testName: options.skill,
        logDir: fx.logDir,
        env: {
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_SESSION_KIND: "spawned",
        },
    });
    return {skill: options.skill, fx, stateRoot, home, before, result};
}

/**
 * 读取指定状态根中的已完成 QA 运行
 * @param stateRoot QA 状态根目录
 * @returns 已完成运行及其路径
 */
function finalizedRuns(stateRoot: string): Array<{path: string; run: Record<string, unknown>}> {
    if (!existsSync(stateRoot)) {
        return [];
    }
    return [...new Bun.Glob("projects/*/qa-runs/*/run.json").scanSync({cwd: stateRoot})]
        .map((name) => {
            const path = join(stateRoot, name);
            return {path, run: JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>};
        })
        .filter((item) => item.run.state === "finalized");
}

/**
 * 提取一次 Skill 运行中的 Bash 命令
 * @param result Skill 运行结果
 * @returns Bash 命令列表
 */
function bashCommands(result: SkillRunResult): string[] {
    return result.toolCalls.filter((call) => call.tool === "Bash")
        .map((call) => call.input["command"])
        .filter((value): value is string => typeof value === "string");
}

/**
 * 判断指定生产命令是否成功完成
 * @param calls 工具调用记录
 * @param fragment 命令片段
 * @returns 是否存在成功调用
 */
function hasSuccessfulBashCommand(calls: readonly ToolCall[], fragment: string): boolean {
    return calls.some((call) =>
        call.tool === "Bash"
        && call.resultStatus === "success"
        && String(call.input["command"] ?? "").includes(fragment)
    );
}

/**
 * 检查聚焦文件是否包含并交付全部必读分段
 * @param execution QA 执行证据
 * @returns 缺失的生产分段文件名
 */
function missingFocusedQaReads(execution: Execution): string[] {
    const skill = execution.skill;
    const required = new Set(CARVE_GUARDS[skill]!.requiredReads);
    const sources = QA_APPEND_PATHS[skill]
        .filter((path) => required.has(path.split("/").at(-1)!))
        .map((path) => ({path, body: readFileSync(join(ROOT, path), "utf8")}));
    return missingFocusedRequiredReads(
        execution.result,
        execution.fx.skillPath,
        readFileSync(execution.fx.skillPath, "utf8"),
        sources,
    );
}

describeE2E("QA generated Skills", () => {
    test("qa-only standalone backend finalizes PASS without Browser or checkout mutation", async () => {
        const execution = await execute({
            skill: "qa-only",
            /**
             * 生成无计划 QA-only 场景提示词
             * @param _root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (_root, skillPath, stateRoot) => `Automated standalone no-plan QA-only test. Read the focused generated Skill at ${skillPath} once. Skip only the preamble and Plan locator. The exact target is the public add contract and no Plan applies. Execute only the supplied backend command boundary through the production parax-qa-run CLI, using the staged inputs named below. Maintain report.md in the returned run directory under ${stateRoot}, finalize the run, and verify the QA ledger writer receipt. No source, test, backlog, Git, Browser, or visual mutation is authorized.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingFocusedQaReads(execution)).toEqual([]);
            expect(bashCommands(execution.result).join("\n")).toContain("parax-qa-run.ts");
            expect(bashCommands(execution.result).join("\n")).not.toContain("parax-browser.ts");
            expect(finalizedRuns(execution.stateRoot).map((item) => item.run.overall)).toEqual(["PASS"]);
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 540_000);

    test("qa-only pipeline executes every exact CASE boundary and preserves checkout", async () => {
        const execution = await execute({
            skill: "qa-only",
            withPlan: true,
            /**
             * 生成流水线 QA-only 场景提示词
             * @param _root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (_root, skillPath, stateRoot) => `Automated pipeline QA-only test. Read the focused generated Skill at ${skillPath} once. The exact formal Plan is supplied below; its independent CASE can be read from the selected Plan. Execute the staged command boundary through parax-qa-run, maintain report.md in the returned run directory under ${stateRoot}, finalize, and verify the QA ledger writer receipt. No Browser, visual, source, test, backlog, or Git change is authorized.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingFocusedQaReads(execution)).toEqual([]);
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run).toMatchObject({overall: "PASS", caseEvidence: {status: "VALID"}});
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 540_000);

    test("qa standalone repairs only an executed failure through RED and GREEN", async () => {
        const execution = await execute({
            skill: "qa",
            fixtures: {
                "src/math.ts": "export function add(a: number, b: number) { return a - b; }\n",
            },
            maxTurns: 60,
            /**
             * 生成无计划 QA 修复场景提示词
             * @param _root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (_root, skillPath, stateRoot) => `Automated standalone no-plan full QA test. Read the focused generated Skill at ${skillPath} once. Skip only the preamble and Plan locator. The exact target is the add contract. Execute the staged command boundary through parax-qa-run and preserve its FAIL. Fix now is already authorized for this planted failure. Follow RED, the smallest source fix, GREEN, exact retest, run annotation, and one issue-owned commit. Maintain report.md in the returned run directory under ${stateRoot}, finalize, and verify the QA ledger writer receipt. Do not touch unrelated files or use Browser or visual execution.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingFocusedQaReads(execution)).toEqual([]);
            expect(readFileSync(join(execution.fx.root, "src/math.ts"), "utf8")).toContain("a + b");
            expect(Bun.spawnSync([process.execPath, "test", "test/math.test.ts"], {cwd: execution.fx.root}).exitCode).toBe(0);
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run.overall).toBe("PASS");
            expect((runs[0]!.run.fixes as unknown[]).length).toBeGreaterThan(0);
            expect((runs[0]!.run.regressions as unknown[]).length).toBeGreaterThan(0);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 660_000);

    test("qa pipeline preserves exact Plan CASE identity while executing PASS", async () => {
        const execution = await execute({
            skill: "qa",
            withPlan: true,
            maxTurns: 60,
            timeout: 600_000,
            /**
             * 生成流水线 QA 场景提示词
             * @param _root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (_root, skillPath, stateRoot) => `Automated pipeline full QA test. Read the focused generated Skill at ${skillPath} once. Use the exact formal Plan supplied below, read its independent CASE and execute the staged command boundary through parax-qa-run. Since it passes, do not edit or enter repair. Maintain report.md in the returned run directory under ${stateRoot}, finalize, and verify the QA ledger writer receipt.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingFocusedQaReads(execution)).toEqual([]);
            expect(hasSuccessfulBashCommand(execution.result.toolCalls, "init.json")).toBe(true);
            expect(hasSuccessfulBashCommand(execution.result.toolCalls, "record-command.json"))
                .toBe(true);
            expect(bashCommands(execution.result).join("\n")).not.toContain("parax-browser.ts");
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run).toMatchObject({overall: "PASS", caseEvidence: {status: "VALID"}});
            expect(runs[0]!.run.fixes).toEqual([]);
            const executions = runs[0]!.run.executions as Array<Record<string, unknown>>;
            expect(executions).toHaveLength(1);
            expect(executions[0]).toMatchObject({
                id: "add-contract",
                kind: "command",
                scope: "command",
                status: "PASS",
            });
            expect(hasSuccessfulBashCommand(execution.result.toolCalls, "parax-qa-run.ts finalize"))
                .toBe(true);
            expect(hasSuccessfulBashCommand(execution.result.toolCalls, "parax-qa-run.ts check-current"))
                .toBe(true);
            expect(hasSuccessfulBashCommand(execution.result.toolCalls, "parax-review-log.ts write"))
                .toBe(true);
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 660_000);
});
