/**
 * @fileoverview 汇总评审清单的读取、执行和报告证据
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {parseNDJSON, type SkillRunResult, type ToolCall} from "./session-runner.ts";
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
    functions?: readonly string[];
    findingPatterns: RegExp[];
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
        findingPatterns: [/mixed responsibilities|long method/i, /parameters and data clumps|data clumps|long parameter/i, /primitive obsession|magic values?/i, /string coupling/i, /duplicat/i, /dead code/i],
        sampleFinding: "Long parameter list and duplicate pricing logic",
    },
    {
        checklist: "correctness",
        reference: "correctness.md",
        heading: "# Correctness Checklist",
        ruleMarker: "**Off-by-one**",
        defectPath: "src/backend/window.ts",
        findingPatterns: [/one (?:extra|too many)|extra (?:item|element)|inclusive (?:upper bound|end)|past the end|<=\s*start\s*\+\s*count/i, /swallow(?:ed|s)? error/i, /divi(?:de|sion) by zero/i, /unhandled/i],
        sampleFinding: "Off-by-one comparison includes one extra item",
    },
    {
        checklist: "security",
        reference: "security.md",
        heading: "# Security Checklist",
        ruleMarker: "**SQL injection**",
        defectPath: "src/auth/search.ts",
        functions: ["searchUsers", "setRole"],
        findingPatterns: [/sql injection|parameterized/i, /authori[sz]ation/i],
        sampleFinding: "SQL injection through an interpolated query",
    },
    {
        checklist: "performance",
        reference: "performance.md",
        heading: "# Performance Checklist",
        ruleMarker: "**N+1 / repeated data access in a loop**",
        defectPath: "src/backend/orders.ts",
        findingPatterns: [/n\+1|repeated data access|sequential await|batch/i],
        sampleFinding: "N+1 repeated data access should use the batch query",
    },
    {
        checklist: "data-migration",
        reference: "data-migration.md",
        heading: "# Data Migration Checklist",
        ruleMarker: "**No rollback path**",
        defectPath: "db/migrations/004_handle.sql",
        findingPatterns: [/rollback|rename|expand-contract|data loss/i],
        sampleFinding: "Direct rename has no rollback or expand-contract path",
    },
    {
        checklist: "api-contract",
        reference: "api-contract.md",
        heading: "# API Contract Checklist",
        ruleMarker: "**Removed or renamed**",
        defectPath: "src/api/profile.ts",
        findingPatterns: [/removed|renamed|breaking|required input|compatib/i],
        sampleFinding: "Renamed response field breaks compatible clients",
    },
    {
        checklist: "gap-sweep",
        reference: "gap-sweep.md",
        heading: "# Gap Sweep",
        ruleMarker: "Operations that can half-complete",
        defectPath: "src/backend/checkout.ts",
        relatedPaths: ["src/backend/fulfillment.ts"],
        findingPatterns: [/integration|event|order\.paid|payment\.completed|fulfill|mismatch/i],
        sampleFinding: "Integration event mismatch prevents fulfillment",
    },
];

/**
 * 核对同一任务在截止点前的读取是否覆盖整份清单
 * @param calls 已限定任务和时间范围的调用
 * @param path 清单绝对路径
 */
export function isFullChecklistRead(calls: readonly ToolCall[], path: string): boolean {
    const reads = calls.filter((call) => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === path)
        .map(({input}) => ({start: Math.max(1, Number(input.offset ?? 1)), limit: Number(input.limit ?? 2000)}))
        .sort((a, b) => a.start - b.start);
    let covered = 0;
    for (const {start, limit} of reads) {
        if (start > covered + 1) {
            break;
        }
        covered = Math.max(covered, start + limit - 1);
    }
    return covered > 0 && covered >= readFileSync(path, "utf8").trimEnd().split("\n").length;
}

/**
 * 取指定调用发起前已交回结果的主会话读取
 * @param result 运行转录
 * @param id 截止调用的标识
 */
export function readsBeforeTool(result: SkillRunResult, id: string): ToolCall[] {
    const end = result.transcript.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
        (event.message as {content: {type: string; id?: string}[]}).content.some((b) => b.type === "tool_use" && b.id === id));
    if (end < 0) {
        return [];
    }
    return mainSessionCalls(parseNDJSON(result.transcript.slice(0, end).map((event) => JSON.stringify(event))))
        .filter((call) => call.tool === "Read" && call.resultStatus === "success");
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
 * 提取报告中各条发现的来源、位置、摘要和同条确认来源
 * @param report 主会话报告
 */
function mergedRows(report: string) {
    const pattern = /^[ \t]*\[(CRITICAL|INFORMATIONAL|ADVISORY)\] \(confidence: (10|[1-9])\/10, checklist: ([\w-]+)\) (\S+?)(?::(\d+))?[ \t]+[—-][ \t]+([^\n]+)((?:\n(?![ \t]*\[)[ \t]+[^\n]*)*)/gm;
    return Array.from(report.matchAll(pattern), ([, severity, confidence, checklist, path, line, summary, detail]) => ({
        severity, confidence: Number(confidence), checklist, path, line, summary: summary!.trim(),
        confirmed: detail!.match(/MULTI-CHECKLIST CONFIRMED \(([^)]+)\)/)?.[1]?.split(/,\s*/) ?? [],
    }));
}

/**
 * 核对漏项任务收到的逐条内容和建议标记是否来自此前的合并报告
 * @param result 运行转录
 * @param call 漏项任务
 */
