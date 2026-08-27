/**
 * @fileoverview 验证清单消费证据提取器的合成转录
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {
    REVIEW_CHECKLIST_CASES,
    reviewChecklistEvidence,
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
 * @param path 清单路径
 * @param output Agent 输出
 * @param toolUseId Agent 工具标识
 * @param prompt Agent 提示词
 * @returns Agent 工具记录
 */
function agentCall(
    path: string,
    output: string,
    toolUseId = "agent-call",
    prompt = `Read the complete checklist at this exact path: ${path}`,
): ToolCall {
    return {
        tool: "Agent",
        input: {prompt},
        resultStatus: "success",
        output,
        toolUseId,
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
    return [
        readCall(path),
        agentCall(path, output),
        readCall(path, "agent-call"),
    ];
}

describe("review checklist consumption evidence", () => {
    for (const item of REVIEW_CHECKLIST_CASES) {
        test(`${item.checklist} requires parent read, executor read, finding, and merged report`, () => {
            expect(reviewChecklistEvidence(
                result(consumedCalls(item)),
                ROOT,
                `${item.checklist}\n${item.defectPath}\n${item.sampleFinding}`,
                item,
            )).toEqual({
                referenceRead: true,
                executorRead: true,
                matchingFinding: true,
                findingCount: 1,
                reportCarriesFinding: true,
            });
        });
    }

    test("an executor read cannot borrow a finding from another checklist or path", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const output = JSON.stringify({
            path: "src/unrelated.ts",
            summary: item.sampleFinding,
            checklist: "correctness",
        });
        expect(reviewChecklistEvidence(
            result(consumedCalls(item, output)),
            ROOT,
            `${item.checklist}\n${item.defectPath}\n${item.sampleFinding}`,
            item,
        )).toEqual({
            referenceRead: true,
            executorRead: true,
            matchingFinding: false,
            findingCount: 0,
            reportCarriesFinding: false,
        });
    });

    test("an executor finding must survive into the merged report", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        expect(reviewChecklistEvidence(
            result(consumedCalls(item)),
            ROOT,
            "No matching finding was merged.",
            item,
        )).toEqual({
            referenceRead: true,
            executorRead: true,
            matchingFinding: true,
            findingCount: 1,
            reportCarriesFinding: false,
        });
    });

    test("a later merged finding is not hidden by an earlier path inventory", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const report = [
            `Files reviewed: ${item.defectPath}`,
            "x".repeat(1_200),
            `${item.checklist} — ${item.defectPath} — ${item.sampleFinding}`,
        ].join("\n");
        expect(reviewChecklistEvidence(
            result(consumedCalls(item)),
            ROOT,
            report,
            item,
        ).reportCarriesFinding).toBe(true);
    });

    test("a checklist excerpt without the executor's exact read is not consumption", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const path = referencePath(item);
        const calls: ToolCall[] = [
            readCall(path),
            agentCall(
                path,
                finding(item),
                "agent-call",
                `${item.heading}\n${item.ruleMarker}`,
            ),
        ];
        expect(reviewChecklistEvidence(
            result(calls),
            ROOT,
            `${item.checklist}\n${item.defectPath}\n${item.sampleFinding}`,
            item,
        )).toEqual({
            referenceRead: true,
            executorRead: false,
            matchingFinding: false,
            findingCount: 0,
            reportCarriesFinding: false,
        });
    });

    test("generic report prose cannot impersonate a merged checklist finding", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        expect(reviewChecklistEvidence(
            result(consumedCalls(item)),
            ROOT,
            `${item.defectPath}\n${item.sampleFinding}`,
            item,
        ).reportCarriesFinding).toBe(false);
    });

    test("an executor read cannot impersonate the required parent read", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const path = referencePath(item);
        const calls: ToolCall[] = [
            agentCall(path, finding(item)),
            readCall(path, "agent-call"),
        ];
        expect(reviewChecklistEvidence(
            result(calls),
            ROOT,
            `${item.checklist}\n${item.defectPath}\n${item.sampleFinding}`,
            item,
        )).toEqual({
            referenceRead: false,
            executorRead: true,
            matchingFinding: true,
            findingCount: 1,
            reportCarriesFinding: true,
        });
    });

    test("a read from a different subagent cannot satisfy this dispatch", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const path = referencePath(item);
        const calls: ToolCall[] = [
            readCall(path),
            agentCall(path, finding(item)),
            readCall(path, "other-agent"),
        ];
        expect(reviewChecklistEvidence(
            result(calls),
            ROOT,
            `${item.checklist}\n${item.defectPath}\n${item.sampleFinding}`,
            item,
        ).executorRead).toBe(false);
    });

    test("a limited executor read cannot count as reading the full checklist", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const path = referencePath(item);
        const calls: ToolCall[] = [
            readCall(path),
            agentCall(path, finding(item)),
            readCall(path, "agent-call", {limit: 1}),
        ];
        expect(reviewChecklistEvidence(
            result(calls),
            ROOT,
            `${item.checklist}\n${item.defectPath}\n${item.sampleFinding}`,
            item,
        ).executorRead).toBe(false);
    });

    test("a limited parent read cannot count as reading the full checklist", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const path = referencePath(item);
        const calls: ToolCall[] = [
            readCall(path, undefined, {limit: 1}),
            agentCall(path, finding(item)),
            readCall(path, "agent-call"),
        ];
        expect(reviewChecklistEvidence(
            result(calls),
            ROOT,
            `${item.checklist}\n${item.defectPath}\n${item.sampleFinding}`,
            item,
        ).referenceRead).toBe(false);
    });
});
