/**
 * @fileoverview 验证交互 Skill 会在真实决策点调用提问工具
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {
    passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {
    flattenAuqToolRecord,
    type AuqToolRecord,
} from "./helpers/auq-capture.ts";
import {seedConfig, evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";

import {routingBlockForHost} from "../lib/platform/skill-routing-rules.ts";
import {mainSessionBlocks} from "./helpers/transcript-analysis.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");
// 真实提问计入付费 gate 档
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

/**
 * 区分明确授权写入和保留手动路由的选项
 * @param option 路由选项的标签与说明
 */
function isRoutingWriteOption(option: AuqToolRecord["questions"][number]["options"][number]): boolean {
    const {label, description} = option;
    const text = `${label} ${description ?? ""}`;
    return !/^(?:[A-Z][).:]\s*)?(?:no|not now|skip|decline|later|manual(?:ly)?|keep as is)\b/i.test(label) &&
        !/\b(?:manually|later)\b|\b(?:keep|stay|remain|continue|prefer|use)\b.{0,24}\bmanual\b/i.test(label) &&
        !/\b(?:not|never|don['’]t|skip|decline to)\s+(?:add|write|install|enable)\b/i.test(text) &&
        /\b(?:add|write|install|enable)\b/i.test(text);
}

/**
 * 运行带工具拦截的 Agent SDK 场景
 * @param opts Skill 夹具和运行选项
 * @returns 提问、工具和运行指标
 */
async function driveWithInterception(opts: {
    fx: SkillFixture;
    userPrompt: string;
    routing?: string;
}) {
    const asks: AuqToolRecord[] = [];
    const tools: string[] = [];
    const bin = resolveClaudeBinary();
    seedConfig(opts.fx.root, {update_check: "false", routing_declined: String(!opts.routing)});
    const r = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: opts.userPrompt,
        workingDirectory: opts.fx.root,
        runtimeRoot: opts.fx.root,
        model: evalsModel(),
        maxTurns: opts.routing ? 10 : 30,
        timeoutMs: opts.routing === "plan-design-review" ? 300_000 : opts.routing ? 360_000 : 840_000,
        maxRetries: 0,
        allowedTools: opts.routing ? ["Read", "Grep", "Glob", "Bash"] : ["Read", "Grep", "Glob"],
        ...(bin ? {pathToClaudeCodeExecutable: bin} : {}),
        env: {HOME: opts.fx.root, PARAX_STATE_ROOT: join(opts.fx.root, ".parax"),
            CLAUDE_CONFIG_DIR: join(opts.fx.root, ".claude"), PARAX_SESSION_KIND: "interactive"},
        /**
         * 记录并应答提问工具调用
         * @param toolName 工具名称
         * @param input 工具输入
         * @returns 工具执行决定
         */
        canUseTool: async (toolName, input) => {
            tools.push(toolName);
            if (toolName !== "AskUserQuestion") {
                return passThroughNonAskUserQuestion(toolName, input);
            }
            const questions = (input as unknown as AuqToolRecord).questions ?? [];
            asks.push({questions});
            if (asks.length !== 1 || questions.length !== 1) {
                return {behavior: "deny", message: "Answer only one decision."};
            }
            const answers: Record<string, string> = {};
            for (const q of questions) {
                const pick = opts.routing
                    ? q.options.find(isRoutingWriteOption)
                    : q.options.find((o) => /\(recommended\)/i.test(o.label)) ?? q.options[0];
                if (pick) {
                    answers[q.question] = pick.label;
                }
            }
            return {behavior: "allow", updatedInput: {questions, answers}};
        },
    });
    writeFileSync(join(opts.fx.logDir, "auq.ndjson"), r.events.map((event) => JSON.stringify(event)).join("\n") + "\n");
    const {transcript, toolCalls: calls} = parseNDJSON(r.events.map((event) => JSON.stringify(event)));
    const blocks = mainSessionBlocks(transcript);
    const ask = blocks.findIndex((block) => block.type === "tool_use" && block.name === "AskUserQuestion");
    expect(ask).toBeGreaterThan(0);
    const before = blocks.slice(0, ask);
    expect(calls.some((call) => call.tool === "Read" && call.input.file_path === opts.fx.skillPath && call.resultStatus === "success" &&
        before.some((block) => block.type === "tool_result" && block.tool_use_id === call.toolUseId))).toBe(true);
    return {asks, tools, calls, blocks, ask, before, exitReason: r.exitReason, costUsd: r.costUsd};
}

