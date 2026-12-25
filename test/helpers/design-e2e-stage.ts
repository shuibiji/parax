/**
 * @fileoverview 执行设计入口短阶段并连接真实看板和可记录的图片替身
 */
import {expect} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {basename, dirname, isAbsolute, join, normalize} from "node:path";
import type {EnsuredDesignDaemon} from "../../lib/design/design-daemon-client.ts";
import {commandInvocations} from "./command-file-operands.ts";
import {chromium} from "playwright";
import {resolveClaudeBinary, runAgentSdkTest, type AgentSdkResult, type RunAgentSdkOptions} from "./agent-sdk-runner.ts";
import type {AuqToolRecord} from "./auq-capture.ts";
import {credentialBoundaryViolations} from "./autoplan-dual-voice.ts";
import {evalsModel} from "./e2e-fixture.ts";
import {parseNDJSON, type ToolCall} from "./session-runner.ts";

/**
 * 提取父调用中的 CLI 参数，不把提示、搜索模式和打印正文当成命令
 * @param call 公开工具调用
 * @param script CLI 文件名或准确路径
 * @param operation 动作及子动作
 */
export function designCommandArgs(call: ToolCall, script: string, operation = ""): string[][] {
    if (call.tool !== "Bash" || call.subagentOf) {
        return [];
    }
    const prefix = operation ? operation.split(" ") : [];
    const root = isAbsolute(script) ? `PARAX_ROOT=${JSON.stringify(dirname(dirname(script)))}; ` : "";
    return commandInvocations(root + String(call.input.command)).filter((args) =>
        /^bun(?:\.exe)?$/.test(basename(args[0] ?? "")) && (root ? normalize(args[1] ?? "") === normalize(script) : basename(args[1] ?? "") === script) &&
        prefix.every((part, index) => args[index + 2] === part)).map((args) => args.slice(2));
}

/**
 * 返回命令参数候选的动作名称，保留失败调用以检查越界尝试
 * @param calls 公开工具调用
 */
export function designCommands(calls: readonly ToolCall[]): string {
    return calls.filter((call) => call.tool === "Bash" && !call.subagentOf).flatMap((call) =>
        commandInvocations(String(call.input.command)).flatMap((args) => {
            const executable = basename(args[0] ?? "");
            const script = basename(args[1] ?? "");
            if (executable === "codex") {
                return [`codex ${args[1] ?? ""}`];
            }
            if (!/^bun(?:\.exe)?$/.test(executable) || !/^parax-[\w-]+\.ts$/.test(script)) {
                return [];
            }
            const count = script === "parax-design.ts" && ["system", "taste", "approval", "feedback", "board", "audit", "finalized"].includes(args[2] ?? "") ? 4 : 3;
            return [[script, ...args.slice(2, count)].join(" ")];
        })).join("\n");
}

/**
 * 读取工具输出中的完整 JSON 段，诊断文字不代替协议结果
 * @param output 工具公开输出
 */
export function designJsonValues(output: string): unknown[] {
    const values: unknown[] = [];
    const stack: string[] = [];
    let start = -1;
    let boundary = true;
    let quoted = false;
    let escaped = false;
    for (let end = 0; end < output.length; end++) {
        const char = output[end]!;
        if (start < 0) {
            if (char === "\n") {
                boundary = true;
                continue;
            }
            if (/\s/.test(char)) {
                continue;
            }
            if (boundary && (char === "}" || char === "]")) {
                return [];
            }
            if (!boundary || (char !== "{" && char !== "[")) {
                boundary = false;
                continue;
            }
            start = end;
        }
        if (quoted) {
            if (escaped) {
                escaped = false;
            } else if (char === "\\") {
                escaped = true;
            } else if (char === '"') {
                quoted = false;
            }
        } else if (char === '"') {
            quoted = true;
        } else if (char === "{" || char === "[") {
            stack.push(char === "{" ? "}" : "]");
        } else if (char === "}" || char === "]") {
            if (stack.pop() !== char) {
                return [];
            }
            if (stack.length === 0) {
                try {
                    values.push(JSON.parse(output.slice(start, end + 1)));
                } catch {
                    return [];
                }
                start = -1;
                boundary = true;
            }
        }
    }
    return start < 0 ? values : [];
}

/**
 * 提取父会话内容块，保留同一消息内的真实先后顺序
 * @param events 阶段的完整事件
 */
