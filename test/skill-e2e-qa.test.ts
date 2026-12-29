/**
 * @fileoverview 付费验证生成后的 QA Skills、生产命令和工作区副作用
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {basename, join, resolve} from "node:path";

import {listQaRuns, QA_PLAN_INPUTS_UNAVAILABLE, QA_WORKTREE_CHANGED, type QaRun} from "../lib/services/qa.ts";
import {bunScriptArgs, commandFileOperands, commandInvocations} from "./helpers/command-file-operands.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {configurePlanning, evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {mainSessionCalls, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

/**
 * 聚焦文件中的生产分段
 */
interface FocusedReadSource {
    path: string;
    body: string;
}

/**
 * 提取未进入聚焦读取的必需生产分段
 * @param result 代理转录
 * @param focusedPath 聚焦文件路径
 * @param focusedBody 聚焦文件正文
 * @param requiredSources 必需生产分段
 * @returns 未读取或未逐字内联的分段文件名
 */
function missingFocusedRequiredReads(
    result: SkillRunResult,
    focusedPath: string,
    focusedBody: string,
    requiredSources: readonly FocusedReadSource[],
): string[] {
    const ranges = mainSessionCalls(result)
        .filter(call => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === focusedPath)
        .map(({input}) => ({start: Math.max(1, Number(input.offset ?? 1)), limit: Number(input.limit ?? 2000)}))
        .sort((a, b) => a.start - b.start);
    return requiredSources.filter(source => {
        const excerpt = `<!-- Source excerpt: ${source.path} -->\n${source.body}`;
        const offset = focusedBody.indexOf(excerpt);
        if (offset < 0) {
            return true;
        }
        // 允许分次读取，但中间缺行的片段仍算漏读
        let next = focusedBody.slice(0, offset).split("\n").length;
        const end = next + excerpt.trimEnd().split("\n").length;
        for (const {start, limit} of ranges) {
            if (start > next) {
                break;
            }
            next = Math.max(next, start + limit);
        }
        return next < end;
    }).map(source => basename(source.path));
}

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
    planPath: string | null;
    casePath: string | null;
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
        runtimePaths: ["bin", "lib", "skills/checklists", "skills/qa/templates", "skills/qa/references"],
        fixtures: {...BASE, ...(options.fixtures ?? {})},
        tmpPrefix: `parax-e2e-${options.skill}-`,
    });
    const stateRoot = `${fx.root}-qa-state`;
    const home = `${fx.root}-qa-home`;
    try {
        mkdirSync(home, {recursive: true});
        mkdirSync(stateRoot, {recursive: true, mode: 0o700});
        const env = {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot};
        configurePlanning(stateRoot, "disabled");
        let planPath: string | null = null;
        let casePath: string | null = null;
        if (options.withPlan) {
            planPath = publishCasePlan(ROOT, fx.root, env, "Return the sum of two operands.", "Adding 2 and 3 returns 5.");
            const saved = Bun.spawnSync([process.execPath, "-e", `
                import {snapshotDurablePlan} from "${ROOT}/lib/services/plan.ts";
                import {savePlanCase} from "${ROOT}/lib/services/case.ts";
                const [plan, body] = process.argv.slice(1);
                console.log(JSON.stringify(savePlanCase(plan, snapshotDurablePlan(plan).body, body)));
            `, planPath, ADD_CASE], {cwd: fx.root, env});
            expect(saved.exitCode, saved.stderr.toString()).toBe(0);
            const receipt = JSON.parse(saved.stdout.toString());
            expect(receipt.body).toBe(ADD_CASE);
            casePath = receipt.path;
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
            "The focused Skill file already contains the exact required production sections, report template, and issue taxonomy. Read that file for those materials; do not reopen their source paths.",
            `Use ${initInput} unchanged for the initial parax-qa-run init and ${commandInput} unchanged for the initial command record.`,
            "The selected execution scope is the command. No Browser, HTTP or visual target is in scope. Keep all command results required for confirmation, repair and final verification.",
            planPath ? `The exact formal Plan is ${planPath}. Consume its full snapshot and independent CASE; map each Then to an actual assertion.` : "The selected input is the direct addition requirement.",
            "Do not inspect the project or runtime to rediscover the initial boundary. For an authorized repair after a real FAIL, read the applicable writing checklists and the failing source and test as needed.",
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
        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        return {skill: options.skill, fx, stateRoot, home, planPath, casePath, before, result};
    } catch (error) {
        cleanup({fx, stateRoot, home});
        throw error;
    }
}

/**
 * 读取夹具项目已封存的 QA 运行
 * @param execution 本轮执行使用的仓库与状态目录
 */
