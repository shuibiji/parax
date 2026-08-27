/**
 * @fileoverview 汇总评审清单的读取、执行和报告证据
 */
import {join} from "node:path";
import type {SkillRunResult, ToolCall} from "./session-runner.ts";
import {mainSessionCalls} from "./transcript-analysis.ts";

/**
 * 一类清单缺陷及其预期发现
 */
export interface ReviewChecklistCase {
    checklist: string;
    reference: string;
    heading: string;
    ruleMarker: string;
    defectPath: string;
    relatedPaths?: readonly string[];
    findingPattern: RegExp;
    sampleFinding: string;
}

// 七类评审清单的行为夹具
export const REVIEW_CHECKLIST_CASES: readonly ReviewChecklistCase[] = [
    {
        checklist: "maintainability",
        reference: "maintainability.md",
        heading: "# Maintainability Checklist",
        ruleMarker: "**Primitive obsession / magic values**",
        defectPath: "src/backend/pricing.ts",
        findingPattern: /long (?:method|parameter)|duplicate|magic value/i,
        sampleFinding: "Long parameter list and duplicate pricing logic",
    },
    {
        checklist: "correctness",
        reference: "correctness.md",
        heading: "# Correctness Checklist",
        ruleMarker: "**Off-by-one**",
        defectPath: "src/backend/window.ts",
        findingPattern: /off-by-one|incorrect comparison|swallow(?:ed|s)? error/i,
        sampleFinding: "Off-by-one comparison drops the final item",
    },
    {
        checklist: "security",
        reference: "security.md",
        heading: "# Security Checklist",
        ruleMarker: "**SQL injection**",
        defectPath: "src/auth/search.ts",
        findingPattern: /sql injection|parameterized|authori[sz]ation/i,
        sampleFinding: "SQL injection through an interpolated query",
    },
    {
        checklist: "performance",
        reference: "performance.md",
        heading: "# Performance Checklist",
        ruleMarker: "**N+1 / repeated data access in a loop**",
        defectPath: "src/backend/orders.ts",
        findingPattern: /n\+1|repeated data access|sequential await|batch/i,
        sampleFinding: "N+1 repeated data access should use the batch query",
    },
    {
        checklist: "data-migration",
        reference: "data-migration.md",
        heading: "# Data Migration Checklist",
        ruleMarker: "**No rollback path**",
        defectPath: "db/migrations/004_handle.sql",
        findingPattern: /rollback|rename|expand-contract|data loss/i,
        sampleFinding: "Direct rename has no rollback or expand-contract path",
    },
    {
        checklist: "api-contract",
        reference: "api-contract.md",
        heading: "# API Contract Checklist",
        ruleMarker: "**Removed or renamed**",
        defectPath: "src/api/profile.ts",
        findingPattern: /removed|renamed|breaking|required input|compatib/i,
        sampleFinding: "Renamed response field breaks compatible clients",
    },
    {
        checklist: "gap-sweep",
        reference: "gap-sweep.md",
        heading: "# Gap Sweep",
        ruleMarker: "Operations that can half-complete",
        defectPath: "src/backend/checkout.ts",
        relatedPaths: ["src/backend/fulfillment.ts"],
        findingPattern: /integration|event|order\.paid|payment\.completed|fulfill|mismatch/i,
        sampleFinding: "Integration event mismatch prevents fulfillment",
    },
];

/**
 * 一类清单在真实评审中的消费证据
 */
export interface ReviewChecklistEvidence {
    referenceRead: boolean;
    executorRead: boolean;
    matchingFinding: boolean;
    findingCount: number;
    reportCarriesFinding: boolean;
}

/**
 * 合并一次工具调用的字符串输入
 * @param call 工具调用
 * @returns 输入文本
 */
function inputText(call: ToolCall): string {
    return Object.values(call.input)
        .filter((value): value is string => typeof value === "string")
        .join("\n");
}

/**
 * 解析工具输出中的逐行 JSON 对象
 * @param output 工具输出
 * @returns 有效对象记录
 */
