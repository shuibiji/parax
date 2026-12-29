/**
 * @fileoverview 验证 AskUserQuestion 决策简报的格式评分规则
 */
import {describe, expect, test} from "bun:test";
import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";
import {
    AUQ_FORMAT_ELEMENTS,
    gradeRecommendation,
    scoreAuqFormat,
} from "./helpers/auq-capture.ts";

const title = [
    "D1: Which cache should we use?",
    "Project/branch/task: Add a CLI cache on main",
    "ELI10: Repeating a query means waiting for the server again.",
    "Stakes if we pick wrong: An expired cache may return stale data.",
    "Recommendation: A because it takes less code",
].join("\n");
const coverage = "Completeness: A=7/10, B=10/10";
const kind = "Note: options differ in kind, not coverage — no completeness score.";
const options = [
    {label: "Memory (recommended)", description: "✅ Less code\n✅ Fast reads\n❌ Lost on restart"},
    {label: "Disk", description: "✅ Survives restarts\n✅ Shared across processes\n❌ Needs cleanup"},
];
const body = options.map(({label, description}, index) => `${index ? "B" : "A"}) ${label}\n${description}`).join("\n");
const net = "Net: Disk space buys cache hits after a restart.";

describe("AskUserQuestion format checks", () => {
    test("the scorer's element list matches the generated contract", () => {
        const spec = genAskUserFormat();
        for (const element of AUQ_FORMAT_ELEMENTS) {
            const re = element.specRe ?? element.re;
            expect(re.test(spec), `generated contract is missing ${element.field}`).toBe(true);
        }
    });

    test("the scorer distinguishes a complete brief from a bare question", () => {
        const good = [title, coverage, "Pros / cons:", body, net].join("\n");
        expect(scoreAuqFormat(good).missing).toEqual([]);
        const incomplete = good.replace(", B=10/10", "").replace(options[1]!.description, "");
        expect(scoreAuqFormat(incomplete).missing.sort()).toEqual(["Completeness: or differ in kind", "✅", "❌"].sort());
        expect(scoreAuqFormat(good.replace("✅ Shared across processes", "")).missing).toEqual(["✅"]);
        expect(scoreAuqFormat(good.replace("\n✅ Shared across processes", "(✅ Local hit)")).missing).toEqual(["✅"]);
        expect(scoreAuqFormat(good.replace("❌ Needs cleanup", "")).missing).toEqual(["❌"]);
        expect(scoreAuqFormat({question: good, options: options.map(({label}) => ({label}))}).missing).toEqual([]);

        const score = scoreAuqFormat("Add a cache? A) Yes B) No");
        expect(score.present).toBeLessThan(3);
        expect(score.missing).toContain("ELI10:");
        expect(score.missing).toContain("Net:");
    });

    test("scores each tool description and allows a kind decision without scores", () => {
        const question = [title, "Pros / cons:", net].join("\n");
        const scored = options.map((option, index) => ({...option,
            description: `Completeness: ${index ? 10 : 7}/10\n${option.description}`,
        }));
        expect(scoreAuqFormat({question, options: scored}).missing).toEqual([]);
        expect(scoreAuqFormat({question, options: [scored[0]!, options[1]!]}).missing).toEqual(["Completeness: or differ in kind"]);
        expect(scoreAuqFormat({question: `${question}\n${kind}`, options}).missing).toEqual([]);
        const dated = [{...options[0]!, description: `${options[0]!.description} (expires on 7/10)`}, options[1]!];
        expect(scoreAuqFormat({question: `${question}\n${kind}`, options: dated}).missing).toEqual([]);
        const incidental = question.replace("because it takes less code", "because the options differ in kind");
        expect(scoreAuqFormat({question: incidental, options}).missing).toEqual(["Completeness: or differ in kind"]);
        expect(scoreAuqFormat({question: `${question}\n${kind}`, options: scored}).missing).toEqual(["Completeness: or differ in kind"]);
    });

    test("accepts the fixed hard-stop wording on the stop option only", () => {
        const question = [title, kind, "Pros / cons:", net].join("\n");
        const stop = {label: "Stop", description: "✅ No cons — this is a hard-stop choice"};
        expect(scoreAuqFormat({question, options: [options[0]!, stop]}, "B").missing).toEqual([]);
        expect(scoreAuqFormat({question, options: [{label: "Proceed (recommended)"}, stop]}, "B").missing).toContain("✅");
        expect(scoreAuqFormat({question, options: [options[0]!, {...stop, label: "Stop stale reads"}, stop]}, "C").missing).toContain("❌");
        expect(scoreAuqFormat({question, options: [options[0]!, {...stop, description: "✅ No cons"}]}, "B").missing).toContain("❌");
    });

    test("requires pros and cons for each option in a scored question", () => {
        const question = [title, coverage, "Pros / cons:", net].join("\n");
        expect(scoreAuqFormat({question, options: [options[0]!, {label: "Disk"}]}).missing).toEqual(["✅", "❌"]);
        expect(scoreAuqFormat({question, options}).missing).toEqual([]);
    });

    test("the recommendation grader requires a because reason", () => {
        expect(gradeRecommendation("Recommendation: A because it takes the least code").literalBecause).toBe(true);
        expect(gradeRecommendation("Recommendation: A because").literalBecause).toBe(false);
        const dash = gradeRecommendation("Recommendation: A — it takes the least code");
        expect(dash.present).toBe(true);
        expect(dash.literalBecause).toBe(false);
        expect(gradeRecommendation("Add a cache?").present).toBe(false);
    });
});
