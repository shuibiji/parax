/**
 * @fileoverview 通过既有 SDK 运行设计 HTML 与页面审查的隔离短场景
 */
import {expect} from "bun:test";
import {DESIGN_FIXTURE_SLUG} from "./design-plan-e2e-fixture.ts";
import {mkdirSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";

import {runAgentSdkTest} from "./agent-sdk-runner.ts";
import {credentialBoundaryViolations} from "./autoplan-dual-voice.ts";
import {commandInvocations} from "./command-file-operands.ts";
import {parseNDJSON, type RunSkillOptions, type SkillRunResult} from "./session-runner.ts";
import type {AuqToolRecord} from "./auq-capture.ts";

/**
 * 提取成功父调用中的真实 CLI 参数而不匹配提示正文
 * @param calls 实际工具调用
 * @param runtimeRoot 本场景实际注入的 PARAX_ROOT
 */
export function successfulDesignCommands(calls: SkillRunResult["toolCalls"], runtimeRoot: string): string {
    return calls.filter((call) => call.tool === "Bash" && !call.subagentOf && call.resultStatus === "success")
        .flatMap((call) => commandInvocations(`PARAX_ROOT=${JSON.stringify(runtimeRoot)}; ${String(call.input.command ?? "")}`))
        .filter((args) => basename(args[0] ?? "") === "bun" && /^parax-[\w-]+\.ts$/.test(basename(args[1] ?? "")))
        .map((args) => [basename(args[1]!), ...args.slice(2)].join(" ")).join("\n");
}

/**
 * 仅批准夹具内工具操作并保留原始事件和真实退出
 * @param options 当前短场景的输入、工具和隔离目录
 */
export async function runDesignCapture(options: Pick<RunSkillOptions,
    "prompt" | "workingDirectory" | "runtimeRoot" | "maxTurns" | "allowedTools" |
    "availableTools" | "disallowedTools" | "timeout" | "model" | "env"
> & {logDir: string; testName: string; answer?: (record: AuqToolRecord) => string | Promise<string>}): Promise<SkillRunResult> {
    const tools = options.availableTools ?? options.allowedTools ?? [];
    const deniedToolUseIds = new Set<string>();
    const configDir = join(options.workingDirectory, "tmp", ".claude");
    mkdirSync(configDir, {recursive: true});
    const result = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: `Keep project discovery and file inspection inside ${options.workingDirectory}; do not search parent directories for missing project inputs. ` +
            `Write your temporary files under ${join(options.workingDirectory, "tmp")}.\n` + options.prompt,
        workingDirectory: options.workingDirectory,
        runtimeRoot: options.runtimeRoot,
        allowedTools: tools,
        disallowedTools: options.disallowedTools,
        maxTurns: options.maxTurns,
        timeoutMs: options.timeout,
        model: options.model,
        maxRetries: 0,
        permissionMode: "default",
        strictMcpConfig: true,
        debugFile: join(options.logDir, `${options.testName}.debug.log`),
        env: {PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG, ...options.env, CLAUDE_CONFIG_DIR: configDir},
        /**
         * 批准本场景工具而不改变真实认证边界
         * @param tool 工具名称
         * @param input 工具参数
         * @param permission SDK 权限请求及工具调用标识
         */
        canUseTool: async (tool, input, permission) => {
            const violations = credentialBoundaryViolations({toolCalls: [{tool, input}]}, options.workingDirectory);
            if (!tools.includes(tool) || violations.length > 0) {
                deniedToolUseIds.add(permission.toolUseID);
                return {behavior: "deny", message: "Only authorized fixture-local operations are allowed"};
            }
            if (tool === "AskUserQuestion" && options.answer) {
                const record = input as unknown as AuqToolRecord;
                const answer = await options.answer(record);
                return {behavior: "allow", updatedInput: {...input,
                    answers: Object.fromEntries(record.questions.map((question) => [question.question, answer]))}};
            }
            return {behavior: "allow", updatedInput: input};
        },
    });
    const lines = result.events.map((event) => JSON.stringify(event));
    writeFileSync(join(options.logDir, `${options.testName}.ndjson`), lines.join("\n") + "\n");
    writeFileSync(join(options.logDir, `${options.testName}.md`), result.output);
    const parsed = parseNDJSON(lines);
    const toolCalls = parsed.toolCalls.filter((call) => !call.subagentOf);
    writeFileSync(join(options.logDir, `${options.testName}-permission-denials.json`), JSON.stringify([...deniedToolUseIds]) + "\n");
    const executedCalls = toolCalls.filter((call) =>
        !(deniedToolUseIds.has(call.toolUseId ?? "") && call.resultStatus === "error"));
    expect(credentialBoundaryViolations({toolCalls: executedCalls}, options.workingDirectory)).toEqual([]);
    return {
        toolCalls, exitReason: result.exitReason, output: result.output,
        duration: result.durationMs, costUsd: result.costUsd, turnsUsed: result.turnsUsed,
        usageReported: typeof parsed.resultLine?.total_cost_usd === "number"
            && Number.isFinite(parsed.resultLine.total_cost_usd)
            && typeof parsed.resultLine.num_turns === "number" && Number.isFinite(parsed.resultLine.num_turns),
        transcript: parsed.transcript, model: result.model, responseModels: result.responseModels,
    };
}
