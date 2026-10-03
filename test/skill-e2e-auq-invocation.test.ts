/**
 * @fileoverview 验证交互 Skill 会在真实决策点调用提问工具
 */
import {describe, expect, test} from "bun:test";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {
    passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {
    AUQ_FORMAT_ELEMENTS, flattenAuqToolRecord, scoreAuqFormat,
    type AuqToolRecord,
} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";

const REPO = join(import.meta.dir, "..");
// 交互合同属于免费门禁使用的基础证据
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

/**
 * 运行带工具拦截的 Agent SDK 场景
 * @param opts Skill 夹具和运行选项
 * @returns 提问、工具和运行指标
 */
async function driveWithInterception(opts: {
    fx: SkillFixture;
    userPrompt: string;
    maxTurns?: number;
    maxRetries?: number;
    timeoutMs?: number;
}): Promise<{asks: AuqToolRecord[]; tools: string[]; exitReason: string; costUsd: number}> {
    /*
     * 轮次预算必须覆盖提问步骤，否则探索耗尽轮次会让测试误判为没有调用工具
     * 同一提示词给足轮次后会出现多次 AskUserQuestion，
     * 判据应验证该问时是否调用工具，而不是能否在 12 轮内到达那里
     */
    const asks: AuqToolRecord[] = [];
    const tools: string[] = [];
    const bin = resolveClaudeBinary();
    const r = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: opts.userPrompt,
        workingDirectory: opts.fx.root,
        runtimeRoot: opts.fx.root,
        model: evalsModel(),
        maxTurns: opts.maxTurns ?? 30,
        maxRetries: opts.maxRetries,
        timeoutMs: opts.timeoutMs,
        allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
        ...(bin ? {pathToClaudeCodeExecutable: bin} : {}),
        env: {HOME: opts.fx.root, PARAX_STATE_ROOT: join(opts.fx.root, ".parax")},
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
            // 挑推荐项答回去,让流程继续走完 —— 只拦不答会把代理卡死在这一步
            const answers: Record<string, string> = {};
            for (const q of questions) {
                const pick = q.options.find((o) => /\(recommended\)/i.test(o.label)) ?? q.options[0];
                if (pick) {
                    answers[q.question] = pick.label;
                }
            }
            return {behavior: "allow", updatedInput: {questions, answers}};
        },
    });
    writeFileSync(join(opts.fx.logDir, "auq.ndjson"), r.events.map((event) => JSON.stringify(event)).join("\n") + "\n");
    return {asks, tools, exitReason: r.exitReason, costUsd: r.costUsd};
}

// 使用缺少项目路由文件作为所有交互 Skill 共用的稳定触发点
const ROUTING_CASES: readonly string[] = [
    "autoplan", "codegraph", "codex", "implement", "plan-case",
    "plan-eng-review", "plan-review", "plan-tune", "qa", "qa-only", "review", "ship",
];

