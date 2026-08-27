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
    "design-consultation": "The target could be the root Design System or one selected Plan, but neither has been chosen.",
    "design-shotgun": "No exact source, direction count, or image-generation spend has been approved.",
    "design-html": "No exact source or output format has been selected.",
    "design-review": "No target URL, review mode, or fix authorization has been selected.",
};

describeE2E("Design Skill decisions", () => {
    for (const skill of DESIGN_DECISION_SKILLS) {
        test(`${skill} asks instead of guessing its missing Step 0 decision`, async () => {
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
                        "Execute only the first unresolved Step 0 decision.",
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
                expect(result.toolCalls.some((call) => call.tool === "AskUserQuestion")).toBe(true);
                expect(result.toolCalls.some((call) => ["Write", "Edit", "Bash"].includes(call.tool)))
                    .toBe(false);
            } finally {
                fx.cleanup();
            }
        }, 480_000);
    }
});