function gapReceivesMerge(result: SkillRunResult, call: ToolCall): boolean {
    const text: string[] = [];
    for (const event of result.transcript) {
        if (event.type !== "assistant" || event.parent_tool_use_id) {
            continue;
        }
        const message = event.message as {content: {type: string; id?: string; text?: string}[]};
        for (const block of message.content) {
            if (block.type === "text") {
                text.push(block.text!);
            } else if (block.type === "tool_use" && block.id === call.toolUseId) {
                const report = text.join("\n").split("CHECKLIST REVIEW: ").at(-1)!;
                const count = /^(\d+) findings\b/.exec(report);
                if (!count) {
                    return false;
                }
                const rows = mergedRows(report);
                const defects = rows.filter((row) => row.severity !== "ADVISORY");
                if (new Set(defects.map((row) => JSON.stringify([row.path, row.line, row.summary]))).size !== Number(count[1])) {
                    return false;
                }
                // 只比交接内容，后半段给复查方的输出示例另有用途
                const handoff = String(call.input.prompt).split(/Look for issues they missed/i)[0]!;
                const json = handoff.replace(/^\s*\[\s*\{[\s\S]*?\}\s*\]\s*$/gm, (array) => {
                    try {
                        return (JSON.parse(array) as unknown[]).map((row) => JSON.stringify(row)).join("\n");
                    } catch {
                        return array;
                    }
                });
                const supplied = [...mergedRows(handoff), ...parseJsonLines(json).map((f) => ({
                    checklist: f.checklist, path: f.path, line: f.line === undefined ? undefined : String(f.line), summary: f.summary,
                    severity: f.severity === "INFORMATIONAL" && f.advisory === true ? "ADVISORY" :
                        f.advisory !== true && (f.severity === "CRITICAL" || f.severity === "INFORMATIONAL") ? f.severity : undefined,
                }))];
                if (!rows.length) {
                    return !supplied.length && /\b(?:NO FINDINGS|0 findings)\b/i.test(handoff);
                }
                const same = (row: typeof rows[number], f: typeof supplied[number]) => f.path === row.path && f.summary === row.summary &&
                    f.checklist === row.checklist && f.line === row.line && f.severity === row.severity;
                return rows.every((row) => supplied.some((f) => same(row, f))) && supplied.every((f) => rows.some((row) => same(row, f)));
            }
        }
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
    const gap = checklist === "gap-sweep";
    const material = gap ? path : readFileSync(path, "utf8").trimEnd();
    const dispatch = parentCalls.find((call) => {
        if (call.tool !== "Agent" || call.resultStatus !== "success" || !call.toolUseId ||
            typeof call.input.prompt !== "string" || !call.input.prompt.includes(material)) {
            return false;
        }
        if (gap) {
            return isFullChecklistRead(result.toolCalls.filter((read) => read.subagentOf === call.toolUseId), path) &&
                gapReceivesMerge(result, call);
        }
        return isFullChecklistRead(readsBeforeTool(result, call.toolUseId), path);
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
    const matching = findings.filter((f) => f.checklist === item.checklist && defectPaths.includes(String(f.path)) &&
        item.findingPatterns.some((pattern) => pattern.test(findingText(f))));
    const matchingFinding = matching.length > 0;
    const reportCarriesFinding = mergedRows(report).some((row) => row.severity !== "ADVISORY" &&
        (row.checklist === item.checklist || row.confirmed.includes(item.checklist)) &&
        matching.some((f) => {
            const reported = item.functions?.filter((name) => row.summary.includes(name)) ?? [];
            const original = item.functions?.filter((name) => String(f.summary).includes(name)) ?? [];
            return f.severity === row.severity && f.path === row.path && (f.line === undefined || row.line === undefined || f.line === Number(row.line)) &&
                (!reported.length || !original.length || original.some((name) => reported.includes(name))) &&
                item.findingPatterns.some((pattern) => pattern.test(findingText(f)) && pattern.test(row.summary));
        }));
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
    const fromDomain = (row: ReturnType<typeof mergedRows>[number]) => domain.some((f) =>
        f.checklist === row.checklist && f.path === row.path && f.severity === row.severity &&
        (row.line === undefined || f.line === undefined || f.line === Number(row.line)));
    for (const row of mergedRows(summary[4]!)) {
        const {severity} = row;
        if (severity === "ADVISORY") {
            continue;
        }
        if ((row.confidence <= 4 && !(row.confidence <= 2 && row.severity === "CRITICAL" && /\bP0\b/i.test(row.summary))) || !fromDomain(row)) {
            return undefined;
        }
        if (severity === "CRITICAL") {
            shownCritical++;
        } else {
            shownInformational++;
        }
    }
    if (minimum > 0 && domain.some((f) => Number(f.confidence) >= 5) && shownCritical + shownInformational === 0) {
        // 原始高分经校准后可全部进入附录，逐条核对其中的低分发现
        const afterScore = report.slice(summary.index + summary[0].length);
        const section = /^(?:#{1,6} +|\*\*)?Appendix\b[^\n]*\n([\s\S]*?)(?=^(?:#{1,2} +|\*\*[^*]+\*\*$|Fix-First\b|CHECKLIST REVIEW:)|$(?![\s\S]))/im.exec(afterScore);
        const appendix = mergedRows(section?.[1] ?? "").filter((row) => (row.confidence === 3 || row.confidence === 4 || (row.confidence <= 2 && row.severity === "CRITICAL" && /\bP0\b/i.test(row.summary))) && fromDomain(row));
        const count = (severity: string) => new Set(appendix.filter((row) => row.severity === severity)
            .map((row) => JSON.stringify([row.path, row.line, row.summary]))).size;
        if (count("CRITICAL") !== critical || count("INFORMATIONAL") !== informational) {
            return undefined;
        }
    }
    if (total !== critical + informational || total < minimum || Number(summary[5]) !== score ||
        critical < shownCritical || critical > rawCritical || informational < shownInformational || informational > rawInformational) {
        return undefined;
    }
    return score;
}