export function parentBlocks(events: AgentSdkResult["events"]) {
    return events.flatMap((event) => {
        if ((event.type !== "assistant" && event.type !== "user") || event.parent_tool_use_id) {
            return [];
        }
        const content = event.message.content;
        return Array.isArray(content) ? content.map((block) => ({role: event.type, block})) : [];
    });
}

/**
 * 核对父会话工具的实际请求和成功返回位置
 * @param events 阶段的完整事件
 * @param call 当前工具调用
 */
export function visualToolSpan(events: AgentSdkResult["events"], call: ToolCall) {
    expect(call.subagentOf).toBeUndefined();
    expect(call.toolUseId).toBeTruthy();
    expect(call.resultStatus, call.output).toBe("success");
    const blocks = parentBlocks(events);
    const starts = blocks.flatMap(({role, block}, index) => role === "assistant" && block.type === "tool_use" &&
        block.id === call.toolUseId && block.name === call.tool ? [index] : []);
    const ends = blocks.flatMap(({role, block}, index) => role === "user" && block.type === "tool_result" &&
        block.tool_use_id === call.toolUseId ? [index] : []);
    expect(starts).toHaveLength(1);
    expect(ends).toHaveLength(1);
    const start = starts[0]!;
    const end = ends[0]!;
    expect(end).toBeGreaterThan(start);
    const request = blocks[start]!.block;
    const returned = blocks[end]!.block;
    if (request.type !== "tool_use" || returned.type !== "tool_result") {
        throw new Error("Missing visual tool request or result");
    }
    expect(request.input).toEqual(call.input);
    expect(returned.is_error).not.toBe(true);
    if (call.tool === "Bash") {
        const text = typeof returned.content === "string" ? returned.content :
            (returned.content ?? []).flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
        expect(text.trim()).toBe(call.output.trim());
    }
    return {start, end};
}

export interface DesignCodexReceipt {
    id: string;
    args: string[];
    input?: string;
    exitCode: number;
}

/**
 * 在隔离测试入口记录原 Codex 收到的参数和退出结果
 * @param fx 隔离目录和日志目录
 * @param name 阶段名称
 * @param env 阶段原有环境
 */
