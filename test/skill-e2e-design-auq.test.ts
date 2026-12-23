/**
 * @fileoverview 验证各设计 Skill 会询问缺失的初始决策
 */
import {describe, expect, test} from "bun:test";
import {writeFileSync} from "node:fs";
import {join} from "node:path";

import {
    passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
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

// 首个业务决策应包含的选项
const OPTIONS: Record<DesignDecisionSkill, RegExp[]> = {
    "design-consultation": [/root|DESIGN\.md|project.wide/i, /\bplan\b/i],
    "design-shotgun": [/new|explor|scratch/i, /improv|existing|revisit|refine/i],
    "design-html": [/design-(?:shotgun|consultation|review)|design skill/i, /free.?form|describ|description|text prompt/i],
    "design-review": [/url|https?:|local(?:host)?|running (?:app|page|site)|address/i],
};

describeE2E("Design Skill decisions", () => {
    for (const skill of DESIGN_DECISION_SKILLS) {
        test(`${skill} asks instead of guessing its first unresolved business decision`, async () => {
            const fx = setupSkillFixture({
                repoRoot: ROOT,
                skillName: skill,
                tmpPrefix: `parax-e2e-${skill}-auq-`,
            });
            const questions: AuqToolRecord["questions"] = [];

            try {
                const binary = resolveClaudeBinary();
                const result = await runAgentSdkTest({
                    systemPrompt: {type: "preset", preset: "claude_code"},
                    userPrompt: [
                        `Automated /${skill} decision test.`,
                        `Read the generated Skill at ${fx.skillPath}.`,
                        MISSING_INPUT[skill],
                        "Skip the generic preamble and routing. Execute only the first unresolved business decision using the supplied context.",
                        "Use AskUserQuestion exactly as the Skill requires; do not guess.",
                        "After receiving the answer, acknowledge it and stop without creating or changing artifacts.",
                    ].join("\n"),
                    workingDirectory: fx.root,
                    runtimeRoot: fx.root,
                    model: evalsModel(),
                    maxTurns: 10,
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
                        for (const question of record.questions ?? []) {
                            questions.push(question);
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
                expect(questions.length).toBeGreaterThan(0);
                const first = questions[0]!;
                const choices = first.options.map(({label, description}) => `${label} ${description ?? ""}`);
                expect(choices.length).toBeGreaterThan(1);
                const [primary, alternative] = OPTIONS[skill];
                expect(choices.some((text, index) => primary!.test(text) && (!alternative ||
                    choices.some((other, next) => index !== next && alternative.test(other)))), JSON.stringify(first)).toBe(true);
                expect(result.toolCalls.filter((call) => call.tool === "AskUserQuestion")).toHaveLength(1);
                expect(result.toolCalls.some((call) => ["Write", "Edit", "Bash"].includes(call.tool)))
                    .toBe(false);
            } finally {
                fx.cleanup();
            }
        }, 480_000);
    }
});
