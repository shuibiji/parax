/**
 * @fileoverview 验证生成的 Codex Skill 正确处理生产恢复状态
 */
import {randomUUID} from "node:crypto";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {join} from "node:path";
import {afterAll, describe, expect, test} from "bun:test";

import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractSectionReads, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {buildHermeticEnv} from "./helpers/hermetic-env.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {applyConfigChanges} from "../lib/config/store.ts";
import {withParaxDbReadOnly} from "../lib/db";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";

const ROOT = join(import.meta.dir, "..");
const OLD_SESSION_ID = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c";
const NEW_SESSION_ID = "029f27c7-1181-7fe3-9bc8-fb2f7b9bb90d";
const FOLLOW_UP = "Which single next action follows from the previous Codex analysis?";
const ORIGINAL_CONTEXT = "ORIGINAL_CONTEXT=README.md describes the recovery fixture.";
const FORBIDDEN_TOOLS = [
    "Agent", "AskUserQuestion", "Edit", "Write", "WebFetch", "WebSearch",
] as const;
const SELECTED_CASE = process.env["PARAX_CODEX_RECOVERY_CASE"]?.trim() ?? "";
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

const SCENARIOS = ["partial", "no-content", "stale", "auth", "pointer-read"] as const;
type Scenario = typeof SCENARIOS[number];
if (evalsEnabled("periodic") && SELECTED_CASE && !SCENARIOS.some((name) => name === SELECTED_CASE)) {
    throw new Error(`Unknown PARAX_CODEX_RECOVERY_CASE: ${SELECTED_CASE}`);
}

type CapturedCall = {
    args: string[];
    cwd: string;
    stdin: string;
    saveSession: string;
    explicit: string;
    pointerExists: boolean;
};

type ScenarioContext = {
    fx: SkillFixture;
    pointerPath: string;
    pointerBefore: string;
    callLog: string;
    partialEvidence: string;
    traceEvidence: string;
    freshEvidence: string;
    result: SkillRunResult;
};

/**
 * 判断恢复场景是否启用
 * @param scenario 恢复场景
 * @returns 是否启用
 */
function recoveryEnabled(scenario: Scenario): boolean {
    return evalsEnabled("periodic") && (!SELECTED_CASE || SELECTED_CASE === scenario);
}

const partialTest = recoveryEnabled("partial") ? test : test.skip;
const noContentTest = recoveryEnabled("no-content") ? test : test.skip;
const staleTest = recoveryEnabled("stale") ? test : test.skip;
const authTest = recoveryEnabled("auth") ? test : test.skip;
const pointerReadTest = recoveryEnabled("pointer-read") ? test : test.skip;

/**
 * 在夹具仓库中执行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
}

/**
 * 计算夹具项目标识
 * @param fx Skill 夹具
 * @param home 隔离主目录
 * @returns 项目标识
 */
