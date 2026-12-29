/**
 * @fileoverview 验证各调用方的反证对象、时机、搜索边界和结果分支
 */
import {describe, expect, test} from "bun:test";
import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import type {BuildContext} from "../scripts/resolvers";

const ctx: BuildContext = {skillName: "", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};

// 五个调用方
const CALLERS = ["plan-review", "plan-eng-review", "plan-case-review", "implement", "review"];

/**
 * 生成指定调用方的反证规则，并把换行换成空格
 * @param skillName 调用方 Skill 名称
 * @param hostName 构建宿主
 * @returns 换行换成空格后的规则
 */
function rule(skillName: string, hostName?: string): string {
    return genCounterEvidence({...ctx, skillName, hostName}).replace(/\s+/g, " ");
}

describe("counter-evidence generator", () => {
    test.each(CALLERS)("%s respects an existing refusal and reuses applicable search results", (skillName) => {
        const output = rule(skillName);
        expect(output).toContain("Do not add a search-permission question here.");
        expect(output).toContain("If public search was declined, skip new searches and continue with the evidence already available.");
        expect(output).toContain("Reuse results from this run when the same query still applies; search only for what remains unanswered.");
        expect(output).toContain("Use the host's public search tool with general terms only. Leave out project names and internal identifiers.");
    });

    test.each([
        ["plan-review", "before the scope review"],
        ["plan-eng-review", "inside the scope check, before the formal engineering review starts"],
        ["plan-case-review", "after the cases are prepared and before the adversarial review"],
        ["implement", "before relying on that choice"],
        ["review", "before recommending or adopting the fix"],
    ])("%s runs at the point where its caller needs the findings", (skillName, timing) => {
        expect(rule(skillName)).toContain(`Run this check ${timing}.`);
        if (skillName === "implement") {
            expect(rule(skillName)).not.toMatch(/second[- ]opinion|outside review|adversarial review/i);
        }
    });

    test.each(CALLERS)("%s grades findings with the three knowledge layers and handles no result and no search", (skillName) => {
        const output = rule(skillName);
        expect(output).toContain("grade it with the preamble's three knowledge layers (Layer 1 tried and true, Layer 2 new and popular, Layer 3 first principles)");
        expect(output).toContain("Say what you looked for and that this search found no match.");
        expect(output).toContain("Do not conclude that it does not exist.");
        expect(output).toContain("If the search tool is unavailable before you send a query, say so and continue with the remaining checks.");
        expect(output).toContain("If a query fails, report the actual error, keep the results already obtained, and continue with the remaining checks.");
        expect(output).toMatch(/Skip this check only for a documentation-only project with no code to verify and no technical information that could be out of date\..*counter-evidence skipped — document project/);
    });

    test("engineering review checks built-ins, current practice and known problems, and names droppable work", () => {
        const output = rule("plan-eng-review");
        for (const text of ["**built-in**", "**current practice**", "**known problems**"]) {
            expect(output).toContain(text);
        }
        expect(output).toContain("each architectural pattern, infrastructure component, or concurrency approach that remains after the reuse ladder");
        expect(output).toContain("Use the example searches only for questions that still need public evidence.");
        expect(output).toContain("<pattern> best practice <current year>");
        expect(output).toContain("If the plan hand-rolls something the runtime or framework already ships, report which self-built work can be dropped and the conditions under which the built-in fits");
    });

    test("each caller checks its own object", () => {
        const plan = rule("plan-review");
        expect(plan).toContain("Is there a now-standard alternative the plan ignored?");
        expect(plan).toContain("why the usual approach works or fails in this setting");
        expect(plan).toContain("To decide whether the usual approach fits, weigh established practice and any available search results against what this plan's constraints imply.");
        expect(plan).toContain("Use the findings to test the plan's assumptions, identify what can be reused, clarify the intended outcome, and compare approaches.");
        const caseReview = rule("plan-case-review");
        expect(caseReview).toContain("these cases miss");
        expect(caseReview).toContain("Include any gaps you find in the input to the upcoming adversarial review.");
        expect(rule("implement")).toContain("the library / API / version chosen while writing the code");
        expect(rule("implement")).toContain("Is this library/API current and non-deprecated? Right version and signature?");
        const paragraphs = genCounterEvidence({...ctx, skillName: "implement"}).split("\n\n");
        expect(paragraphs).toContain("If the evidence resolves the question, proceed. If the user still needs to make a choice, show the evidence and get their decision before relying on it.");
        const review = rule("review");
        expect(review).toContain("Does the fix fit the framework version in use, and is it still recommended for that version?");
        expect(review).toContain("Does a newer version ship a built-in");
        expect(review).toContain("match the current documentation");
    });

    test.each([
        [undefined, "AskUserQuestion"], ["claude", "AskUserQuestion"],
        ["codex", "question using `request_user_input` or the preamble fallback"], ["agy", "question using `ask_question`"],
    ] as const)("%s pairs conflicting evidence into one question only in both planning reviews", (hostName, question) => {
        for (const skillName of CALLERS) {
            const output = rule(skillName, hostName);
            const isPlanningReview = ["plan-review", "plan-eng-review"].includes(skillName);
            expect(output.includes("7. Record support and counter-evidence separately")).toBe(isPlanningReview);
            expect(output.includes(`ask one ${question}`)).toBe(isPlanningReview);
            if (isPlanningReview) {
                expect(output).toContain("If only a technical fact is in doubt, note what remains unverified and continue with the remaining checks without asking.");
                expect(output).toContain("If they point to the same outcome, resolve it without asking.");
                expect(output).toContain("If the calling workflow already has a question about that decision, include the evidence, condition, and recommendation in that question.");
                expect(output).toContain(`For each remaining conflict that needs the user's decision, ask one ${question}.`);
            }
        }
    });

    test("returns nothing for other callers", () => {
        expect(genCounterEvidence({...ctx, skillName: "ship"})).toBe("");
    });
});