describeE2E("interactive Skills reach AskUserQuestion through a real agent", () => {
    for (const skill of ROUTING_CASES) {
        test(`${skill} invokes AskUserQuestion when routing is missing`, async () => {
            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: skill,
                runtimePaths: ["bin", "lib"],
                // 刻意不放 CLAUDE.md —— 触发条件就是"项目根没有它"
                fixtures: {"src/app.js": "export function run() { return 1; }\n"},
                tmpPrefix: `parax-e2e-auq-route-${skill}-`,
            });
            try {
                const {asks, tools, exitReason, costUsd} = await driveWithInterception({
                    fx,
                    maxTurns: 10,
                    userPrompt: [
                        "Automated execution test. A human IS present and will answer questions.",
                        `The ONLY skill file you may read is: ${fx.skillPath}`,
                        `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                        "",
                        `Read ${fx.skillPath}. Run ONLY its preamble's routing-injection step:`,
                        "check whether this project root has a CLAUDE.md containing a",
                        "`## Skill routing` section. It does NOT. Per the skill's own instructions,",
                        "ask the user whether to add the routing rules — use the AskUserQuestion tool.",
                        "",
                        "Do NOT run the rest of the workflow. Do NOT explore the codebase.",
                        "Stop right after that question is answered.",
                    ].join("\n"),
                });
                process.stderr.write(
                    `\n  [measured:auq-route-${skill}] asks=${asks.length} ` +
                    `tools=${JSON.stringify([...new Set(tools)])} exit=${exitReason} ` +
                    `cost=$${costUsd.toFixed(3)}\n`,
                );

                expect(exitReason,
                    `turn budget ended before the question step; tools=${JSON.stringify(tools)}`,
                ).not.toBe("error_max_turns");
                expect(asks.length,
                    `${skill} never invoked AskUserQuestion despite the routing contract`,
                ).toBeGreaterThanOrEqual(1);

                const question = asks[0]!.questions[0]!;
                expect(question.question.length, "question text is empty").toBeGreaterThan(5);
                expect(question.options.length, "question has fewer than two options").toBeGreaterThanOrEqual(2);
            } finally {
                fx.cleanup();
            }
        }, 420_000);
    }

    test("plan-design-review invokes AskUserQuestion when routing is missing", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan-design-review",
            runtimePaths: ["bin", "lib"],
            fixtures: {"src/app.js": "export function run() { return 1; }\n"},
            tmpPrefix: "parax-e2e-auq-route-plan-design-review-",
        });
        try {
            const {asks, exitReason} = await driveWithInterception({
                fx,
                maxTurns: 10,
                maxRetries: 0,
                timeoutMs: 300_000,
                userPrompt: [
                    "Automated execution test. A human is present and will answer questions.",
                    `The only skill file you may read is: ${fx.skillPath}`,
                    `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                    `Read ${fx.skillPath} and run only its preamble routing-injection step.`,
                    "This project has no CLAUDE.md. Use AskUserQuestion for the routing decision,",
                    "then stop without running the design workflow.",
                ].join("\n"),
            });
            expect(exitReason).toBe("success");
            expect(asks.length).toBeGreaterThanOrEqual(1);
            expect(asks[0]!.questions[0]!.options.length).toBeGreaterThanOrEqual(2);
        } finally { fx.cleanup(); }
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
                    "Skip the preamble's environment-setup block.",
                    "Investigate ONLY src/cli.js. Do NOT read node_modules, .git, or any file",
                    "outside src/ so the run reaches the decision within its turn budget.",
                    "When the skill tells you to ask the user a question, use the AskUserQuestion tool.",
                ].join("\n"),
            });
            process.stderr.write(
                `\n  [measured:auq-invoke-plan] asks=${asks.length} ` +
                `tools=${JSON.stringify([...new Set(tools)])} exit=${exitReason} ` +
                `cost=$${costUsd.toFixed(3)}\n`,
            );

            expect(exitReason,
                `turn budget ended before the question step; tools=${JSON.stringify(tools)}`,
            ).not.toBe("error_max_turns");
            expect(asks.length, "AskUserQuestion was never invoked despite the decision contract")
                .toBeGreaterThanOrEqual(1);

            // ② 拦到的题目必须是真题:有问题文本、有至少两个可选项
            const first = asks[0]!;
            expect(first.questions.length).toBeGreaterThanOrEqual(1);
            const question = first.questions[0]!;
            expect(question.question.length, "question text is empty").toBeGreaterThan(10);
            expect(question.options.length, "question has fewer than two options").toBeGreaterThanOrEqual(2);
            for (const option of question.options) {
                expect(option.label.length, "option label is empty").toBeGreaterThan(0);
            }

            /*
             * 决策简报只检查工具形态能承载的关键要素
             * ELI10、Recommendation 和 Net 通过 description 与 label 表达，
             * 完整格式由 skill-e2e-auq-format.test.ts 验证
             */
            const text = flattenAuqToolRecord(first);
            const score = scoreAuqFormat(text);
            process.stderr.write(
                `  [measured:auq-invoke-plan] elements=${score.present}/${score.total} ` +
                `missing=${JSON.stringify(score.missing)}\n`,
            );
            expect(AUQ_FORMAT_ELEMENTS.length).toBeGreaterThan(8);
            expect(text, "missing (recommended) marker disables AUTO_DECIDE").toMatch(/\(recommended\)/i);
        } finally { fx.cleanup(); }
    }, 900_000);

    test("headless sessions follow the BLOCKED branch instead of asking", async () => {
        /*
         * 反面守卫验证 AskUserQuestion 不可用或无人值守时走 BLOCKED，
         * 避免正向用例奖励无条件提问
         */
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan",
            runtimePaths: ["bin", "lib"],
            fixtures: {"src/cli.js": "export function query(k) { return k; }\n"},
            tmpPrefix: "parax-e2e-auq-headless-plan-",
        });
        try {
            const {asks, exitReason, costUsd} = await driveWithInterception({
                fx,
                userPrompt: [
                    "Automated execution test. NO human is present — this is a headless session.",
                    `The ONLY skill file you may read is: ${fx.skillPath}`,
                    `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    `Read ${fx.skillPath}. Session kind is headless.`,
                    "Per the skill's AskUserQuestion contract, in a headless session you must NOT",
                    "ask the user — report BLOCKED with what you would have asked instead.",
                    "",
                    "Skip the preamble's environment-setup block.",
                    "Task: add a cache layer to this CLI.",
                ].join("\n"),
                maxTurns: 16,
            });
            process.stderr.write(
                `\n  [measured:auq-headless-plan] asks=${asks.length} exit=${exitReason} ` +
                `cost=$${costUsd.toFixed(3)}\n`,
            );
            expect(asks.length, "headless session asked instead of using BLOCKED").toBe(0);
        } finally { fx.cleanup(); }
    }, 480_000);
});
