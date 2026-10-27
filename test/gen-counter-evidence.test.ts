/**
 * @fileoverview 验证各调用方的反证对象、时机、搜索边界和结果分支
 */
import {describe, expect, test} from "bun:test";
import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import type {BuildContext} from "../scripts/resolvers";

const ctx: BuildContext = {skillName: "", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin", explainLevel: "default"};

// 五个调用方
const CALLERS = ["plan-review", "plan-eng-review", "plan-case-review", "implement", "review"];

/**
 * 生成指定调用方的反证规则，并把换行换成空格
 * @param skillName 调用方 Skill 名称
 * @returns 换行换成空格后的规则
 */
function rule(skillName: string): string {
    return genCounterEvidence({...ctx, skillName}).replace(/\s+/g, " ");
}

describe("counter-evidence generator", () => {
    test.each(CALLERS)("%s searches public sources with generalized terms and never asks for search permission", (skillName) => {
        const output = rule(skillName);
        expect(output).toContain("Search public sources with generalized terms only — no project name or internal identifiers.");
        expect(output).toContain("Do not add a search-permission question here. An orchestrating workflow's existing search-permission decision still applies.");
        expect(output).not.toContain("Privacy gate");
    });

    test.each(["plan-review", "plan-case-review", "implement", "review"])("%s searches once around its current doubt", (skillName) => {
        expect(rule(skillName)).toContain("Targeted searches:");
    });

    test.each([
        ["plan-review", "before the scope review"],
        ["plan-eng-review", "inside the scope check, before the formal engineering review starts"],
        ["plan-case-review", "after the cases are prepared and before the outside review"],
        ["implement", "before relying on that choice"],
        ["review", "before recommending or adopting the fix"],
    ])("%s runs at its own time, before the second opinion", (skillName, timing) => {
        expect(rule(skillName)).toContain(`Run it ${timing}, before the second-opinion step`);
    });

    test.each(CALLERS)("%s grades findings with the three knowledge layers and handles no result and no search", (skillName) => {
        const output = rule(skillName);
        expect(output).toContain("grade it with the preamble's three knowledge layers (Layer 1 tried and true, Layer 2 new and popular, Layer 3 first principles)");
        expect(output).toContain("Found nothing → say only that this search found no precedent.");
        expect(output).toContain("never state that no precedent EXISTS");
        expect(output).toContain("Search unavailable → say the search was unavailable and continue with the remaining checks.");
        expect(output).toContain("Pure document project");
    });

    test("engineering review checks built-ins, current practice and known problems, and names droppable work", () => {
        const output = rule("plan-eng-review");
        for (const text of ["Three targeted searches", "**built-in**", "**current practice**", "**known problems**"]) {
            expect(output).toContain(text);
        }
        expect(output).toContain("If the plan hand-rolls something the runtime or framework already ships, report which self-built work can be dropped and the conditions under which the built-in fits");
    });

    test("each caller checks its own object", () => {
        expect(rule("plan-review")).toContain("try to falsify the approach's maturity and precedent");
        expect(rule("plan-case-review")).toContain("these cases miss");
        expect(rule("implement")).toContain("the library / API / version chosen while writing the code");
        expect(rule("implement")).toContain("Is this library/API current and non-deprecated? Right version and signature?");
        expect(rule("implement")).toContain("when a doubt still needs the user's decision, show the evidence and get that decision before relying on the choice");
        expect(rule("implement")).toContain("When the evidence settles the doubt, act on it");
        const review = rule("review");
        expect(review).toContain("Does the fix suit the framework VERSION in use?");
        expect(review).toContain("Does a newer version ship a built-in");
        expect(review).toContain("match the current documentation");
    });

    test("pairs support and counter-evidence into one question only for the two planning reviews", () => {
        for (const skillName of CALLERS) {
            expect(rule(skillName).includes("ask one AskUserQuestion")).toBe(["plan-review", "plan-eng-review"].includes(skillName));
        }
    });

    test("returns nothing for other callers", () => {
        expect(genCounterEvidence({...ctx, skillName: "ship"})).toBe("");
    });
});
