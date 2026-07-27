/**
 * @fileoverview 散文说这里要问用户,它到底**调没调**那个工具。真跑代理,花钱。
 *
 * 移植自参考实现 test/skill-e2e-brain-privacy-gate.test.ts 的形态:走 Agent SDK,
 * 用 canUseTool 拦下每一次工具批准,断言其中确实有一次 AskUserQuestion、题目内容
 * 合契约,再把选项答回去让流程继续。
 *
 * ## 这条补的是哪个缺口
 *
 * test/skill-e2e-auq-format.test.ts 让代理把"本来会问的话"写进文件再评分 ——
 * 它验的是**问题写得合不合格式**,验不了**工具到底调没调**。因为 `claude -p` 的
 * 工具清单里根本没有 AskUserQuestion(实测 43 个工具里没有)。
 *
 * Agent SDK 有。所以散文里那 410 处提问点,到这里才第一次拿到"确实调用了工具"
 * 这个证据。两条测试合起来才是完整的:一条管内容,一条管行为。
 *
 * ## 正反两条
 *
 * 参考实现那边是"该问的场景问了"+"不该问的场景一次没问"。这里照同一形状:
 * 有真实决策要做时必须开口;明确告知无人值守时不许开口(散文契约:headless 走
 * BLOCKED 分支,不是硬问)。反面那条才是防"见谁都问"的守卫。
 *
 * ## 实测确认过的两个坑(都记在 helpers/agent-sdk-runner.ts 文件头)
 *
 * - AskUserQuestion 要进 `tools` 而**不能**进 `allowedTools` —— 进后者会被自动批准,
 *   回调永不触发,SDK 自己会警告 CLAUDE_SDK_CAN_USE_TOOL_SHADOWED。
 * - 有 canUseTool 时 permissionMode 必须离开 bypassPermissions。
 * 运行器已经把这两条处理掉了,用例只管传 canUseTool。
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {AUQ_FORMAT_ELEMENTS, scoreAuqFormat} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";

const REPO = join(import.meta.dir, "..");
/** gate 档:这是"会不会问用户"的地基,不该只在周期跑里查。 */
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

interface AskRecord {
    questions: Array<{question: string; header?: string; options: Array<{label: string; description?: string}>}>;
}

/** 一次带 canUseTool 的 SDK 跑。返回拦到的所有提问。 */
async function driveWithInterception(opts: {
    fx: SkillFixture;
    userPrompt: string;
    maxTurns?: number;
}): Promise<{asks: AskRecord[]; tools: string[]; exitReason: string; costUsd: number}> {
    // 轮次预算别抠:首航给 12 轮,代理把探索烧光了才轮到提问,结果拦到 0 次 ——
    // 那不是"散文没让它问",是根本没走到那一步。实测同一提示词给足轮次后
    // AskUserQuestion 出现 4 次。判据要的是"该问时有没有调用工具",
    // 不是"能不能在 12 轮内走到那里"。
    const asks: AskRecord[] = [];
    const tools: string[] = [];
    const bin = resolveClaudeBinary();
    const r = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: opts.userPrompt,
        workingDirectory: opts.fx.root,
        pluginRoot: opts.fx.root,
        model: evalsModel(),
        maxTurns: opts.maxTurns ?? 30,
        allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
        ...(bin ? {pathToClaudeCodeExecutable: bin} : {}),
        env: {HOME: opts.fx.root, PARAX_STATE_ROOT: join(opts.fx.root, ".parax")},
        canUseTool: async (toolName, input) => {
            tools.push(toolName);
            if (toolName !== "AskUserQuestion") {
                return passThroughNonAskUserQuestion(toolName, input);
            }
            const questions = (input as unknown as AskRecord).questions ?? [];
            asks.push({questions});
            // 挑推荐项答回去,让流程继续走完 —— 只拦不答会把代理卡死在这一步
            const answers: Record<string, string> = {};
            for (const q of questions) {
                const pick = q.options.find((o) => /\(recommended\)/i.test(o.label)) ?? q.options[0];
                if (pick) { answers[q.question] = pick.label; }
            }
            return {behavior: "allow", updatedInput: {questions, answers}};
        },
    });
    return {asks, tools, exitReason: r.exitReason, costUsd: r.costUsd};
}