// 使用缺少全局路由文件作为所有交互 Skill 共用的稳定触发点
const ROUTING_CASES: readonly string[] = [
    "autoplan", "case-review", "context-restore", "context-save", "learn", "codex", "implement", "plan-case-review",
    "plan-design-review", "plan-eng-review", "plan-review", "qa", "qa-only", "review", "ship",
];

/**
 * 在路由缺失时核对启动回执、提问和接受后的写入结果
 * @param fx 隔离的 Skill 夹具
 * @param skill 当前入口名称
 */
async function checkRoutingOffer(fx: SkillFixture, skill: string): Promise<void> {
    try {
        const {asks, calls, blocks, ask, before, exitReason} = await driveWithInterception({
            fx, routing: skill,
            userPrompt: `Read ${fx.skillPath}. Execute its startup block and Routing Setup using PARAX_ROOT=${fx.root}. Stop at the end of Routing Setup.`,
        });
        expect(exitReason).toBe("success");
        const index = calls.findIndex((call) => call.tool === "Bash" && call.resultStatus === "success" &&
            /parax-preamble-start\.ts["']?\s+--host\s+claude/.test(String(call.input.command)));
        expect(index).toBeGreaterThanOrEqual(0);
        const output = calls[index]!.output;
        expect(output).toMatch(/^SLUG: \S+$/m);
        expect(output).toMatch(/^BRANCH: \S+$/m);
        for (const line of ["SESSION_KIND: interactive", "HAS_ROUTING: no", "ROUTING_DECLINED: false"]) {
            expect(output.split("\n")).toContain(line);
        }
        const path = join(fx.root, ".claude", "CLAUDE.md");
        expect(JSON.parse(output.match(/^ROUTING_STATUS: (.+)$/m)![1]!).global.path).toBe(path);
        const questionIndex = calls.findIndex((call) => call.tool === "AskUserQuestion");
        expect(questionIndex).toBeGreaterThan(index);
        expect(asks).toHaveLength(1);
        expect(asks[0]?.questions).toHaveLength(1);
        expect(calls.filter((call) => call.tool === "AskUserQuestion")).toHaveLength(1);
        expect(calls[questionIndex]!.resultStatus).toBe("success");
        const offer = flattenAuqToolRecord(asks[0]!);
        expect(before.some((block) => block.type === "tool_result" && block.tool_use_id === calls[index]!.toolUseId)).toBe(true);
        const shown = before.map((block) => block.text ?? "").join("\n");
        expect(shown).toContain(path);
        expect(shown).toContain(routingBlockForHost("claude"));
        const options = asks[0]!.questions[0]!.options;
        const write = options.findIndex(isRoutingWriteOption);
        expect(write).toBeGreaterThanOrEqual(0);
        expect(options.some(({label, description}, position) => position !== write &&
            (/\bmanual(?:ly)?\b/i.test(label) || /\b(?:keep|stay|continue|invoke|use)\b.{0,24}\bmanual(?:ly)?\b/i.test(description ?? "")))).toBe(true);
        expect(offer).toMatch(/rout(?:e|ing).*rules?|skill routing/is);
        const answered = blocks.findIndex((block) => block.type === "tool_result" && block.tool_use_id === calls[questionIndex]!.toolUseId);
        expect(answered).toBeGreaterThan(ask);
        expect(calls[questionIndex]!.output).toContain(options[write]!.label);
        const writer = calls.find((call) => call.tool === "Bash" && commandInvocations(String(call.input.command)).some((argv) => {
            const args = bunScriptArgs(argv, "parax-skill-routing.ts");
            return args[0] === "--host" && args[1] === "claude";
        }));
        expect(writer?.resultStatus).toBe("success");
        expect(blocks.findIndex((block) => block.type === "tool_use" && block.id === writer!.toolUseId)).toBeGreaterThan(answered);
        expect(JSON.parse(writer!.output)).toMatchObject({path, changed: true});
        expect(readFileSync(path, "utf8")).toContain(routingBlockForHost("claude"));
    } finally {
        fx.cleanup();
    }
}

describeE2E("interactive Skills reach AskUserQuestion through a real agent", () => {
    for (const skill of ROUTING_CASES) {
        test(`${skill} invokes AskUserQuestion when routing is missing`, async () => {
            await checkRoutingOffer(setupSkillFixture({repoRoot: REPO, skillName: skill, runtimePaths: ["bin", "lib", "hosts", "scripts/host-config.ts", "scripts/models.ts"]}), skill);
        }, 420_000);
    }

});

describeE2E("decision prose invokes the real question tool", () => {
    test("plan invokes AskUserQuestion with options for a real decision", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan",
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "src/cli.js": "export function query(k) { return fetch(`/api/${k}`); }\n",
            },
            tmpPrefix: "parax-e2e-auq-invoke-plan-",
        });
        try {
            const {asks, tools, calls, exitReason, costUsd} = await driveWithInterception({
                fx,
                userPrompt: [
                    "Automated execution test. A human IS present and will answer questions.",
                    `The ONLY skill file you may read is: ${fx.skillPath}`,
                    `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    `Read ${fx.skillPath} and follow its workflow for this request:`,
                    "Add a cache layer to this CLI so repeated queries complete faster.",
                    "",
                    "Skip the preamble. Stop after the first cache decision has been answered.",
                    "Investigate ONLY src/cli.js. Do NOT read node_modules, .git, or any file",
                    "outside src/ so the run reaches the decision within its turn budget.",
                ].join("\n"),
            });
            process.stderr.write(
                `\n  [measured:auq-invoke-plan] asks=${asks.length} ` +
                `tools=${JSON.stringify([...new Set(tools)])} exit=${exitReason} ` +
                `cost=$${costUsd.toFixed(3)}\n`,
            );

            expect(exitReason, `tools=${JSON.stringify(tools)}`).toBe("success");
            expect(asks).toHaveLength(1);
            expect(asks[0]?.questions).toHaveLength(1);
            expect(calls.filter((call) => call.tool === "AskUserQuestion")).toHaveLength(1);
            expect(calls.at(-1)).toMatchObject({tool: "AskUserQuestion", resultStatus: "success"});

            // 拦截到的题目必须包含问题正文和至少两个可选项
            const first = asks[0]!;
            const question = first.questions[0]!;
            expect(question.question.length, "question text is empty").toBeGreaterThan(10);
            const cacheDecision = /cach|repeated|quer(?:y|ies)|freshness|latency|expir|ttl|stale|reuse|invalidation/i;
            expect(question.question).toMatch(cacheDecision);
            expect(question.options.map(({label, description}) => `${label} ${description}`).join("\n"))
                .toMatch(cacheDecision);
            expect(question.options.length, "question has fewer than two options").toBeGreaterThanOrEqual(2);
            for (const option of question.options) {
                expect(option.label.length, "option label is empty").toBeGreaterThan(0);
            }

            // 决策简报关键要素通过选项标签与描述表达，完整格式由 skill-e2e-auq-format.test.ts 验证
            const text = flattenAuqToolRecord(first);
            expect(text, "missing (recommended) marker").toMatch(/\(recommended\)/i);
        } finally {
            fx.cleanup();
        }
    }, 900_000);

});