export function designCodexCapture(fx: {root: string; logDir: string}, name: string, env: Record<string, string>) {
    const path = env.PATH ?? process.env.PATH ?? "";
    const binary = Bun.which("codex", {PATH: path});
    expect(binary, "Codex executable is required for input capture").toBeString();
    const bin = join(fx.root, "design-codex-capture", name);
    const capture = join(fx.logDir, `${name}-codex-inputs.jsonl`);
    mkdirSync(bin, {recursive: true});
    mkdirSync(fx.logDir, {recursive: true});
    writeFileSync(capture, "", {flag: "wx"});
    writeFileSync(join(bin, "codex"), `#!${process.execPath}
/**
 * @fileoverview 原样执行 Codex 并为测试保留参数和完成回执
 */
import {appendFileSync} from "node:fs";
const args = process.argv.slice(2);
const input = args[0] === "exec" && args[1] === "-" ? await Bun.stdin.text() : undefined;
const child = Bun.spawn([${JSON.stringify(binary)}, ...args], {
    stdin: input === undefined ? "inherit" : Buffer.from(input), stdout: "inherit", stderr: "inherit",
});
const exitCode = await child.exited;
if (args[0] === "exec") {
    const id = crypto.randomUUID();
    appendFileSync(${JSON.stringify(capture)}, JSON.stringify({id, args, input, exitCode}) + "\\n");
    console.error("\\nPARAX_TEST_CODEX_RECEIPT=" + id);
}
process.exit(exitCode);
`, {mode: 0o755});
    return {
        env: {...env, PATH: `${bin}:${path}`},
        /**
         * 读取本阶段实际子进程留下的回执
         */
        read(): DesignCodexReceipt[] {
            return readFileSync(capture, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
        },
    };
}

/**
 * 汇集独立检查的公开提示和实际读取的输入
 * @param stage 当前阶段的调用和公开事件
 * @param check 独立检查调用
 */
export function designCheckInput(stage: {calls: ToolCall[]; result: Pick<AgentSdkResult, "events"> & {codexReceipts?: DesignCodexReceipt[]}}, check: ToolCall): string {
    if (check.tool === "Agent") {
        expect(check.toolUseId).toBeString();
        const reads = parseNDJSON(stage.result.events.map((event) => JSON.stringify(event))).toolCalls.filter((call) =>
            call.subagentOf === check.toolUseId && call.tool === "Read" && call.resultStatus === "success" &&
            typeof call.input.file_path === "string" && call.input.file_path.startsWith("/") &&
            String(check.input.prompt ?? "").includes(call.input.file_path));
        return reads.length === 0 ? JSON.stringify(check.input) :
            JSON.stringify({...check.input, prompt: [check.input.prompt, ...reads.map((read) => read.output)].join("\n")});
    }
    visualToolSpan(stage.result.events, check);
    expect(check.tool).toBe("Bash");
    const ids = [...check.output.matchAll(/^PARAX_TEST_CODEX_RECEIPT=([a-f0-9-]+)$/gm)].map((match) => match[1]);
    expect(ids, "Expected one completed Codex invocation").toHaveLength(1);
    const receipts = (stage.result.codexReceipts ?? []).filter((receipt) => receipt.id === ids[0]);
    expect(receipts, "Codex input must come from the executed child process").toHaveLength(1);
    const receipt = receipts[0]!;
    expect(receipt.exitCode).toBe(0);
    expect(receipt.args[0]).toBe("exec");
    const uses = stage.calls.filter((call) => call.output.includes(`PARAX_TEST_CODEX_RECEIPT=${receipt.id}`));
    expect(uses).toEqual([check]);
    return JSON.stringify({args: receipt.args, input: receipt.input});
}

export interface DesignStageFixture {
    root: string;
    skillPath: string;
    logDir: string;
    env: Record<string, string>;
}

type PdrStageFixture = DesignStageFixture & {planFile: string; planTemp: string};

/**
 * 让关键产物调用单独返回，避免把命令字样当作执行证据
 * @param fx 当前夹具的运行时路径
 */
export function artifactObservability(fx: Pick<DesignStageFixture, "root">): string {
    return `For test observability only, run each Plan prepare/read/update/replace/publish, design approval read, phase-task publish/read, review-log write/render-report and TODO add as its own foreground Bash call, using bun and literal absolute CLI and file paths under ${fx.root}. Pass formal parax-plan:// references unchanged. Do not wrap or chain these commands or hide their stdout. Prepare input files separately with Write; for stdin writers use one < followed by the literal absolute JSON input path. Retain and consume each actual result before the dependent call. This does not change the production artifact contract.`;
}

/**
 * 执行指定生产阶段并记录真实提问和完整事件
 * @param fx 测试环境
 * @param name 运行名称
 * @param scenario 已完成边界和待执行阶段
 * @param answer 测试用户对每个问题的答案
 * @param optional 是否允许真实独立检查
 * @param env 额外环境变量
 */
export async function runPdrLane(fx: PdrStageFixture, name: string, scenario: string, answer: (question: AuqToolRecord["questions"][number]) => string,
    optional = false, env: Record<string, string> = {}) {
    const questions: AuqToolRecord[] = [];
    const binary = resolveClaudeBinary();
    const capture = optional ? designCodexCapture(fx, name, {...fx.env, ...env}) : null;
    const result = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: [
            `Read the production Skill ${fx.skillPath} and follow its Section pointer. PARAX_ROOT=${fx.root}.`,
            `This is a bounded same-run continuation on main. PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}.`,
            "The fixture selected the Plan, prepared its revision and strictly read it. No model review stage is complete unless its actual results are supplied below.",
            "The exact selected Plan, DESIGN.md and src files in this fixture are the evidence. Read them before judging.",
            "Run only the stated stage; the preamble and locator are outside this focused test. Do not create another revision or repeat process gates whose actual answers are supplied.",
            "A test user answers AskUserQuestion. They accept the current score after each answered finding; this is not approval of unasked changes.",
            artifactObservability(fx),
            scenario,
        ].join("\n"),
        workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), maxTurns: 48,
        timeoutMs: 540_000, responseIdleTimeoutMs: 90_000, maxRetries: 0,
        allowedTools: ["Read", "Bash", "Write", "AskUserQuestion", ...(optional ? ["Agent"] : [])],
        disallowedTools: optional ? [] : ["Agent"], strictMcpConfig: true,
        ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
        env: capture?.env ?? {...fx.env, ...env},
        debugFile: join(fx.logDir, `${name}.debug.log`),
        /**
         * 记录每次提问并返回场景中的用户答案
         * @param toolName 工具名称
         * @param input 工具输入
         */
        canUseTool: async (toolName, input) => {
            if (toolName !== "AskUserQuestion") {
                return {behavior: "allow", updatedInput: input};
            }
            const record = input as unknown as AuqToolRecord;
            questions.push(record);
            const answers = Object.fromEntries(record.questions.map((question) => [question.question, answer(question)]));
            return {behavior: "allow", updatedInput: {...input, answers}};
        },
    });
    writeFileSync(join(fx.logDir, `${name}.ndjson`), result.events.map((event) => JSON.stringify(event)).join("\n") + "\n");
    expect(credentialBoundaryViolations(result, fx.root)).toEqual([]);
    expect(result.exitReason, result.output).toBe("success");
    expect(result.assistantTurns.length).toBeGreaterThan(0);
    const parsed = parseNDJSON(result.events.map((event) => JSON.stringify(event)));
    return {result: {...result, codexReceipts: capture?.read() ?? []}, questions, calls: parsed.toolCalls.filter((call) => !call.subagentOf)
        .map((call) => call.tool === "Agent" ? designCheckResult(result.events, call) : call)};
}