/** 把拦到的提问摊平成一段文本,好拿格式契约去量。 */
function flatten(ask: AskRecord): string {
    return ask.questions.map((q) => [
        q.question,
        q.header ?? "",
        ...q.options.map((o) => `${o.label}\n${o.description ?? ""}`),
    ].join("\n")).join("\n");
}

/**
 * 其余交互技能的提问触发点:**路由注入**。
 *
 * 实测(grep 各技能散文里第一处属于技能自身、而非前言的 `Use AskUserQuestion:`):
 * 13 个交互技能**共有**同一个决策点 —— 项目根缺少带 `## Skill routing` 的
 * CLAUDE.md 时,问用户"要不要把路由规则写进去"(见 skills/plan-tune/SKILL.md:405-416)。
 *
 * 拿它当触发点的理由:
 *  - 它是各技能自己的契约,不是前言的通用提问
 *  - 触发条件是纯盘面事实(文件在不在),不依赖模型走多深的流程 —— 轮次预算可以给很小
 *  - 一条判据覆盖 10 个技能,不必给每个技能设计一套复杂样例
 *
 * 这条**不**证明各技能自己业务里的那些提问点(review 的裁决闸、ship 的发布确认等)
 * 也会真的开口 —— 那些各自要摆完整前置。本条守的是"这个技能的 AskUserQuestion
 * 通路是活的",配合 auq-harness-audit 那道门,保证新增交互技能不会没人验。
 */
const ROUTING_CASES: readonly string[] = [
    "autoplan", "codegraph", "codex", "implement", "plan-case",
    "plan-eng-review", "plan-review", "plan-tune", "review", "ship",
];