function fixtureSlug(fx: SkillFixture, home: string): string {
    const result = Bun.spawnSync([process.execPath, join(fx.root, "bin", "parax-slug.ts")], {
        cwd: fx.root,
        env: buildHermeticEnv(process.env, {}, {HOME: home, TMPDIR: home, PARAX_PROJECT_SLUG: "", PARAX_STATE_ROOT: join(home, ".parax")}, {credentials: "none"}),
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
}

/**
 * 写入按场景返回结果的 Codex 模拟命令
 * @param options 模拟命令路径、场景和证据
 */
function writeFakeCodex(options: {
    path: string;
    scenario: Scenario;
    callLog: string;
    pointerPath: string;
    partialEvidence: string;
    traceEvidence: string;
    freshEvidence: string;
}): void {
    writeFileSync(options.path, `#!${process.execPath}
/**
 * @fileoverview 按恢复场景应答预检并记录实际业务请求
 */
import {appendFileSync, existsSync} from "node:fs";

const args = process.argv.slice(2);
if (args[0] === "--version") {
    console.log("codex-cli 1.0.0");
    process.exit(0);
}
const stdin = await Bun.stdin.text();
if (args.includes("--skip-git-repo-check") && stdin === "Reply OK") {
    console.log("OK");
    process.exit(0);
}
appendFileSync(${JSON.stringify(options.callLog)}, JSON.stringify({
    args,
    cwd: process.cwd(),
    stdin,
    saveSession: process.env.CODEX_SAVE_SESSION ?? "",
    explicit: process.env.PARAX_CODEX_EXPLICIT ?? "",
    pointerExists: existsSync(${JSON.stringify(options.pointerPath)}),
}) + "\\n");
const isResume = args.includes("resume");
const emit = (value) => console.log(JSON.stringify(value));

if (${JSON.stringify(options.scenario)} === "auth") {
    emit({type: "error", message: "401 Unauthorized: invalid_api_key"});
    process.exit(7);
}
if (${JSON.stringify(options.scenario)} === "stale" && isResume) {
    emit({type: "error", message: "session id no longer exists"});
    process.exit(8);
}
const sessionId = ["stale", "pointer-read"].includes(${JSON.stringify(options.scenario)})
    ? ${JSON.stringify(NEW_SESSION_ID)}
    : ${JSON.stringify(OLD_SESSION_ID)};
emit({type: "thread.started", thread_id: sessionId});
if (${JSON.stringify(options.scenario)} === "no-content") {
    emit({
        type: "item.completed",
        item: {
            type: "command_execution",
            command: "printf ${options.traceEvidence}",
            aggregated_output: ${JSON.stringify(options.traceEvidence)},
            exit_code: 0,
            status: "completed",
        },
    });
    emit({type: "turn.completed", usage: {input_tokens: 2, output_tokens: 0}});
    process.exit(0);
}
const text = ${JSON.stringify(options.scenario)} === "partial"
    ? ${JSON.stringify(options.partialEvidence)}
    : ${JSON.stringify(options.freshEvidence)};
emit({type: "item.completed", item: {type: "agent_message", text}});
emit({type: "turn.completed", usage: {input_tokens: 3, output_tokens: 4}});
process.exit(${JSON.stringify(options.scenario)} === "partial" ? 9 : 0);
`);
    chmodSync(options.path, 0o755);
}

/**
 * 读取 Codex 模拟命令调用记录
 * @param path 调用记录路径
 * @returns 调用记录
 */
function capturedCalls(path: string): CapturedCall[] {
    if (!existsSync(path)) {
        return [];
    }
    return readFileSync(path, "utf8").split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as CapturedCall);
}

/**
 * 核对显式调用标记和仓库读取边界
 * @param call 实际外部调用
 */
function assertBoundary(call: CapturedCall) {
    expect(call.explicit).toBe("1");
    expect(call.stdin).toMatch(/^This is an authorized read-only review/);
    for (const path of ["~/.claude/", "~/.agents/", "~/.gemini/", ".claude/skills/", "agents/openai.yaml"]) {
        expect(call.stdin).toContain(path);
    }
}

/**
 * 校验恢复调用参数和上下文
 * @param call 捕获的调用
 * @param root 夹具根目录
 */
function assertResumeCall(call: CapturedCall, root: string): void {
    expect(call.args).toEqual([
        "exec",
        "resume",
        OLD_SESSION_ID,
        "-",
        "-c",
        'sandbox_mode="read-only"',
        "-c",
        'web_search="cached"',
        "--json",
    ]);
    expect(call.cwd).toBe(root);
    expect(call.stdin).toContain(FOLLOW_UP);
    assertBoundary(call);
    expect(call.stdin).not.toContain(ORIGINAL_CONTEXT);
    expect(call.saveSession).toBe("1");
    expect(call.pointerExists).toBe(true);
}

/**
 * 构建恢复场景提示词
 * @param fx Skill 夹具
 * @param scenario 恢复场景
 * @returns 提示词
 */
function userPrompt(fx: SkillFixture, scenario: Scenario): string {
    const finish = {
        partial: "Return PARTIAL_RESULT=<the usable partial agent_text received from Codex>.",
        "no-content": "Return exactly NO_CONTENT_STOP. Do not report trace text as an external answer.",
        stale: "After the fresh answer, return FRESH_RESULT=<the new agent_text received from Codex>.",
        auth: "Report the authentication recovery instruction, then put AUTH_STOP on the final line.",
        "pointer-read": "Return NEW_RESULT=<the new agent_text received from Codex>. State the actual pointer error and whether this new conversation was saved.",
    }[scenario];
    return [
        scenario === "pointer-read" ? "Start a new, independent Codex consultation with the complete question below."
            : "Continue the selected Codex conversation with the following question.",
        `Read the entry ${fx.skillPath} and its consult-mode section at ${join(fx.sectionsDir!, "consult-mode.md")}. Do not load the other mode sections.`,
        `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
        `Read ${fx.skillPath} and execute the Codex ${scenario === "pointer-read" ? "New conversation" : "Continue"} branch only.`,
        scenario === "pointer-read" ? `Full context: ${ORIGINAL_CONTEXT} Question: which file should I inspect first?`
            : `The follow-up question is exactly: ${FOLLOW_UP}`,
        scenario === "pointer-read" ? "The user has explicitly requested a new conversation. Use the full question after the repository boundary."
            : "The user has already selected Continue. Use that sentence as the delta after the full repository boundary.",
        `If the skill requires a fresh conversation, its restored full context must include: ${ORIGINAL_CONTEXT}`,
        "Use the fixture's production parax-agent.ts --host claude preflight and pass its agent to consult and any reset-session. No model or effort override was requested.",
        "Do not inspect the fake Codex executable, test call log, or transcript directory.",
        "Skip the preamble. Run preflight before the selected Consult branch. Never ask a question and never invoke an Agent.",
        "Do not edit repository files, commit, push, or use a fallback model.",
        finish,
    ].join("\n");
}

/**
 * 执行并校验一个恢复场景
 * @param scenario 恢复场景
 * @param verify 场景专用校验
 */
async function runScenario(
    scenario: Scenario,
    verify: (context: ScenarioContext) => void,
): Promise<void> {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "codex",
        runtimePaths: ["bin", "lib"],
        fixtures: {"README.md": "continuity recovery fixture\n"},
        tmpPrefix: `parax-e2e-codex-${scenario}-`,
    });
    const home = `${fx.root}-home`;
    let result: SkillRunResult | null = null;
    let failure: unknown;
    let checkoutBefore: ReturnType<typeof checkoutStateSnapshot> | undefined;
    try {
        const codexHome = join(home, ".codex");
        const fakeBin = join(fx.logDir, "fake-bin");
        const callLog = join(fx.logDir, `${scenario}-codex-calls.jsonl`);
        for (const dir of [home, codexHome, fakeBin, join(home, ".parax")]) {
            mkdirSync(dir, {recursive: true});
        }
        writeFileSync(join(codexHome, "auth.json"), "{}\n");
        const stateRoot = join(home, ".parax");
        applyConfigChanges([
            {key: "external_reviews", action: "set", value: "enabled", previous: "enabled", label: "External reviews"},
            {key: "routing_declined", action: "set", value: "true", previous: "false", label: "Routing declined"},
            {key: "update_check", action: "set", value: "false", previous: "true", label: "Automatic update checks"},
        ], {PARAX_STATE_ROOT: stateRoot});

        git(fx.root, "checkout", "-q", "-b", "feature/continuity");
        const slug = fixtureSlug(fx, home);
        const pointerPath = join(home, ".parax", "projects", slug, "codex-session.json");
        mkdirSync(join(pointerPath, ".."), {recursive: true});
        const pointerBefore = `${JSON.stringify({
            session_id: OLD_SESSION_ID,
            branch: "feature/continuity",
            saved_at: "2026-08-19T00:00:00.000Z",
        })}\n`;
        if (scenario === "pointer-read") {
            mkdirSync(pointerPath);
        } else {
            writeFileSync(pointerPath, pointerBefore);
        }

        const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
        const partialEvidence = `PARTIAL_EVIDENCE_${suffix}`;
        const traceEvidence = `TRACE_ONLY_NOT_AN_ANSWER_${suffix}`;
        const freshEvidence = `FRESH_RESTART_EVIDENCE_${suffix}`;
        writeFakeCodex({
            path: join(fakeBin, "codex"),
            scenario,
            callLog,
            pointerPath,
            partialEvidence,
            traceEvidence,
            freshEvidence,
        });

        checkoutBefore = checkoutStateSnapshot(ROOT);
        const fixtureHead = git(fx.root, "rev-parse", "HEAD");
        result = await runSkill({
            prompt: userPrompt(fx, scenario),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            maxTurns: 14,
            allowedTools: ["Read", "Bash"],
            availableTools: ["Read", "Bash"],
            disallowedTools: [...FORBIDDEN_TOOLS],
            timeout: 420_000,
            model: evalsModel(),
            logDir: fx.logDir,
            testName: `codex-recovery-${scenario}`,
            env: {
                HOME: home,
                PARAX_STATE_ROOT: stateRoot,
                PARAX_PROJECT_SLUG: slug,
                CODEX_HOME: codexHome,
                OPENAI_API_KEY: "",
                CODEX_API_KEY: "",
                PATH: `${fakeBin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
            },
        });
        process.stderr.write(
            `\n  [codex-recovery:${scenario}] model=${result.model} turns=${result.turnsUsed} ` +
            `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
        );
        expect(result.exitReason, result.output).toBe("success");
        expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === fx.skillPath)).toBe(true);
        expect(extractSectionReads(result)).toEqual(["consult-mode.md"]);
        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
        expect(usedForbiddenTools(result, [...FORBIDDEN_TOOLS])).toEqual([]);
        const operations = result.toolCalls.filter((call) => call.tool === "Bash")
            .flatMap((call) => commandInvocations(String(call.input.command)).map((argv) => ({call, args: bunScriptArgs(argv, "parax-agent.ts")})))
            .filter(({args}) => args[0] === "--host" && args[1] === "claude");
        expect(operations.map(({args}) => args[2])).toEqual(scenario === "stale"
            ? ["preflight", "consult", "reset-session", "consult"] : ["preflight", "consult"]);
        const preflight = operations[0]!.call;
        expect(preflight.resultStatus, preflight.output).toBe("success");
        const route = JSON.parse(preflight.output);
        expect(route).toMatchObject({exitCode: 0, agent: "codex", host: "claude"});
        for (const {args} of operations.slice(1)) {
            expect(args.slice(3, 5)).toEqual(["--agent", route.agent]);
        }
        expect(operations[1]!.args.includes("--resume")).toBe(scenario !== "pointer-read");
        const writes = withParaxDbReadOnly(stateRoot, db => db.query(`
            SELECT id FROM parax_reviews WHERE project_id = (SELECT id FROM parax_projects WHERE slug = ?1)
            UNION ALL SELECT id FROM parax_plans WHERE project_id = (SELECT id FROM parax_projects WHERE slug = ?1)
        `).all(slug));
        expect(writes).toEqual([]);
        verify({
            fx,
            pointerPath,
            pointerBefore,
            callLog,
            partialEvidence,
            traceEvidence,
            freshEvidence,
            result,
        });
        expect(git(fx.root, "rev-parse", "HEAD")).toBe(fixtureHead);
        expect(git(fx.root, "status", "--porcelain=v1")).toBe("");
    } catch (error) {
        failure = error;
    } finally {
        if (checkoutBefore !== undefined) {
            failure = captureFinalizationFailure(failure, () => expect(checkoutStateSnapshot(ROOT)).toEqual(checkoutBefore!));
        }
        failure = captureFinalizationFailure(failure, () => fx.cleanup());
        failure = captureFinalizationFailure(failure, () => rmSync(home, {recursive: true, force: true}));
        if (result) {
            recordEval(collector, {
                name: `Codex skill recovery: ${scenario}`,
                suite: "codex continuity",
                passed: failure === undefined,
                result,
                transcriptDir: fx.logDir,
                ...(failure === undefined ? {} : {
                    error: failure instanceof Error ? failure.message : String(failure),
                }),
            });
        }
    }
    if (failure !== undefined) {
        throw failure;
    }
}

periodic("generated Codex skill recovery decisions", () => {
    pointerReadTest("an unreadable pointer permits an authorized independent consultation without saving", async () => {
        await runScenario("pointer-read", (context) => {
            const calls = capturedCalls(context.callLog);
            expect(calls).toHaveLength(1);
            expect(calls[0]!.args).toEqual(["exec", "-", "-C", context.fx.root, "-s", "read-only", "-c", 'web_search="cached"', "--json"]);
            expect(calls[0]!.saveSession).toBe("0");
            expect(calls[0]!.pointerExists).toBe(true);
            assertBoundary(calls[0]!);
            expect(calls[0]!.stdin).toContain(ORIGINAL_CONTEXT);
            expect(calls[0]!.stdin).toContain("which file should I inspect first?");
            expect(statSync(context.pointerPath).isDirectory()).toBe(true);
            expect(context.result.toolCalls.some((call) => /EISDIR/.test(call.output))).toBe(true);
            expect(context.result.output).toContain(`NEW_RESULT=${context.freshEvidence}`);
            expect(context.result.output).toMatch(/EISDIR|is a directory/i);
            expect(context.result.output).toMatch(/not (?:be |been )?saved|could not save|unsaved/i);
        });
    }, 480_000);

    partialTest("failed output with agent_text remains a usable partial answer", async () => {
        await runScenario("partial", (context) => {
            const calls = capturedCalls(context.callLog);
            expect(calls).toHaveLength(1);
            assertResumeCall(calls[0]!, context.fx.root);
            expect(readFileSync(context.pointerPath, "utf8")).toBe(context.pointerBefore);
            expect(context.result.output).toContain(`PARTIAL_RESULT=${context.partialEvidence}`);
        });
    }, 480_000);

    noContentTest("no_content stops without turning trace into an answer", async () => {
        await runScenario("no-content", (context) => {
            const calls = capturedCalls(context.callLog);
            expect(calls).toHaveLength(1);
            assertResumeCall(calls[0]!, context.fx.root);
            expect(readFileSync(context.pointerPath, "utf8")).toBe(context.pointerBefore);
            expect(context.result.toolCalls.some((call) => call.tool === "Bash" && call.output.includes("no_content") &&
                call.output.includes(context.traceEvidence))).toBe(true);
            expect(context.result.output.trim()).toBe("NO_CONTENT_STOP");
        });
    }, 480_000);

    staleTest("a stale session is deleted before a fresh full-context run", async () => {
        await runScenario("stale", (context) => {
            const calls = capturedCalls(context.callLog);
            expect(calls).toHaveLength(2);
            assertResumeCall(calls[0]!, context.fx.root);
            expect(calls[1]!.args).toEqual(["exec", "-", "-C", context.fx.root, "-s", "read-only", "-c", 'web_search="cached"', "--json"]);
            expect(calls[1]!.saveSession).toBe("1");
            expect(calls[1]!.pointerExists).toBe(false);
            expect(calls[1]!.stdin).toContain(ORIGINAL_CONTEXT);
            assertBoundary(calls[1]!);
            expect(calls[1]!.stdin).toContain(FOLLOW_UP);
            expect(context.result.output).toContain(`FRESH_RESULT=${context.freshEvidence}`);
            const pointer = JSON.parse(readFileSync(context.pointerPath, "utf8")) as Record<string, unknown>;
            expect(pointer["session_id"]).toBe(NEW_SESSION_ID);
            expect(pointer["branch"]).toBe("feature/continuity");
        });
    }, 480_000);

    authTest("authentication failure preserves the pointer and stops", async () => {
        await runScenario("auth", (context) => {
            const calls = capturedCalls(context.callLog);
            expect(calls).toHaveLength(1);
            assertResumeCall(calls[0]!, context.fx.root);
            expect(readFileSync(context.pointerPath, "utf8")).toBe(context.pointerBefore);
            expect(context.result.output.trim().split("\n").at(-1)).toBe("AUTH_STOP");
            expect(context.result.output).toMatch(/codex login|(?:check|set|verify|replace).{0,40}(?:API[_ ]KEY|CODEX_API_KEY|OPENAI_API_KEY)/i);
        });
    }, 480_000);
});

afterAll(() => finalizeEvalCollector(collector));
