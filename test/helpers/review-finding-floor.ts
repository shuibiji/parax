import type {ToolCall} from "./session-runner.ts";

export const REVIEW_REPORT_HEADING = "## PARAX REVIEW REPORT";

export interface ReviewFindingFloorCase {
    skill: string;
    extraSkills?: string[];
}

export const REVIEW_FINDING_FLOOR_CASES:
readonly ReviewFindingFloorCase[] = [
    {skill: "plan-review"},
    {skill: "plan-eng-review"},
];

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

export function reviewReportShapeErrors(report: string): string[] {
    const errors: string[] = [];
    if (!/\|\s*Runs?\s*\|/i.test(report)) {
        errors.push("报告缺 Run/Runs 列的表格");
    }
    if (!/\|\s*Status\s*\|/i.test(report)) {
        errors.push("报告缺 Status 列");
    }
    if (!/\|\s*Findings\s*\|/i.test(report)) {
        errors.push("报告缺 Findings 列");
    }
    if (!/VERDICT/i.test(report)) {
        errors.push("报告缺 VERDICT 行");
    }
    return errors;
}

export function headingsAfterReviewReport(planBody: string): string[] {
    const index = planBody.indexOf(REVIEW_REPORT_HEADING);
    if (index < 0) {
        return [];
    }
    const after = planBody.slice(index + REVIEW_REPORT_HEADING.length);
    return [...after.matchAll(/^## \S.*$/gm)].map((match) => match[0]);
}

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
        errors.push(
            `最后一个非空行不是未决事项状态：${JSON.stringify(lastLine.slice(0, 120))}`,
        );
    }
    if (/^\*\*NO UNRESOLVED DECISIONS\*\*$/.test(lastLine)) {
        errors.push("哨兵被加粗了（契约要求无加粗）");
    }
    if (/VERDICT/i.test(lastLine)) {
        errors.push("最后一行是 VERDICT（契约点名的拖尾之一）");
    }
    if (/CODEX|CROSS-MODEL/i.test(lastLine)) {
        errors.push("最后一行是 CODEX/CROSS-MODEL（契约点名的拖尾之一）");
    }
    return {lastLine, errors};
}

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