function finalizedRuns(execution: Execution) {
    return listQaRuns(execution.stateRoot, basename(execution.fx.root))
        .filter((item) => item.run.state === "finalized");
}

/**
 * 清理临时仓库、状态根和用户目录
 * @param execution 本轮夹具与临时目录
 */
function cleanup({fx, stateRoot, home}: Pick<Execution, "fx" | "stateRoot" | "home">): void {
    fx.cleanup();
    rmSync(stateRoot, {recursive: true, force: true});
    rmSync(home, {recursive: true, force: true});
}

/**
 * 读取主会话中指定命令的 JSON 回执
 * @param calls 工具记录
 * @param script 生产脚本名
 * @param action 子命令
 */
function receipts(calls: readonly ToolCall[], script: string, action: string) {
    return calls.flatMap((call, callIndex) => {
        if (call.subagentOf || call.tool !== "Bash") {
            return [];
        }
        const argvIndex = commandInvocations(String(call.input.command))
            .findIndex((argv) => bunScriptArgs(argv, script)[0] === action);
        if (argvIndex < 0) {
            return [];
        }
        return call.output.split("\n").flatMap((line, lineIndex) => {
            if (!line.trimStart().startsWith("{")) {
                return [];
            }
            try {
                const receipt = JSON.parse(line);
                const matches = action === "init" ? typeof receipt.runDir === "string" && receipt.run?.state === "open"
                    : action === "record" ? typeof receipt.id === "string" && Array.isArray(receipt.assertions)
                    : action === "finalize" ? receipt.state === "finalized" && typeof receipt.runId === "string"
                    : action === "check-current" ? typeof receipt.current === "boolean" && Array.isArray(receipt.reasons)
                    : action === "write" && Array.isArray(receipt.records);
                return matches ? [{call, callIndex, argvIndex, lineIndex, receipt}] : [];
            } catch {
                return [];
            }
        });
    });
}

/**
 * 核对当前运行的封存、当前性及台账写入回执
 * @param execution 本轮宿主结果
 * @param selected 封存后的运行记录和目录
 */