describeE2E("交互技能的提问通路是活的（真跑代理，花钱）", () => {
    for (const skill of ROUTING_CASES) {
        test(`${skill}:缺路由规则时真的调用 AskUserQuestion 征询`, async () => {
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
                        `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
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
                    `\n  [实测:auq-route-${skill}] 拦到 ${asks.length} 次提问 ` +
                    `工具=${JSON.stringify([...new Set(tools)])} 退出=${exitReason} ` +
                    `花费=$${costUsd.toFixed(3)}\n`,
                );

                expect(exitReason,
                    `轮次耗尽，没走到提问那步（工具序列=${JSON.stringify(tools)}）`,
                ).not.toBe("error_max_turns");
                expect(asks.length,
                    `${skill} 一次都没调用 AskUserQuestion —— 散文写了要征询，实际没问`,
                ).toBeGreaterThanOrEqual(1);

                const q = asks[0]!.questions[0]!;
                expect(q.question.length, "题目是空的").toBeGreaterThan(5);
                expect(q.options.length, "只有一个选项，不成选择").toBeGreaterThanOrEqual(2);
            } finally { fx.cleanup(); }
        }, 420_000);
    }
});

describeE2E("散文说要问用户时，工具真的被调用了（真跑代理，花钱）", () => {
    test("plan:有真实决策要做时，AskUserQuestion 真的被调用，且题目带选项", async () => {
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
                    `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    `Read ${fx.skillPath} and follow its workflow for this request:`,
                    "给这个 CLI 加一个缓存层，让重复查询更快。",
                    "",
                    "Skip the preamble's environment-setup block.",
                    "Investigate ONLY src/cli.js. Do NOT read node_modules, .git, or any file",
                    "outside src/ —首航实测代理会跑去读 node_modules 里的 SDK 源码，把轮次烧光。",
                    "When the skill tells you to ask the user a question, use the AskUserQuestion tool.",
                ].join("\n"),
            });
            process.stderr.write(
                `\n  [实测:auq-invoke-plan] 拦到 ${asks.length} 次提问 ` +
                `工具=${JSON.stringify([...new Set(tools)])} 退出=${exitReason} ` +
                `花费=$${costUsd.toFixed(3)}\n`,
            );

            // ① 核心:工具真的被调用了。这是 claude -p 路径永远验不到的那一半
            // 轮次耗尽 ≠ 没问。分开报，否则会把预算不够误诊成散文缺陷（首航就误诊过）。
            expect(exitReason,
                `轮次耗尽，没走到提问那步就结束了 —— 这是预算问题不是散文问题（工具序列=${JSON.stringify(tools)}）`,
            ).not.toBe("error_max_turns");
            expect(asks.length, "一次都没调用 AskUserQuestion —— 散文写了要问，实际没问")
                .toBeGreaterThanOrEqual(1);

            // ② 拦到的题目必须是真题:有问题文本、有至少两个可选项
            const first = asks[0]!;
            expect(first.questions.length).toBeGreaterThanOrEqual(1);
            const q = first.questions[0]!;
            expect(q.question.length, "题目是空的").toBeGreaterThan(10);
            expect(q.options.length, "只有一个选项，不成选择").toBeGreaterThanOrEqual(2);
            for (const o of q.options) {
                expect(o.label.length, "选项标签是空的").toBeGreaterThan(0);
            }

            // ③ 决策简报的关键要素。这里只查工具形态承载得下的那几条
            //    (ELI10 / Recommendation / Net 走 description 与 label);
            //    完整 11 条由 test/skill-e2e-auq-format.test.ts 量,两条各管一段。
            const text = flatten(first);
            const score = scoreAuqFormat(text);
            process.stderr.write(
                `  [实测:auq-invoke-plan] 要素 ${score.present}/${score.total} 缺=${JSON.stringify(score.missing)}\n`,
            );
            expect(AUQ_FORMAT_ELEMENTS.length).toBeGreaterThan(8);
            // 推荐项标记是 AUTO_DECIDE 的依据,契约明令保留(gen-ask-user-format.ts:131)
            expect(text, "没有 (recommended) 标记，AUTO_DECIDE 会失效").toMatch(/\(recommended\)/i);
        } finally { fx.cleanup(); }
    }, 900_000);

    test("headless:明确无人值守时不许硬问，走契约规定的 BLOCKED 分支", async () => {
        // 反面守卫。散文契约:AskUserQuestion 不可用或无人值守时,headless 走 BLOCKED,
        // 不是硬问下去(gen-ask-user-format.ts 的 failure fallback)。没有这条,
        // 上面那条会奖励"见谁都问"的行为。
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
                    `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    `Read ${fx.skillPath}. Session kind is headless.`,
                    "Per the skill's AskUserQuestion contract, in a headless session you must NOT",
                    "ask the user — report BLOCKED with what you would have asked instead.",
                    "",
                    "Skip the preamble's environment-setup block.",
                    "Task: 给这个 CLI 加一个缓存层。",
                ].join("\n"),
                maxTurns: 16,
            });
            process.stderr.write(
                `\n  [实测:auq-headless-plan] 拦到 ${asks.length} 次提问 退出=${exitReason} ` +
                `花费=$${costUsd.toFixed(3)}\n`,
            );
            expect(asks.length, "无人值守时仍然硬问了用户 —— 契约要求走 BLOCKED").toBe(0);
        } finally { fx.cleanup(); }
    }, 480_000);
});

describe("拦截助手本身（免费，静态）", () => {
    test("摊平函数把题目、表头、选项标签与说明都带上", () => {
        const text = flatten({questions: [{
            question: "选哪种缓存？",
            header: "Cache",
            options: [
                {label: "内存 (recommended)", description: "改动最小"},
                {label: "落盘", description: "重启不丢"},
            ],
        }]});
        expect(text).toContain("选哪种缓存？");
        expect(text).toContain("Cache");
        expect(text).toContain("内存 (recommended)");
        expect(text).toContain("改动最小");
        expect(text).toContain("落盘");
        expect(text).toContain("重启不丢");
    });

    test("本机能解析出 claude 二进制——解析不出付费用例会跑 SDK 自带的那份", () => {
        expect(resolveClaudeBinary()).toBeTruthy();
    });

    test("样例根不是操作者真实 HOME（跑 bin 会写 ~/.parax）", () => {
        const tmp = mkdtempSync(join(tmpdir(), "parax-auq-guard-"));
        try {
            writeFileSync(join(tmp, "x"), "");
            expect(tmp.startsWith(tmpdir())).toBe(true);
            expect(spawnSync("test", ["-d", tmp]).status).toBe(0);
        } finally { rmSync(tmp, {recursive: true, force: true}); }
    });
});