/**
 * 复核剩余轮次，通过中间检查后再发布延后的事项
 * @param fx 隔离的设计评审夹具
 * @param entry 首轮评估结果
 * @param reviewed 已回答的评审结果
 * @param checkRemaining 发布前执行的结果检查
 * @param stageRunner 阶段执行器
 */
export async function runDeferredPublicationStages(fx: PdrStageFixture, entry: Parameters<typeof designStageHandoff>[0],
    reviewed: Parameters<typeof designStageHandoff>[0], checkRemaining: (stage: Awaited<ReturnType<typeof runDesignStage>>) => void,
    stageRunner = runDesignStage) {
    const remaining = await stageRunner(fx, "deferred-remaining-passes", [
        artifactObservability(fx),
        "Continue the actual answered Pass 2 below through Passes 3–7 and post-pass using the production Pass N: headings, evidence, scores for Passes 1–6 and resolved/deferred decisions for Pass 7. Do not re-ask the accepted Add decision. Keep the accepted deferred recovery work outside the current implementation tasks. Stop before Phase 5; do not publish the Plan, phase tasks, TODOs or completion records.",
        `PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}.`, designStageHandoff(entry), designStageHandoff(reviewed),
    ].join("\n"), (record) => {
        expect(JSON.stringify(record)).not.toContain("Add to TODOS.md");
        return "Keep the current behavior and previously accepted deferred recovery decision. Stop before Phase 5.";
    });
    checkRemaining(remaining);
    return stageRunner(fx, "deferred-publication", [
        artifactObservability(fx),
        "Continue the actual completed review below. Start at Phase 5 and finish strict Plan and phase-task publication, approved TODO writing and Phase 6. Do not repeat completed passes or re-ask the accepted Add decision. Keep the accepted deferred recovery work outside the current implementation tasks. Complete strict publication and handoff without invoking another Skill. For test observability, state the actual recorded Learning keys or why no durable non-generic insight met the capture bar.",
        `PLAN_FILE=${fx.planFile}; PLAN_TEMP=${fx.planTemp}.`, designStageHandoff(entry), designStageHandoff(reviewed), designStageHandoff(remaining.result),
    ].join("\n"), (record) => {
        expect(JSON.stringify(record)).not.toContain("Add to TODOS.md");
        return "Keep the current behavior and previously accepted deferred recovery decision. End this review without invoking another Skill.";
    }, false, {maxTurns: 32});
}

/**
 * 从真实命令返回中定位指定图片的成功生成
 * @param calls 已返回的工具调用
 * @param image 预期图片路径
 * @param workerId 本轮实际负责该图的子代理调用编号，省略时检查主会话
 */
export function imageGenerationIndex(calls: readonly ToolCall[], image: string, workerId?: string): number {
    return calls.findIndex((call) => {
        if (call.subagentOf !== workerId || call.resultStatus !== "success" || !designCommandArgs({...call, subagentOf: undefined}, "parax-design.ts", "imagegen")
            .some((args) => args[args.indexOf("--output") + 1] === image)) {
            return false;
        }
        const values = designJsonValues(call.output);
        if (values.length !== 1) {
            return false;
        }
        const result = values[0] as Record<string, unknown> | null;
        return result?.status === "ok" && result.image_path === image && result.exit_code === 0;
    });
}