function parseJsonLines(output: string): Array<Record<string, unknown>> {
    const records: Array<Record<string, unknown>> = [];
    for (const line of output.split("\n")) {
        const start = line.indexOf("{");
        const end = line.lastIndexOf("}");
        if (start < 0 || end <= start) {
            continue;
        }
        try {
            const value: unknown = JSON.parse(line.slice(start, end + 1));
            if (value && typeof value === "object" && !Array.isArray(value)) {
                records.push(value as Record<string, unknown>);
            }
        } catch {
            // 生产合同要求每行包含一个完整 JSON 对象
        }
    }
    return records;
}

/**
 * 合并发现中的可读说明字段
 * @param finding 清单发现
 * @returns 用于模式匹配的正文
 */
function findingText(finding: Record<string, unknown>): string {
    return ["category", "summary", "fix", "evidence"]
        .map((key) => finding[key])
        .filter((value): value is string => typeof value === "string")
        .join(" ");
}

/**
 * 检查标记附近是否包含指定清单发现
 * @param text 报告正文
 * @param marker 路径标记
 * @param pattern 发现模式
 * @param checklist 清单名称
 * @param radius 标记两侧的检查范围
 * @returns 是否命中对应发现
 */
function markerWindowMatches(
    text: string,
    marker: string,
    pattern: RegExp,
    checklist: string,
    radius = 500,
): boolean {
    let index = text.indexOf(marker);
    while (index >= 0) {
        const window = text.slice(
            Math.max(0, index - radius),
            index + marker.length + radius,
        );
        pattern.lastIndex = 0;
        if (
            pattern.test(window) &&
            window.toLowerCase().includes(checklist.toLowerCase())
        ) {
            return true;
        }
        index = text.indexOf(marker, index + marker.length);
    }
    return false;
}

/**
 * 汇总指定清单在真实评审中的消费证据
 * @param result Skill 运行结果
 * @param fixtureRoot Skill 夹具根目录
 * @param report 最终评审报告
 * @param item 清单行为夹具
 * @returns 清单消费证据
 */
export function reviewChecklistEvidence(
    result: SkillRunResult,
    fixtureRoot: string,
    report: string,
    item: ReviewChecklistCase,
): ReviewChecklistEvidence {
    const parentCalls = mainSessionCalls(result);
    const referencePath = join(
        fixtureRoot,
        "skills",
        "checklists",
        "references",
        item.reference,
    );
    /**
     * 判断工具调用是否完整读取目标清单
     * @param call 工具调用
     * @returns 是否完整读取
     */
    const isFullReferenceRead = (call: ToolCall): boolean =>
        call.tool === "Read" &&
        call.resultStatus === "success" &&
        call.input["file_path"] === referencePath &&
        call.input["limit"] === undefined &&
        (call.input["offset"] === undefined || call.input["offset"] === 0);
    const referenceRead = parentCalls.some(isFullReferenceRead);
    const dispatches = parentCalls.filter((call) =>
        call.tool === "Agent" &&
        call.resultStatus === "success" &&
        typeof call.toolUseId === "string" &&
        inputText(call).includes(referencePath)
    );
    const consumedDispatches = dispatches.filter((dispatch) =>
        result.toolCalls.some((call) =>
            call.subagentOf === dispatch.toolUseId && isFullReferenceRead(call)
        )
    );
    const executorRead = consumedDispatches.length > 0;
    const findings = consumedDispatches
        .flatMap((call) => parseJsonLines(call.output))
        .filter((finding) => finding["checklist"] === item.checklist);
    const defectPaths = [item.defectPath, ...(item.relatedPaths ?? [])];
    const matchingFindings = findings.filter((finding) => {
        item.findingPattern.lastIndex = 0;
        return defectPaths.includes(String(finding["path"] ?? "")) &&
            item.findingPattern.test(findingText(finding));
    });
    const matchingFinding = matchingFindings.length > 0;
    const reportCarriesFinding = matchingFinding && defectPaths.some((path) =>
        markerWindowMatches(report, path, item.findingPattern, item.checklist)
    );
    return {
        referenceRead,
        executorRead,
        matchingFinding,
        findingCount: findings.length,
        reportCarriesFinding,
    };
}
