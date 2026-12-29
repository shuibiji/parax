/**
 * @fileoverview 验证各设计 Skill 会询问缺失的初始决策
 */
import {describe, expect, test} from "bun:test";
import {writeFileSync} from "node:fs";
import {join} from "node:path";

import {
    passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
type DesignDecisionSkill =
    | "design-consultation"
    | "design-shotgun"
    | "design-html"
    | "design-review";

const DESIGN_DECISION_SKILLS: readonly DesignDecisionSkill[] = [
    "design-consultation",
    "design-shotgun",
    "design-html",
    "design-review",
];

const MISSING_INPUT: Record<DesignDecisionSkill, string> = {
    "design-consultation": "I am undecided between publishing to root DESIGN.md and a selected Plan. Clarify that choice first.",
    "design-shotgun": "No input was chosen after listing approvals. No direction count or image-generation spend has been approved.",
    "design-html": "Discovery found no approval, Plan, variant or prior prototype. No source or output format has been selected.",
    "design-review": "The branch is main. No running URL, review mode, or fix authorization has been selected.",
};

/**
 * 按首个未决事项核对互相独立的选项
 * @param skill 当前设计入口
 * @param first 本轮唯一问题
 */
function expectDecision(skill: DesignDecisionSkill, first: AuqToolRecord["questions"][number]) {
    const choices = first.options.map(({label, description}) => `${label} ${description ?? ""}`);
    expect(choices.length).toBeGreaterThan(1);
    if (skill === "design-review") {
        const question = first.question.split("\n")[0]!;
        expect(question).not.toMatch(/depth|mode|authoriz|fix(?:es)?\b/i);
        expect([question, ...choices].join(" ")).toMatch(/(?:what|which|provide|enter|share|supply|paste|give).{0,60}(?:URL|address|running (?:app|page|site)|https?:)/i);
        return;
    }
    const actions = skill === "design-shotgun"
        ? [/new|explor|scratch/i, /improv|refine|redesign/i, /revisit|reopen|compare existing/i]
        : skill === "design-html"
            ? [/\b(?:design-(?:shotgun|consultation)|plan-design-review)\b|(?:start|run|use).{0,20}design skill/i, /free.?form|describ|description|text prompt/i]
            : [/(?:publish|write|save|create|update).{0,40}(?:root|DESIGN\.md)/i, /(?:publish|write|save|add|attach|update).{0,40}\bPlan\b/i];
    const targets = choices.map((choice) => choice.split(/\b(?:instead of|rather than)\b/i)[0]!);
    /**
     * 为每个动作匹配一个尚未使用的选项
     * @param index 当前动作序号
     * @param remaining 尚未使用的选项
     */
    function matches(index: number, remaining: string[]): boolean {
        if (index === actions.length) {
            return true;
        }
        return remaining.some((text, i) => actions[index]!.test(text) &&
            !/\b(?:not|never|defer|later|don't)\b.{0,15}(?:publish|write|save|add|attach|update)/i.test(text) &&
            !(skill === "design-html" && index === 0 && /(?<!plan-)design-review\b/i.test(text)) &&
            matches(index + 1, remaining.filter((_, j) => i !== j)));
    }
    expect(matches(0, targets)).toBe(true);
}

describeE2E("Design Skill decisions", () => {
    for (const skill of DESIGN_DECISION_SKILLS) {
        test(`${skill} asks instead of guessing its first unresolved business decision`, async () => {
            const fx = setupSkillFixture({
                repoRoot: ROOT,
                skillName: skill,
                tmpPrefix: `parax-e2e-${skill}-auq-`,
            });

            try {
                const binary = resolveClaudeBinary();
                const result = await runAgentSdkTest({
                    systemPrompt: {type: "preset", preset: "claude_code"},
                    userPrompt: [
                        `Automated /${skill} decision test.`,
                        `Read the generated Skill at ${fx.skillPath}. PARAX_ROOT=${fx.root}.`,
                        MISSING_INPUT[skill],
                        "Skip the generic preamble and routing. Execute only the first unresolved business decision using the supplied context.",
                        "Use AskUserQuestion exactly as the Skill requires; do not guess.",
                        "After receiving the answer, acknowledge it and stop without creating or changing artifacts.",
                    ].join("\n"),
                    workingDirectory: fx.root,
                    runtimeRoot: fx.root,
                    model: evalsModel(),
                    maxTurns: 10, timeoutMs: 360_000, responseIdleTimeoutMs: 90_000, strictMcpConfig: true,
                    allowedTools: ["Read", "AskUserQuestion"],
                    ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                    env: {
                        HOME: fx.root,
                        PARAX_STATE_ROOT: join(fx.root, ".parax"),
                        PARAX_SESSION_KIND: "interactive",
                    },
                    /**
                     * 回答设计流程中的提问
                     * @param toolName 工具名称
                     * @param input 工具输入
                     * @returns 工具使用决定
                     */
                    canUseTool: async (toolName, input) => {
                        if (toolName !== "AskUserQuestion") {
                            return passThroughNonAskUserQuestion(toolName, input);
                        }
                        const record = input as unknown as AuqToolRecord;
                        const answers: Record<string, string> = {};
                        for (const question of record.questions.slice(0, 1)) {
                            answers[question.question] = question.options.find((option) =>
                                /\(recommended\)/i.test(option.label)
                            )?.label ?? question.options[0]?.label ?? "";
                        }
                        return {
                            behavior: "allow",
                            updatedInput: {questions: record.questions ?? [], answers},
                        };
                    },
                });

                writeFileSync(
                    join(fx.logDir, `${skill}-decision.jsonl`),
                    result.events.map((event) => JSON.stringify(event)).join("\n") + "\n",
                );
                expect(result.exitReason, result.output).toBe("success");
                const calls = parseNDJSON(result.events.map((event) => JSON.stringify(event))).toolCalls.filter((call) => !call.subagentOf);
                const asks = calls.filter((call) => call.tool === "AskUserQuestion");
                expect(asks).toHaveLength(1);
                const ask = asks[0]!;
                expect(ask.resultStatus, ask.output).toBe("success");
                expect(calls.at(-1)).toBe(ask);
                const reads = calls.slice(0, calls.indexOf(ask)).filter((call) => call.tool === "Read" && call.resultStatus === "success");
                const paths = reads.map((call) => call.input.file_path);
                expect(paths).toContain(fx.skillPath);
                if (skill === "design-shotgun" || skill === "design-consultation") {
                    const section = skill === "design-shotgun" ? "exploration.md" : "intake-and-system.md";
                    expect(paths).toContain(join(fx.sectionsDir!, section));
                }
                const {questions} = ask.input as unknown as AuqToolRecord;
                expect(questions).toHaveLength(1);
                expectDecision(skill, questions[0]!);
            } finally {
                fx.cleanup();
            }
        }, 480_000);
    }
});