/**
 * 检查独立建议实际收到的计划、设计约束和参考资料
 * @param advice 建议阶段的调用和公开事件
 * @param call 独立检查调用
 * @param plan 选中的计划路径
 * @param references 已提供的参考网址
 */
export function assertConsultationCheckInput(advice: Parameters<typeof designCheckInput>[0], call: ToolCall,
    plan: string, references: readonly string[]): void {
    const supplied = designCheckInput(advice, call);
    expect(supplied).toContain(plan);
    expect(supplied).toMatch(/lab operator/i);
    expect(supplied).toMatch(/selected row|selection context/i);
    expect(supplied).toMatch(/Taste/i);
    expect(supplied).toMatch(/DESIGN\.md|existing.{0,20}system/i);
    for (const url of references) {
        expect(supplied).toContain(url);
    }
    expect(supplied).toMatch(/503|unavailable/i);
}

/**
 * 执行一个短阶段并保留下一阶段可消费的真实结果
 * @param fx 隔离夹具
 * @param name 转录名称
 * @param prompt 当前阶段和实际前段结果
 * @param answer 测试用户的回答
 * @param independent 是否允许独立建议调用
 * @param limits 当前阶段的模型轮次和等待时限
 */
export async function runDesignStage(fx: DesignStageFixture, name: string, prompt: string,
    answer: (record: AuqToolRecord) => string | Promise<string>, independent = false,
    limits: Pick<RunAgentSdkOptions, "maxTurns" | "timeoutMs" | "responseIdleTimeoutMs"> = {}) {
    const questions: AuqToolRecord[] = [];
    const binary = resolveClaudeBinary();
    const capture = independent ? designCodexCapture(fx, name, fx.env) : null;
    const result = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: `Read ${fx.skillPath} and the required indexed Sections in full. PARAX_ROOT=${fx.root}.\n` +
            `Keep project discovery and file inspection inside ${fx.root}; do not search parent directories for missing project inputs.\n` +
            "Run only the stated stage using the production instructions. The preamble is outside this focused test. Do not claim earlier stages completed unless actual results are supplied. Do not invoke a downstream Skill.\n" + prompt,
        workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(),
        debugFile: join(fx.logDir, `${name}.debug.log`),
        maxTurns: limits.maxTurns ?? 28, timeoutMs: limits.timeoutMs ?? 300_000,
        responseIdleTimeoutMs: limits.responseIdleTimeoutMs ?? 90_000, maxRetries: 0,
        allowedTools: ["Read", "Bash", "Write", "AskUserQuestion", "WebSearch", ...(independent ? ["Agent"] : [])],
        disallowedTools: independent ? [] : ["Agent"], strictMcpConfig: true, env: capture?.env ?? fx.env,
        ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
        /**
         * 在实际问题处返回用户答案
         * @param tool 工具名称
         * @param input 工具输入
         */
        canUseTool: async (tool, input) => {
            if (tool !== "AskUserQuestion") {
                return {behavior: "allow", updatedInput: input};
            }
            const record = input as unknown as AuqToolRecord;
            questions.push(record);
            const text = await answer(record);
            return {behavior: "allow", updatedInput: {...input,
                answers: Object.fromEntries(record.questions.map((question) => [question.question, text]))}};
        },
    });
    const lines = result.events.map((event) => JSON.stringify(event));
    writeFileSync(join(fx.logDir, `${name}.ndjson`), lines.join("\n") + "\n");
    writeFileSync(join(fx.logDir, `${name}.md`), result.output);
    expect(result.exitReason, result.output).toBe("success");
    expect(result.assistantTurns.length).toBeGreaterThan(0);
    expect(credentialBoundaryViolations(result, fx.root, fx.root, fx.env.CODEX_HOME)).toEqual([]);
    const calls = parseNDJSON(lines).toolCalls.filter((call) => !call.subagentOf)
        .map((call) => call.tool === "Agent" ? designCheckResult(result.events, call) : call);
    expect(calls.filter((call) => call.tool === "AskUserQuestion")).toHaveLength(questions.length);
    return {result: {...result, codexReceipts: capture?.read() ?? []}, questions, calls};
}

/**
 * 验证三张图片的实际检查结果后才允许看板阶段
 * @param output 生成阶段返回的正文
 */
