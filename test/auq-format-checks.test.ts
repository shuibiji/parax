/**
 * @fileoverview 验证 AskUserQuestion 决策简报的格式评分规则
 */
import {describe, expect, test} from "bun:test";
import type {Query} from "@anthropic-ai/claude-agent-sdk";
import {runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";
import {
    AUQ_FORMAT_ELEMENTS,
    gradeRecommendation,
    interceptAuq,
    type AuqToolRecord,
    scoreAuqFormat,
} from "./helpers/auq-capture.ts";

const title = [
    "D1 — 选哪种缓存",
    "Project/branch/task: main 分支，给 CLI 加缓存",
    "ELI10: 重复查询需要再次等待服务器。",
    "Stakes if we pick wrong: 缓存过期会返回旧结果。",
    "Recommendation: A because 改动小",
].join("\n");
const coverage = "Completeness: A=7/10, B=10/10";
const kind = "Note: options differ in kind, not coverage — no completeness score.";
const options = [
    {label: "内存 (recommended)", description: "✅ 改动小\n✅ 读取快\n❌ 重启后失效"},
    {label: "落盘", description: "✅ 重启后保留\n✅ 多进程共享\n❌ 需要清理旧文件"},
];
const body = options.map(({label, description}, index) => `${index ? "B" : "A"}) ${label}\n${description}`).join("\n");
const net = "Net: 用存储空间换取重启后的命中率。";

describe("AskUserQuestion format checks", () => {
    test("the scorer's element list matches the generated contract", () => {
        const spec = genAskUserFormat();
        for (const element of AUQ_FORMAT_ELEMENTS) {
            const re = element.specRe ?? element.re;
            expect(re.test(spec), `generated contract is missing ${element.field}`).toBe(true);
        }
        expect(AUQ_FORMAT_ELEMENTS.length).toBeGreaterThan(8);
    });

    test("the scorer distinguishes a complete brief from a bare question", () => {
        const good = [title, coverage, "Pros / cons:", body, net].join("\n");
        expect(scoreAuqFormat(good).missing).toEqual([]);
        const incomplete = good.replace(", B=10/10", "").replace(options[1]!.description, "");
        expect(scoreAuqFormat(incomplete).missing.sort()).toEqual(["Completeness: or differ in kind", "✅", "❌"].sort());
        expect(scoreAuqFormat(good.replace("✅ 多进程共享", "")).missing).toEqual(["✅"]);
        expect(scoreAuqFormat(good.replace("\n✅ 多进程共享", "（✅ 本地命中）")).missing).toEqual(["✅"]);
        expect(scoreAuqFormat(good.replace("❌ 需要清理旧文件", "")).missing).toEqual(["❌"]);
        expect(scoreAuqFormat({question: good, options: options.map(({label}) => ({label}))}).missing).toEqual([]);

        const score = scoreAuqFormat("要不要加缓存？A) 加 B) 不加");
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
        const dated = [{...options[0]!, description: `${options[0]!.description}（7/10 到期）`}, options[1]!];
        expect(scoreAuqFormat({question: `${question}\n${kind}`, options: dated}).missing).toEqual([]);
        const incidental = question.replace("because 改动小", "because the options differ in kind");
        expect(scoreAuqFormat({question: incidental, options}).missing).toEqual(["Completeness: or differ in kind"]);
        expect(scoreAuqFormat({question: `${question}\n${kind}`, options: scored}).missing).toEqual(["Completeness: or differ in kind"]);
    });

    test("accepts the fixed hard-stop wording on the stop option only", () => {
        const question = [title, kind, "Pros / cons:", net].join("\n");
        const stop = {label: "停止", description: "✅ No cons — this is a hard-stop choice"};
        expect(scoreAuqFormat({question, options: [options[0]!, stop]}, "B").missing).toEqual([]);
        expect(scoreAuqFormat({question, options: [{label: "执行 (recommended)"}, stop]}, "B").missing).toContain("✅");
        expect(scoreAuqFormat({question, options: [options[0]!, {...stop, label: "Stop stale reads"}, stop]}, "C").missing).toContain("❌");
        expect(scoreAuqFormat({question, options: [options[0]!, {...stop, description: "✅ No cons"}]}, "B").missing).toContain("❌");
    });

    test("the query provider captures the incomplete first tool input before a complete question", async () => {
        const asks: AuqToolRecord[] = [];
        const question = [title, coverage, "Pros / cons:", net].join("\n");
        const first = {questions: [{question, options: [options[0]!, {label: "落盘"}]}]};
        const next = {questions: [{question, options}]};
        const result = await runAgentSdkTest({
            systemPrompt: "", userPrompt: "Choose storage for repeated CLI queries.",
            runtimeRoot: process.cwd(), workingDirectory: process.cwd(),
            canUseTool: interceptAuq(asks),
            queryProvider: ({options: sdk}) => (async function* () {
                for (const [index, input] of [first, next].entries()) {
                    const id = `ask-${index}`;
                    const decision = await sdk!.canUseTool!("AskUserQuestion", input, {
                        signal: new AbortController().signal, toolUseID: id, requestId: id,
                    });
                    expect(decision?.behavior).toBe("deny");
                }
                yield {type: "result", subtype: "success"};
            })() as unknown as Query,
        });
        expect(result.exitReason).toBe("success");
        expect(asks).toEqual([first, next]);
        expect(scoreAuqFormat(asks[0]!.questions[0]!).missing).toEqual(["✅", "❌"]);
        expect(scoreAuqFormat(asks[1]!.questions[0]!).missing).toEqual([]);
    });

    test("the recommendation grader requires a because reason", () => {
        expect(gradeRecommendation("Recommendation: A because 改动最小").literalBecause).toBe(true);
        expect(gradeRecommendation("Recommendation: A because").literalBecause).toBe(false);
        const dash = gradeRecommendation("Recommendation: A — 改动最小");
        expect(dash.present).toBe(true);
        expect(dash.literalBecause).toBe(false);
        expect(gradeRecommendation("要不要加缓存？").present).toBe(false);
    });
});