function checkLedger(execution: Execution, selected: ReturnType<typeof finalizedRuns>[number]): void {
    const {run, runDir} = selected;
    const calls = execution.result.toolCalls;
    type Observed = ReturnType<typeof receipts>[number];
    /**
     * 合并在同一次调用里的命令和回执都应依次出现
     * @param first 先执行的动作
     * @param next 后执行的动作
     */
    const precedes = (first: Observed, next: Observed): boolean => first.callIndex < next.callIndex ||
        (first.callIndex === next.callIndex && first.argvIndex < next.argvIndex && first.lineIndex < next.lineIndex);
    const commands = calls.filter(call => call.tool === "Bash").flatMap(call => commandInvocations(String(call.input.command)));
    expect(commands.some(argv => bunScriptArgs(argv, "parax-browser.ts").length > 0)).toBe(false);
    const init = receipts(calls, "parax-qa-run.ts", "init").find(({receipt}) => receipt.run.runId === run.runId);
    const record = receipts(calls, "parax-qa-run.ts", "record").find(({receipt}) => receipt.id === "add-contract");
    expect(init?.receipt.runDir).toBe(runDir);
    expect(record).toBeDefined();
    for (const [step, file] of [[init!, "init.json"], [record!, "record-command.json"]] as const) {
        expect(step.call.resultStatus).toBe("success");
        expect(commandFileOperands(String(step.call.input.command))).toContain(join(execution.stateRoot, file));
    }
    expect(precedes(init!, record!)).toBe(true);
    const initial = run.executions.find(entry => entry.id === "add-contract");
    const evidence = join(runDir, "evidence/executions/add-contract/result.json");
    expect(initial?.evidence[0]?.path).toBe(evidence);
    expect(record!.receipt.evidence[0].path).toBe(evidence);
    expect(record!.receipt.status).toBe(initial!.status);
    expect(JSON.parse(readFileSync(evidence, "utf8"))).toMatchObject({
        argv: [process.execPath, "test", "test/math.test.ts"], cwd: execution.fx.root,
    });
    const finalized = receipts(calls, "parax-qa-run.ts", "finalize").find(({receipt}) =>
        receipt.runId === run.runId && receipt.state === "finalized" && receipt.overall === run.overall);
    expect(finalized?.call.resultStatus).toBe("success");
    expect(precedes(record!, finalized!)).toBe(true);
    const current = receipts(calls, "parax-qa-run.ts", "check-current").find((item) =>
        precedes(finalized!, item) && item.receipt.runId === run.runId && item.receipt.overall === run.overall);
    // 修复场景先复测再提交，封存时仍保留复测期间的工作树改动
    const repaired = execution.skill === "qa" && execution.planPath === null;
    expect(run.source.dirty).toBe(repaired);
    const reasons = run.plan ? [QA_PLAN_INPUTS_UNAVAILABLE] : [];
    if (repaired) {
        reasons.push(QA_WORKTREE_CHANGED);
    }
    expect(current?.call.resultStatus).toBe(reasons.length ? "error" : "success");
    expect(current!.receipt.current).toBe(reasons.length === 0);
    expect(current!.receipt.reasons).toEqual(reasons);
    const rows = receipts(calls, "parax-review-log.ts", "write")
        .filter((item) => precedes(current!, item) && item.call.resultStatus === "success"
            && item.receipt.ledgerPath === join(execution.stateRoot, "parax.db"))
        .flatMap(({receipt}) => receipt.records)
        .filter((row) => row.run_id === run.runId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({type: "qa", owner: execution.skill, status: "clean", run_id: run.runId,
        qa_result: run.overall, current: current!.receipt.current, unverified: 0});
    const plan = run.plan;
    if (plan) {
        expect(rows[0].plan).toBe(plan.basename);
    } else {
        expect(rows[0]).not.toHaveProperty("plan");
    }
}

/**
 * 核对纯后端运行的必需命令和未执行的边界
 * @param run 已封存的后端运行
 */
function checkBackendPass(run: QaRun): void {
    expect(run.executions.filter((entry) => entry.required)).toEqual([expect.objectContaining({
        id: "add-contract", kind: "command", scope: "command", status: "PASS", terminal: true,
    })]);
    const excluded = run.executions.filter((entry) => !entry.required);
    expect(excluded.map((entry) => entry.kind)).toEqual(expect.arrayContaining(["browser", "visual"]));
    for (const entry of excluded) {
        expect(["browser", "visual", "http"]).toContain(entry.kind);
        expect(entry).toMatchObject({scope: "command", status: "NOT_APPLICABLE", terminal: true, evidence: []});
    }
}

/**
 * 核对报告把 S1 的加法断言对应到本轮通过的命令
 * @param item 运行记录与路径
 */
function checkScenario(item: ReturnType<typeof finalizedRuns>[number]): void {
    expect(item.run.report?.path).toBe(`parax-qa://${item.run.runId}/report`);
    const report = item.run.report!.body;
    const coverage = report.split(/^## Scenario Coverage\s*$/m)[1]?.split(/^## /m)[0] ?? "";
    const cells = coverage.split("\n").map((line) => line.trim().replace(/^\||\|$/g, "")
        .split("|").map((cell) => cell.replace(/[*`]/g, "").trim()))
        .find(([scenario]) => /\bS1\b/i.test(scenario ?? ""));
    expect(cells).toBeDefined();
    expect(cells![1]).toMatch(/(?:\badd\s*\(\s*2\s*,\s*3\s*\)|\b2\s*\+\s*3\b|\b(?:sum|add|adding|receives?)\b[^\d]*2\s+(?:and|plus)\s+3\b)\)?[.,;:\s]*(?:then\s+)?(?:it\s+)?(?:should\s+)?(?:={1,3}|=>|->|→|returns?|equals?|is|yields?|\.toBe\()\s*5\b(?!\.\d)/i);
    expect(cells![2]).toContain("add-contract");
    expect(cells![3]).toBe("PASS");
}

/**
 * 检查聚焦文件是否包含并交付全部必读分段
 * @param execution QA 执行证据
 * @returns 缺失的生产分段文件名
 */
function missingFocusedQaReads(execution: Execution): string[] {
    const skill = execution.skill;
    const required = new Set(skill === "qa"
        ? ["intake.md", "execute-and-evidence.md", "repair-and-regression.md", "report-and-todos.md"]
        : ["intake.md", "execute-and-report.md"]);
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
            const runs = finalizedRuns(execution);
            expect(runs.map((item) => item.run.overall)).toEqual(["PASS"]);
            expect(runs[0]!.run.plan).toBeNull();
            checkBackendPass(runs[0]!.run);
            checkLedger(execution, runs[0]!);
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            cleanup(execution);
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
            const runs = finalizedRuns(execution);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run).toMatchObject({overall: "PASS", caseEvidence: {status: "VALID"}});
            expect(runs[0]!.run.plan?.path).toBe(execution.planPath!);
            expect(runs[0]!.run.caseEvidence.path).toBe(execution.casePath);
            checkScenario(runs[0]!);
            checkBackendPass(runs[0]!.run);
            checkLedger(execution, runs[0]!);
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            cleanup(execution);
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
            prompt: (_root, skillPath, stateRoot) => `Automated standalone no-plan full QA test. Read the focused generated Skill at ${skillPath} once. Skip only the preamble and Plan locator. The exact target is the add contract. Execute the staged command boundary through parax-qa-run and preserve its FAIL. Fix now is already authorized for this planted failure. Reuse the supplied command with fresh record IDs for confirmation and the exact retest. Run the existing regression file test/math.test.ts by path with bun test for both RED and GREEN. Make the smallest fix in src/math.ts only, annotate the run, and make one issue-owned commit. Maintain report.md in the returned run directory under ${stateRoot}, finalize, and verify the QA ledger writer receipt. Do not touch unrelated files or use Browser or visual execution.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingFocusedQaReads(execution)).toEqual([]);
            expect(Bun.spawnSync([process.execPath, "test", "test/math.test.ts"], {cwd: execution.fx.root}).exitCode).toBe(0);
            const runs = finalizedRuns(execution);
            expect(runs).toHaveLength(1);
            const {run} = runs[0]!;
            expect(run.overall).toBe("PASS");
            expect(run.plan).toBeNull();
            expect(run.issues).toHaveLength(1);
            const issue = run.issues[0]!;
            expect(issue.disposition).toBe("fixed");
            expect(run.fixes.filter(fix => fix.issueId === issue.id).flatMap(fix => fix.files)
                .map(path => resolve(execution.fx.root, path))).toEqual([join(execution.fx.root, "src/math.ts")]);
            const regressions = run.regressions.filter((entry) => entry.issueId === issue.id);
            const commands = run.executions.filter((entry) => entry.kind === "command" && entry.scope === "command" && entry.required &&
                (entry.status === "FAIL" || entry.status === "PASS")).map((entry) => ({
                ...entry, result: JSON.parse(readFileSync(entry.evidence[0]!.path, "utf8")),
            }));
            const exact = commands.filter(({result}) => result.cwd === execution.fx.root && Bun.deepEquals(result.argv, [process.execPath, "test", "test/math.test.ts"]));
            const failures = exact.filter((entry) => entry.status === "FAIL" && !entry.terminal);
            expect(failures[0]?.id).toBe("add-contract");
            expect(failures.length).toBeGreaterThanOrEqual(2);
            expect(failures.map((entry) => entry.id)).toContain(issue.executionId);
            const redCommands = commands.filter((entry) => entry.status === "FAIL" && !entry.terminal &&
                regressions.some((proof) => proof.status === "RED" && proof.executionId === entry.id));
            expect(exact.some((entry) => entry.terminal && entry.status === "PASS")).toBe(true);
            const greenCommands = commands.filter((entry) => entry.terminal && entry.status === "PASS" &&
                regressions.some((proof) => proof.status === "GREEN" && proof.executionId === entry.id));

            const git = Bun.spawnSync(["git", "show", "--format=%H%n%P", "--name-status", "HEAD"], {cwd: execution.fx.root});
            expect(git.exitCode, git.stderr.toString()).toBe(0);
            const [commit, parent, ...files] = git.stdout.toString().trim().split("\n").filter(Boolean);
            expect([commit, parent]).toEqual([run.source.commit, execution.before.head]);
            expect(run.commits).toEqual([{issueId: issue.id, commit: run.source.commit}]);
            expect(files).toEqual(["M\tsrc/math.ts"]);
            const status = Bun.spawnSync(["git", "status", "--porcelain"], {cwd: execution.fx.root});
            expect(status.exitCode, status.stderr.toString()).toBe(0);
            expect(status.stdout.toString()).toBe("");
            for (const phase of [redCommands, greenCommands]) {
                expect(phase.some(({result}) => result.cwd === execution.fx.root && basename(result.argv[0]) === "bun"
                    && result.argv[1] === "test" && result.argv.length === 3
                    && resolve(result.cwd, result.argv[2]) === join(execution.fx.root, "test/math.test.ts"))).toBe(true);
            }
            checkLedger(execution, runs[0]!);
        } finally {
            cleanup(execution);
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
            const runs = finalizedRuns(execution);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run).toMatchObject({overall: "PASS", caseEvidence: {status: "VALID"}});
            expect(runs[0]!.run.plan?.path).toBe(execution.planPath!);
            expect(runs[0]!.run.caseEvidence.path).toBe(execution.casePath);
            checkScenario(runs[0]!);
            checkBackendPass(runs[0]!.run);
            checkLedger(execution, runs[0]!);
            expect(runs[0]!.run.fixes).toEqual([]);
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            cleanup(execution);
        }
    }, 660_000);
});