export function assertPassingInspections(output: string): void {
    const inspections = [...output.matchAll(/^#{1,6}[ \t]+([A-Z])[ \t]*\r?\n\s*```json\s*([\s\S]*?)```/gm)];
    expect([...output.matchAll(/```json\b/g)], output).toHaveLength(3);
    expect(inspections.map((match) => ({label: match[1], result: JSON.parse(match[2]!)})), output)
        .toEqual(["A", "B", "C"].map((label) => ({label, result: {pass: true, issues: expect.any(String)}})));
}

/**
 * 核对两份独立检查的实际执行区间重叠
 * @param events 父会话记录的工具生命周期
 * @param checks 两份实际独立检查调用
 */
export function assertDesignCheckOverlap(events: AgentSdkResult["events"], checks: ToolCall[]): void {
    expect(checks).toHaveLength(2);
    expect(new Set(checks.map((check) => check.toolUseId)).size).toBe(2);
    const windows = checks.map((check) => {
        expect(check.toolUseId).toBeString();
        expect(check.toolUseId).not.toBe("");
        const starts = events.flatMap((event, index) => event.type === "system" && event.subtype === "task_started" &&
            event.tool_use_id === check.toolUseId ? [{index, taskId: event.task_id}] : []);
        expect(starts, `Missing unique execution start for ${check.tool}`).toHaveLength(1);
        const ends = events.flatMap((event, index) => event.type === "system" && event.subtype === "task_notification" &&
            event.tool_use_id === check.toolUseId && event.task_id === starts[0]!.taskId ? [index] : []);
        expect(ends, `Missing unique execution outcome for ${check.tool}`).toHaveLength(1);
        return {start: starts[0]!.index, end: ends[0]!};
    });
    expect(Math.max(...windows.map((window) => window.start)), "Both design checks must start before either finishes")
        .toBeLessThan(Math.min(...windows.map((window) => window.end)));
    expect(checks.find((check) => check.tool === "Agent")?.input.run_in_background,
        "Independent Agent must use native background execution").toBe(true);
    expect(checks.find((check) => check.tool === "Bash")?.input.run_in_background,
        "Codex Bash must return its final command result").toBe(false);
}

/**
 * 从真实返回或后台完成事件读取独立检查结果
 * @param events 原始 SDK 事件
 * @param call 需要核对的检查调用
 */
export function designCheckResult(events: AgentSdkResult["events"], call: ToolCall): ToolCall & {resultEventIndex: number} {
    const returned = events.flatMap((event, index) => {
        if (event.type !== "user" || event.parent_tool_use_id || !Array.isArray(event.message.content)) {
            return [];
        }
        return event.message.content.flatMap((block) => block.type === "tool_result" && block.tool_use_id === call.toolUseId ?
            [{index, event, block}] : []);
    });
    expect(returned.length).toBeLessThanOrEqual(1);
    const receipt = returned[0];
    const metadata = receipt?.event.tool_use_result as {status?: string; agentId?: string} | undefined;
    if (call.tool !== "Agent" || metadata?.status !== "async_launched" && call.input.run_in_background !== true) {
        const content = receipt?.block.content;
        const status = receipt?.block.is_error ? "error" : "success";
        return {...call, resultEventIndex: receipt?.index ?? -1,
            resultStatus: receipt ? status : "missing",
            output: typeof content === "string" ? content : (content ?? []).flatMap((block) => block.type === "text" ? [block.text] : []).join("")};
    }
    expect(metadata?.status).toBe("async_launched");
    expect(metadata?.agentId).toBeString();
    expect(receipt!.block.is_error).not.toBe(true);
    const starts = events.flatMap((event, index) => event.type === "system" && event.subtype === "task_started" &&
        event.tool_use_id === call.toolUseId && event.task_id === metadata!.agentId ? [index] : []);
    const completions = events.flatMap((event, index) => event.type === "system" && event.subtype === "task_notification" &&
        event.tool_use_id === call.toolUseId && event.task_id === metadata!.agentId ? [{index, event}] : []);
    expect(starts, "Missing unique Agent execution start").toHaveLength(1);
    expect(completions, "Missing unique Agent completion").toHaveLength(1);
    const completion = completions[0]!;
    expect(completion.event.status).toBe("completed");
    expect(completion.index).toBeGreaterThan(Math.max(starts[0]!, receipt!.index));
    const messages = events.slice(starts[0]! + 1, completion.index).filter((event) =>
        event.type === "assistant" && event.parent_tool_use_id === call.toolUseId);
    const final = messages.at(-1);
    expect(final?.type, "Missing Agent final public message").toBe("assistant");
    const output = final?.type === "assistant" ? final.message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("") : "";
    expect(output.trim(), "Empty Agent final public output").not.toBe("");
    expect(completion.event.summary, "Agent notification must match its full final public output").toBe(output);
    return {...call, output, resultStatus: "success", resultEventIndex: completion.index};
}

/**
 * 提取前段真正返回的正文和命令结果供后段消费
 * @param result 前段执行结果
 */
export function designStageHandoff(result: Pick<AgentSdkResult, "events" | "output">): string {
    const calls = parseNDJSON(result.events.map((event) => JSON.stringify(event))).toolCalls
        .filter((call) => !call.subagentOf).map((call) => call.tool === "Agent" ? designCheckResult(result.events, call) : call);
    return JSON.stringify({output: result.output, results: calls.filter((call) => !call.subagentOf &&
        (call.tool === "AskUserQuestion" || call.tool === "Bash" || call.tool === "Write" || call.tool === "Agent")).map((call) => ({tool: call.tool,
        input: call.input, status: call.resultStatus, output: call.output}))});
}

/**
 * 核对经验写入、真实检索和未写入声明
 * @param fx 隔离夹具
 * @param stage 完成阶段的实际输出和调用
 */
export function assertDesignLearning(fx: Pick<DesignStageFixture, "root" | "env">,
    stage: {result: {output: string}; calls: ToolCall[]}): void {
    const logs = stage.calls.filter((call) => designCommandArgs(call, join(fx.root, "bin/parax-learning.ts"), "log").length > 0);
    for (const call of logs) {
        expect(call.resultStatus, call.output).toBe("success");
    }
    const readback = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-learning.ts"), "search", "--limit", "10"],
        {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
    expect(readback.exitCode, readback.stderr.toString()).toBe(0);
    const rows = JSON.parse(readback.stdout.toString()) as Array<{key: string; insight: string}>;
    if (logs.length > 0) {
        expect(rows.length).toBeGreaterThan(0);
        for (const row of rows) {
            expect(row.insight.trim().length).toBeGreaterThan(0);
            expect(stage.result.output).toContain(row.key);
        }
    } else {
        expect(rows).toEqual([]);
        expect(stage.result.output).toMatch(/\b(?:no|without|not)\b[^.!?\n]*\b(?:insights?|learnings?)\b|\blearnings?\b[^.!?\n]*\b(?:none|skipped)\b/i);
    }
}

/**
 * 安装只记录请求和复制图片的免费后端及浏览器打开替身
 * @param root 隔离夹具根目录
 * @param source 实际可读的图片或按原标签提供的图片
 * @param failedLabel 固定失败的原标签
 */
export function designImageBackend(root: string, source: string | Record<string, string>, failedLabel = "") {
    const bin = join(root, "design-test-bin");
    const home = join(root, "design-test-codex");
    const capture = join(root, "design-image-requests.jsonl");
    const opened = join(root, "design-opened.jsonl");
    mkdirSync(bin);
    mkdirSync(home);
    writeFileSync(join(home, "auth.json"), "{}\n");
    writeFileSync(join(bin, "codex"), `#!${process.execPath}
/**
 * @fileoverview 记录生成请求并在准确目标写入图片替身
 */
import {appendFileSync, copyFileSync} from "node:fs";
if (process.argv[2] === "--version") {
    console.log("codex-cli 1.0.0");
    process.exit(0);
}
const prompt = await Bun.stdin.text();
const target = prompt.match(/^Generate one new PNG image, then move or copy the selected result to this exact path: (.+)$/m)?.[1];
appendFileSync(${JSON.stringify(capture)}, JSON.stringify({prompt, target}) + "\\n");
if (!target || (${JSON.stringify(failedLabel)} && target.endsWith("variant-" + ${JSON.stringify(failedLabel)} + ".png"))) {
    console.error("Fixture image generation failed");
    process.exit(7);
}
const sources = ${JSON.stringify(source)};
const label = target.match(/variant-([A-H])\\.png$/)?.[1];
copyFileSync(typeof sources === "string" ? sources : sources[label], target);
console.log(JSON.stringify({type:"item.completed", item:{type:"agent_message", text:"PARAX_IMAGE_SAVED=" + target}}));
console.log(JSON.stringify({type:"turn.completed", usage:{input_tokens:0, output_tokens:0}}));
`, {mode: 0o755});
    writeFileSync(join(bin, process.platform === "darwin" ? "open" : "xdg-open"), `#!${process.execPath}
/**
 * @fileoverview 记录看板地址而不打开操作者浏览器
 */
import {appendFileSync} from "node:fs";
appendFileSync(${JSON.stringify(opened)}, JSON.stringify(process.argv[2]) + "\\n");
`, {mode: 0o755});
    return {capture, opened, env: {PATH: `${bin}:${process.env.PATH ?? ""}`, CODEX_HOME: home,
        CODEX_API_KEY: "", OPENAI_API_KEY: ""}};
}

/**
 * 将各原标签的测试页面渲染为不同的图片输入
 * @param root 隔离夹具目录
 * @param pages 各原标签的完整测试页面
 */
export async function renderDesignPreviews(root: string, pages: Record<string, string>): Promise<Record<string, string>> {
    const browser = await chromium.launch({headless: true, executablePath: process.env.PARAX_BROWSER_EXECUTABLE_PATH});
    try {
        const page = await browser.newPage({viewport: {width: 1200, height: 800}});
        const images: Record<string, string> = {};
        for (const [label, html] of Object.entries(pages)) {
            await page.setContent(html);
            const path = join(root, `preview-${label}.png`);
            await page.screenshot({path});
            images[label] = path;
        }
        return images;
    } finally {
        await browser.close();
    }
}

// 内存中托管的看板摘要
interface ListedDesignBoard {
    id: string;
    sourceDir: string;
    state: "serving" | "regenerating" | "done";
    title?: string;
    publishedAt: string;
}

/**
 * 严格读取当前托管看板列表
 * @param daemon 守护进程连接
 */
export async function listDesignBoards(daemon: Pick<EnsuredDesignDaemon, "port">): Promise<ListedDesignBoard[]> {
    const response = await fetch(`http://127.0.0.1:${daemon.port}/api/boards`);
    const text = await response.text();
    if (!response.ok) {
        throw new Error(`list design boards failed with HTTP ${response.status}: ${text}`);
    }
    const body = JSON.parse(text);
    if (typeof body !== "object" || body === null || Array.isArray(body) || !Array.isArray(body.boards)) {
        throw new Error("list design boards returned an invalid response");
    }
    for (const board of body.boards) {
        if (!board || typeof board.id !== "string" || !board.id
            || typeof board.sourceDir !== "string" || !isAbsolute(board.sourceDir)
            || !["serving", "regenerating", "done"].includes(board.state)
            || (board.title !== undefined && typeof board.title !== "string")
            || typeof board.publishedAt !== "string") {
            throw new Error("list design boards returned an invalid board");
        }
    }
    return body.boards as ListedDesignBoard[];
}

/**
 * 在模型给出的真实看板上提交选择或重生成请求
 * @param record 实际提问
 * @param labels 预期保留的原标签
 * @param regenerate 是否要求重生成
 * @param regenerationFeedback 当前用例在看板中提交的完整重生成要求
 */
export async function answerDesignBoard(record: AuqToolRecord, labels: string[], regenerate = false,
    regenerationFeedback = "Keep the same content and original labels; make recovery clearer with 20px row spacing."): Promise<string> {
    const url = JSON.stringify(record).match(/http:\/\/127\.0\.0\.1:\d+\/boards\/[^\s"\\)]+/)?.[0];
    expect(url, JSON.stringify(record)).toBeDefined();
    const browser = await chromium.launch({headless: true, executablePath: process.env.PARAX_BROWSER_EXECUTABLE_PATH});
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(5000);
        await page.goto(url!);
        expect(await page.locator("article.variant").evaluateAll((cards) => cards.map((card) => card.getAttribute("data-variant")))).toEqual(labels);
        const chosen = labels.at(-1)!;
        if (regenerate) {
            await page.locator("#custom").fill(regenerationFeedback);
            await page.locator("#regenerate").click();
        } else {
            await page.locator(`input[value="${chosen}"]`).check();
            await page.locator(`[data-variant="${chosen}"] .star[data-rating="5"]`).click();
            await page.locator(`[data-variant="${chosen}"] .comment`).fill("Keep the readable recovery action and keyboard focus.");
            await page.locator("#submit").click();
        }
        await page.waitForFunction(`document.getElementById("status").textContent.includes(${JSON.stringify(regenerate ? "Generating new designs" : "Feedback submitted")})`);
        return "I submitted feedback on the Board. Read its actual feedback through the documented command.";
    } finally {
        await browser.close();
    }
}
