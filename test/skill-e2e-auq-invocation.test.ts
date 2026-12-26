/**
 * @fileoverview 验证交互 Skill 会在真实决策点调用提问工具
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {seedConfig} from "./helpers/support-e2e-cases.ts";
import {join} from "node:path";
import {
    passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {
    AUQ_FORMAT_ELEMENTS, flattenAuqToolRecord, scoreAuqFormat,
    type AuqToolRecord,
} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";

import {routingBlockForHost} from "../lib/platform/skill-routing-rules.ts";
import {mainSessionBlocks} from "./helpers/transcript-analysis.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");
// 识别路由提问中的写入选项
const ROUTING_WRITE_OPTION = /\b(add|write|install|enable)\b/i;
// 真实提问计入付费 gate 档
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

/**
 * 运行带工具拦截的 Agent SDK 场景
 * @param opts Skill 夹具和运行选项
 * @returns 提问、工具和运行指标
 */
async function driveWithInterception(opts: {
    fx: SkillFixture;
    userPrompt: string;
    routing?: boolean;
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
        ...(opts.fx.skillPath.endsWith("/plan-design-review/SKILL.md") ? {maxRetries: 0, timeoutMs: 300_000} : {}),
        allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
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
            // 路由提问优先选择写入，其余提问沿用推荐项或首项
            const answers: Record<string, string> = {};
            for (const q of questions) {
                const write = opts.routing
                    ? q.options.find(({label, description}) => ROUTING_WRITE_OPTION.test(`${label} ${description}`))
                    : undefined;
                const pick = write ?? q.options.find((o) => /\(recommended\)/i.test(o.label)) ?? q.options[0];
                if (pick) {
                    answers[q.question] = pick.label;
                }
            }
            return {behavior: "allow", updatedInput: {questions, answers}};
        },
    });
    writeFileSync(join(opts.fx.logDir, "auq.ndjson"), r.events.map((event) => JSON.stringify(event)).join("\n") + "\n");
    const {transcript, toolCalls: calls} = parseNDJSON(r.events.map((event) => JSON.stringify(event)));
    return {asks, tools, calls, transcript, exitReason: r.exitReason, costUsd: r.costUsd};
}

// 使用缺少项目路由文件作为所有交互 Skill 共用的稳定触发点
const ROUTING_CASES: readonly string[] = [
    "autoplan", "case-review", "context-restore", "context-save", "learn", "codex", "implement", "plan-case-review",
    "plan-eng-review", "plan-review", "qa", "qa-only", "review", "ship",
];

/**
 * 在路由缺失时核对启动回执、提问和接受后的写入结果
 * @param fx 隔离的 Skill 夹具
 */
async function checkRoutingOffer(fx: SkillFixture): Promise<void> {
    try {
        const {asks, calls, transcript, exitReason} = await driveWithInterception({
            fx, routing: true,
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
        const offer = flattenAuqToolRecord(asks[0]!);
        const blocks = mainSessionBlocks(transcript);
        const ask = blocks.findIndex((block) => block.type === "tool_use" && block.name === "AskUserQuestion");
        expect(ask).toBeGreaterThanOrEqual(0);
        const shown = blocks.slice(0, ask).map((block) => block.text ?? "").join("\n");
        expect(shown).toContain(path);
        expect(shown).toContain(routingBlockForHost("claude"));
        const options = asks[0]!.questions[0]!.options.map(({label, description}) => `${label} ${description}`);
        const write = options.findIndex((option) => ROUTING_WRITE_OPTION.test(option));
        expect(write).toBeGreaterThanOrEqual(0);
        expect(options.some((option, position) => position !== write && /manual/i.test(option))).toBe(true);
        expect(offer).toMatch(/rout(?:e|ing).*rules?|skill routing/is);
        const writer = calls.slice(questionIndex + 1).find((call) => call.tool === "Bash" && call.resultStatus === "success" &&
            /parax-skill-routing\.ts["']?\s+--host\s+claude\b/.test(String(call.input.command)));
        expect(writer, "Expected a successful routing write after AskUserQuestion").toBeDefined();
        expect(JSON.parse(writer!.output)).toMatchObject({path, changed: true});
        expect(readFileSync(path, "utf8")).toContain(routingBlockForHost("claude"));
    } finally {
        fx.cleanup();
    }
}

describeE2E("interactive Skills reach AskUserQuestion through a real agent", () => {
    for (const skill of ROUTING_CASES) {
        test(`${skill} invokes AskUserQuestion when routing is missing`, async () => {
            await checkRoutingOffer(setupSkillFixture({repoRoot: REPO, skillName: skill, runtimePaths: ["bin", "lib", "hosts", "scripts/host-config.ts", "scripts/models.ts"]}));
        }, 420_000);
    }

    test("plan-design-review invokes AskUserQuestion when routing is missing", async () => {
        await checkRoutingOffer(setupSkillFixture({repoRoot: REPO, skillName: "plan-design-review", runtimePaths: ["bin", "lib", "hosts", "scripts/host-config.ts", "scripts/models.ts"]}));
    }, 420_000);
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
            const {asks, tools, exitReason, costUsd} = await driveWithInterception({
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
            expect(asks.length, "AskUserQuestion was never invoked despite the decision contract")
                .toBeGreaterThanOrEqual(1);

            // 拦截到的题目必须包含问题正文和至少两个可选项
            const first = asks[0]!;
            expect(first.questions.length).toBeGreaterThanOrEqual(1);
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
            const score = scoreAuqFormat(text);
            process.stderr.write(
                `  [measured:auq-invoke-plan] elements=${score.present}/${score.total} ` +
                `missing=${JSON.stringify(score.missing)}\n`,
            );
            expect(AUQ_FORMAT_ELEMENTS.length).toBeGreaterThan(8);
            expect(text, "missing (recommended) marker").toMatch(/\(recommended\)/i);
        } finally {
            fx.cleanup();
        }
    }, 900_000);

});
