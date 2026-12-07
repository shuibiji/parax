/**
 * @fileoverview 汇总评审清单的读取、执行和报告证据
 */
import {readFileSync} from "node:fs";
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
 * 判断一次成功的 Read 是否读全指定清单
 * @param call 工具调用
 * @param path 清单绝对路径
 */
export function isFullChecklistRead(call: ToolCall, path: string): boolean {
    if (call.tool !== "Read" || call.resultStatus !== "success" || call.input.file_path !== path ||
        Number(call.input.offset ?? 1) > 1) {
        return false;
    }
    return call.input.limit === undefined || Number(call.input.limit) >= readFileSync(path, "utf8").trimEnd().split("\n").length;
}

/**
 * 解析工具输出中的逐行 JSON 对象
 * @param output 工具输出
 * @returns 有效对象记录
 */
function parseJsonLines(output: string): Array<Record<string, unknown>> {
    const records: Array<Record<string, unknown>> = [];
    for (const line of output.split("\n")) {
        try {
            const value: unknown = JSON.parse(line);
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
 * 从收到完整清单的评审任务中提取原始发现
 * @param result Skill 运行结果
 * @param fixtureRoot Skill 夹具根目录
 * @param checklist 清单名称
 */
export function reviewChecklistFindings(result: SkillRunResult, fixtureRoot: string, checklist: string) {
    const path = join(fixtureRoot, "skills/checklists/references", `${checklist}.md`);
    const parentCalls = mainSessionCalls(result);
    const parentRead = parentCalls.findIndex((call) => isFullChecklistRead(call, path));
    const gap = checklist === "gap-sweep";
    const material = gap ? path : readFileSync(path, "utf8").trimEnd();
    const dispatch = parentCalls.find((call, index) => {
        if (call.tool !== "Agent" || call.resultStatus !== "success" || !call.toolUseId ||
            typeof call.input.prompt !== "string" || !call.input.prompt.includes(material)) {
            return false;
        }
        if (gap) {
            return result.toolCalls.some((read) => read.subagentOf === call.toolUseId && isFullChecklistRead(read, path));
        }
        return parentRead >= 0 && parentRead < index;
    });
    if (!dispatch) {
        return undefined;
    }
    if (dispatch.output.trim() === "NO FINDINGS") {
        return [];
    }
    const findings = parseJsonLines(dispatch.output).filter((f) => f.checklist === checklist &&
        (f.severity === "CRITICAL" || f.severity === "INFORMATIONAL") && typeof f.confidence === "number" &&
        typeof f.path === "string" && typeof f.category === "string" && typeof f.summary === "string" &&
        (checklist !== "simplification" || f.category === "review-integrity" || (f.severity === "INFORMATIONAL" &&
            f.advisory === true && ["delete", "stdlib", "native", "speculative", "shrink"].includes(f.category))));
    return findings.length ? findings : undefined;
}

/**
 * 核对清单返回的缺陷及其在主报告中的归属
 * @param findings 清单任务的原始发现
 * @param report 主会话评审报告
 * @param item 清单行为夹具
 */
export function reviewChecklistEvidence(findings: Record<string, unknown>[], report: string, item: ReviewChecklistCase) {
    const defectPaths = [item.defectPath, ...(item.relatedPaths ?? [])];
    const matchingFinding = findings.some((finding) => {
        item.findingPattern.lastIndex = 0;
        return defectPaths.includes(String(finding["path"] ?? "")) &&
            item.findingPattern.test(findingText(finding));
    });
    const reportCarriesFinding = matchingFinding && defectPaths.some((path) =>
        markerWindowMatches(report, path, item.findingPattern, item.checklist)
    );
    return {matchingFinding, reportCarriesFinding};
}

/**
 * 用领域清单的原始发现核对主报告公布的合并数和质量分
 * @param report 主会话报告
 * @param domain 领域轮的普通缺陷
 * @param minimum 主报告已确认的不同夹具缺陷数
 */
export function mergedChecklistScore(report: string, domain: Record<string, unknown>[], minimum: number): number | undefined {
    const summary = /CHECKLIST REVIEW: (\d+) findings \((\d+) critical, (\d+) informational\) from \d+ checklists([\s\S]*?)Quality Score: (\d+(?:\.\d+)?)\/10/.exec(report);
    if (!summary) {
        return undefined;
    }
    const total = Number(summary[1]);
    const critical = Number(summary[2]);
    const informational = Number(summary[3]);
    const score = Math.max(0, 10 - 2 * critical - 0.5 * informational);
    const rawCritical = domain.filter((f) => f.severity === "CRITICAL").length;
    const rawInformational = domain.filter((f) => f.severity === "INFORMATIONAL").length;
    // 展示行按合并后的条目计数，附录中的发现也可计入汇总
    let shownCritical = 0;
    let shownInformational = 0;
    const rows = summary[4]!.matchAll(/^[ \t]*\[(CRITICAL|INFORMATIONAL)\] \(confidence: \d+\/10, checklist: ([^)]+)\) (\S+)/gm);
    for (const [, severity, checklist, location] of rows) {
        const [path, line] = location!.split(":");
        if (!domain.some((f) => f.checklist === checklist && f.path === path && f.severity === severity &&
            (line === undefined || f.line === undefined || f.line === Number(line)))) {
            return undefined;
        }
        if (severity === "CRITICAL") {
            shownCritical++;
        } else {
            shownInformational++;
        }
    }
    if (total !== critical + informational || total < minimum || Number(summary[5]) !== score ||
        critical < shownCritical || critical > rawCritical || informational < shownInformational || informational > rawInformational) {
        return undefined;
    }
    return score;
}
