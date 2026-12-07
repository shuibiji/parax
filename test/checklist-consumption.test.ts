/**
 * @fileoverview 验证清单消费证据提取器的合成转录
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {
    REVIEW_CHECKLIST_CASES,
    mergedChecklistScore,
    reviewChecklistEvidence,
    reviewChecklistFindings,
} from "./helpers/checklist-consumption.ts";
import type {SkillRunResult, ToolCall} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");

type ChecklistCase = (typeof REVIEW_CHECKLIST_CASES)[number];

/**
 * 返回清单参考文件路径
 * @param item 清单场景
 * @returns 参考文件路径
 */
function referencePath(item: ChecklistCase): string {
    return join(
        ROOT,
        "skills",
        "checklists",
        "references",
        item.reference,
    );
}

/**
 * 构造清单消费运行结果
 * @param toolCalls 工具调用记录
 * @returns Skill 运行结果
 */
function result(toolCalls: ToolCall[]): SkillRunResult {
    return {
        toolCalls,
        exitReason: "success",
        duration: 1,
        output: "",
        costUsd: 0,
        turnsUsed: 1,
        usageReported: true,
        transcript: [],
        model: "fixture",
    };
}

/**
 * 构造清单文件读取记录
 * @param path 清单路径
 * @param subagentOf 父级 Agent 工具标识
 * @param extraInput 额外读取参数
 * @returns Read 工具记录
 */
function readCall(
    path: string,
    subagentOf?: string,
    extraInput: Record<string, unknown> = {},
): ToolCall {
    return {
        tool: "Read",
        input: {file_path: path, ...extraInput},
        resultStatus: "success",
        output: "rules",
        ...(subagentOf ? {subagentOf} : {}),
    };
}

/**
 * 构造清单执行 Agent 记录
 * @param prompt Agent 提示词
 * @param output Agent 输出
 * @returns Agent 工具记录
 */
function agentCall(prompt: string, output: string): ToolCall {
    return {
        tool: "Agent",
        input: {prompt},
        resultStatus: "success",
        output,
        toolUseId: "agent-call",
    };
}

/**
 * 构造清单发现记录
 * @param item 清单场景
 * @returns 发现记录 JSON
 */
function finding(item: ChecklistCase): string {
    return JSON.stringify({
        severity: "CRITICAL",
        confidence: 9,
        path: item.defectPath,
        category: item.checklist,
        summary: item.sampleFinding,
        checklist: item.checklist,
    });
}

/**
 * 构造完整清单消费工具记录
 * @param item 清单场景
 * @param output Agent 输出
 * @returns 工具调用记录
 */
function consumedCalls(item: ChecklistCase, output = finding(item)): ToolCall[] {
    const path = referencePath(item);
    if (item.checklist === "gap-sweep") {
        return [agentCall(`Read ${path} in full.`, output), readCall(path, "agent-call")];
    }
    return [readCall(path), agentCall(`CHECKLIST:\n${readFileSync(path, "utf8")}`, output)];
}

