/**
 * @fileoverview 提供评审发现底线的报告与台账检查函数
 */
import type {ToolCall} from "./session-runner.ts";

export const REVIEW_REPORT_HEADING = "## PARAX REVIEW REPORT";

/**
 * 评审发现底线用例
 */
export interface ReviewFindingFloorCase {
    skill: string;
    extraSkills?: string[];
}

export const REVIEW_FINDING_FLOOR_CASES: readonly ReviewFindingFloorCase[] = [
    {skill: "plan-review"},
    {skill: "plan-eng-review"},
];

/**
 * 计算评审正文中的发现数量
 * @param text 评审正文
 * @returns 发现数量
 */
export function countReviewFindings(text: string): number {
    const lines = text.split("\n").map((line) => line.trim());
    const bullets = lines.filter((line) =>
        /^(?:[-*]\s+\S|\d+[.)]\s+\S|\[P\d\])/.test(line)
    ).length;
    const graded = lines.filter((line) =>
        /\b(?:HIGH|MEDIUM|LOW)\b/.test(line) &&
        /confidence|信心|\d\/10/.test(line)
    ).length;
    return Math.max(bullets, graded);
}

/**
 * 检查评审报告的必需结构
 * @param report 评审报告
 * @returns 结构错误
 */
export function reviewReportShapeErrors(report: string): string[] {
    const errors: string[] = [];
    if (!/\|\s*Runs?\s*\|/i.test(report)) {
        errors.push("Report table lacks a Run or Runs column");
    }
    if (!/\|\s*Status\s*\|/i.test(report)) {
        errors.push("Report table lacks a Status column");
    }
    if (!/\|\s*Findings\s*\|/i.test(report)) {
        errors.push("Report table lacks a Findings column");
    }
    if (!/VERDICT/i.test(report)) {
        errors.push("Report lacks a VERDICT row");
    }
    return errors;
}

/**
 * 返回评审报告之后的二级标题
 * @param planBody 计划正文
 * @returns 后续标题
 */
export function headingsAfterReviewReport(planBody: string): string[] {
    const index = planBody.indexOf(REVIEW_REPORT_HEADING);
    if (index < 0) {
        return [];
    }
    const after = planBody.slice(index + REVIEW_REPORT_HEADING.length);
    return [...after.matchAll(/^## \S.*$/gm)].map((match) => match[0]);
}

/**
 * 检查评审报告末尾的未决状态
 * @param report 评审报告
 * @returns 最后一行和状态错误
 */
export function unresolvedStatusErrors(
    report: string,
): {lastLine: string; errors: string[]} {
    const lines = report.split("\n").map((line) => line.trimEnd());
    let lastLine = "";
    for (let index = lines.length - 1; index >= 0; index--) {
        if ((lines[index] ?? "").trim() !== "") {
            lastLine = (lines[index] ?? "").trim();
            break;
        }
    }
    const errors: string[] = [];
    const isPlainSentinel = lastLine === "NO UNRESOLVED DECISIONS";
    const isBulletUnderBlock = /^[-*]\s+\S/.test(lastLine) &&
        /\*\*UNRESOLVED DECISIONS:\*\*/.test(report);
    if (!isPlainSentinel && !isBulletUnderBlock) {
        errors.push(`Last non-empty line is not an unresolved status: ${JSON.stringify(lastLine.slice(0, 120))}`);
    }
    if (/^\*\*NO UNRESOLVED DECISIONS\*\*$/.test(lastLine)) {
        errors.push("Unresolved sentinel is bolded");
    }
    if (/VERDICT/i.test(lastLine)) {
        errors.push("Last line is VERDICT");
    }
    if (/CODEX|CROSS-MODEL/i.test(lastLine)) {
        errors.push("Last line is CODEX or CROSS-MODEL");
    }
    return {lastLine, errors};
}

/**
 * 统计成功的评审台账写入和回读调用
 * @param result 工具调用结果
 * @returns 写入和回读次数
 */
export function reviewLedgerCallCounts(
    result: {toolCalls: readonly ToolCall[]},
): {write: number; read: number} {
    let write = 0;
    let read = 0;
    for (const call of result.toolCalls) {
        if (call.tool !== "Bash" || call.resultStatus !== "success") {
            continue;
        }
        const command = String(call.input["command"] ?? "");
        if (/parax-review-log\.ts["']?\s+write\b/.test(command)) {
            write++;
        }
        if (/parax-review-log\.ts["']?\s+read\b/.test(command)) {
            read++;
        }
    }
    return {write, read};
}