describe("review checklist consumption evidence", () => {
    for (const item of REVIEW_CHECKLIST_CASES) {
        test(`${item.checklist} hands off its material and merges its own finding`, () => {
            const findings = reviewChecklistFindings(result(consumedCalls(item)), ROOT, item.checklist);
            expect(findings).toEqual([JSON.parse(finding(item))]);
            expect(reviewChecklistEvidence(findings!, `${item.checklist}\n${item.defectPath}\n${item.sampleFinding}`, item))
                .toEqual({matchingFinding: true, reportCarriesFinding: true});
        });
    }

    test("only a successful NO FINDINGS reply counts as zero hits", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        expect(reviewChecklistFindings(result(consumedCalls(item, "NO FINDINGS\n")), ROOT, item.checklist)).toEqual([]);
        const other = finding(REVIEW_CHECKLIST_CASES[1]!);
        for (const reply of ["", "NO FINDINGS\n" + other, other, JSON.stringify({checklist: item.checklist})]) {
            expect(reviewChecklistFindings(result(consumedCalls(item, reply)), ROOT, item.checklist)).toBeUndefined();
        }
    });

    test("only simplification advisories count as suggestions and target errors keep their diagnostic", () => {
        const path = join(ROOT, "skills/checklists/references/simplification.md");
        const material = readFileSync(path, "utf8");
        const suggestion = JSON.parse(material.match(/^`(\{[^\n]+\})`$/m)![1]!);
        const failure = {severity: "CRITICAL", confidence: 10, path: "src/report.ts", category: "review-integrity",
            summary: "Target read failed", evidence: "ENOENT", checklist: "simplification"};
        for (const [row, expected] of [
            [suggestion, [suggestion]], [failure, [failure]], [{...suggestion, advisory: false}, undefined],
            [{...suggestion, severity: "CRITICAL"}, undefined], [{...suggestion, category: "correctness"}, undefined],
        ]) {
            const calls = [readCall(path), agentCall(material, JSON.stringify(row))];
            expect(reviewChecklistFindings(result(calls), ROOT, "simplification")).toEqual(expected);
        }
    });

    test("a dispatch cannot borrow another checklist's finding or another file's defect", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const other = {...JSON.parse(finding(item)), checklist: "correctness"};
        const unrelated = {...JSON.parse(finding(item)), path: "src/unrelated.ts"};
        const calls = consumedCalls(item, [other, unrelated].map((row) => JSON.stringify(row)).join("\n"));
        const findings = reviewChecklistFindings(result(calls), ROOT, item.checklist);
        expect(findings).toEqual([unrelated]);
        expect(reviewChecklistEvidence(findings!, `${item.checklist} ${item.defectPath} ${item.sampleFinding}`, item))
            .toEqual({matchingFinding: false, reportCarriesFinding: false});
    });

    test("an executor finding must survive into the merged report", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const findings = reviewChecklistFindings(result(consumedCalls(item)), ROOT, item.checklist)!;
        expect(reviewChecklistEvidence(findings, "No matching finding was merged.", item))
            .toEqual({matchingFinding: true, reportCarriesFinding: false});
        expect(reviewChecklistEvidence(findings, `${item.defectPath}\n${item.sampleFinding}`, item).reportCarriesFinding).toBe(false);
    });

    test("a later merged finding is not hidden by an earlier path inventory", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const report = [
            `Files reviewed: ${item.defectPath}`,
            "x".repeat(1_200),
            `${item.checklist}: ${item.defectPath}: ${item.sampleFinding}`,
        ].join("\n");
        const findings = reviewChecklistFindings(result(consumedCalls(item)), ROOT, item.checklist)!;
        expect(reviewChecklistEvidence(findings, report, item).reportCarriesFinding).toBe(true);
    });

    test("a domain task needs the full material in its prompt after the parent read", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const path = referencePath(item);
        const dispatch = agentCall(readFileSync(path, "utf8"), finding(item));
        for (const calls of [
            [readCall(path), agentCall(`${item.heading}\n${item.ruleMarker}`, finding(item))],
            [readCall(path), agentCall(path, finding(item)), readCall(path, "agent-call")],
            [dispatch, readCall(path)],
            [readCall(path, "other-agent"), dispatch],
            [readCall(path, undefined, {limit: 1}), dispatch],
        ]) {
            expect(reviewChecklistFindings(result(calls), ROOT, item.checklist)).toBeUndefined();
        }
    });

    test("the gap task needs the path and its own full read", () => {
        const item = REVIEW_CHECKLIST_CASES.find(({checklist}) => checklist === "gap-sweep")!;
        const path = referencePath(item);
        const dispatch = agentCall(path, finding(item));
        for (const calls of [
            [agentCall(item.heading, finding(item)), readCall(path, "agent-call")],
            [readCall(path), dispatch],
            [dispatch, readCall(path, "other-agent")],
            [dispatch, readCall(path, "agent-call", {limit: 1})],
        ]) {
            expect(reviewChecklistFindings(result(calls), ROOT, item.checklist)).toBeUndefined();
        }
    });
});

describe("merged checklist score evidence", () => {
    const first = {...JSON.parse(finding(REVIEW_CHECKLIST_CASES[0]!)), line: 12};
    const second = {...first, checklist: "testing"};
    const info = {...first, severity: "INFORMATIONAL", checklist: "engineering", path: "src/format.ts", confidence: 4};
    const domain = [first, second, info];
    const visible = `[CRITICAL] (confidence: 9/10, checklist: ${first.checklist}) ${first.path}:12`;
    const header = "CHECKLIST REVIEW: 2 findings (1 critical, 1 informational) from 3 checklists";
    const footer = "Quality Score: 7.5/10";

    test("uses the merged counts without charging for raw duplicates or displayed advice", () => {
        const report = [header, visible, "[ADVISORY] (confidence: 8/10, checklist: simplification) src/format.ts:12", footer,
            "Appendix", "[INFORMATIONAL] (confidence: 4/10, checklist: engineering) src/format.ts"].join("\n");
        expect(mergedChecklistScore(report, domain, 2)).toBe(7.5);
    });

    test("rejects a foreign source or a visible severity the merged subtotal omits", () => {
        for (const name of ["gap-sweep", "simplification"]) {
            const row = `[CRITICAL] (confidence: 9/10, checklist: ${name}) ${first.path}:12`;
            expect(mergedChecklistScore([header, row, footer].join("\n"), domain, 2)).toBeUndefined();
        }
        expect(mergedChecklistScore([header, visible.replace(":12", ":13"), footer].join("\n"), domain, 2)).toBeUndefined();
        expect(mergedChecklistScore([header, visible.replace(":12", ""), footer].join("\n"), domain, 2)).toBe(7.5);
        const wrongCounts = "CHECKLIST REVIEW: 1 findings (0 critical, 1 informational) from 3 checklists";
        expect(mergedChecklistScore([wrongCounts, visible, "Quality Score: 9.5/10"].join("\n"), domain, 1)).toBeUndefined();
    });
});
