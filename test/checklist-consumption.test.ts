/**
 * @fileoverview 验证清单消费证据提取器的合成转录
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {
    REVIEW_CHECKLIST_CASES,
    mergedChecklistScore,
    readsBeforeTool,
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
 * @param merge 派发漏项任务前的合并报告
 * @returns Skill 运行结果
 */
function result(toolCalls: ToolCall[], merge = priorMerge): SkillRunResult {
    const transcript = toolCalls.flatMap((call, index) => {
        const id = call.toolUseId ?? `read-${index}`;
        return [{type: "assistant", parent_tool_use_id: call.subagentOf, message: {content: [
            ...(call.tool === "Agent" ? [{type: "text", text: merge}] : []),
            {type: "tool_use", name: call.tool, id, input: call.input},
        ]}}, {type: "user", parent_tool_use_id: call.subagentOf, message: {content: [
            {type: "tool_result", tool_use_id: id, content: call.output, is_error: call.resultStatus !== "success"},
        ]}}];
    });
    return {
        toolCalls,
        exitReason: "success",
        duration: 1,
        output: "",
        costUsd: 0,
        turnsUsed: 1,
        usageReported: true,
        transcript,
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
 * 生成与评审报告格式相同的夹具发现行
 * @param item 清单场景
 */
function mergedRow(item: ChecklistCase): string {
    return `[CRITICAL] (confidence: 9/10, checklist: ${item.checklist}) ${item.defectPath}:12 — ${item.sampleFinding}`;
}

const normal = mergedRow(REVIEW_CHECKLIST_CASES[0]!);
const advice = "[ADVISORY] (confidence: 8/10, checklist: simplification) src/fmt.ts:3 — Inline the formatter";
const priorMerge = `CHECKLIST REVIEW: 1 findings (1 critical, 0 informational) from 2 checklists\n${normal}\n${advice}\nQuality Score: 8/10`;

/**
 * 构造完整清单消费工具记录
 * @param item 清单场景
 * @param output Agent 输出
 * @returns 工具调用记录
 */
function consumedCalls(item: ChecklistCase, output = finding(item)): ToolCall[] {
    const path = referencePath(item);
    if (item.checklist === "gap-sweep") {
        return [agentCall(`Read ${path} in full.\n${normal}\n${advice}`, output), readCall(path, "agent-call")];
    }
    return [readCall(path), agentCall(`CHECKLIST:\n${readFileSync(path, "utf8")}`, output)];
}

describe("review checklist consumption evidence", () => {
    for (const item of REVIEW_CHECKLIST_CASES) {
        test(`${item.checklist} hands off its material and merges its own finding`, () => {
            const findings = reviewChecklistFindings(result(consumedCalls(item)), ROOT, item.checklist);
            expect(findings).toEqual([JSON.parse(finding(item))]);
            expect(reviewChecklistEvidence(findings!, mergedRow(item), item))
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
            mergedRow(item),
        ].join("\n");
        const findings = reviewChecklistFindings(result(consumedCalls(item)), ROOT, item.checklist)!;
        expect(reviewChecklistEvidence(findings, report, item).reportCarriesFinding).toBe(true);
    });

    test("report entries cannot borrow a path, source or issue from a neighboring entry", () => {
        const item = REVIEW_CHECKLIST_CASES[1]!;
        const findings = [JSON.parse(finding(item))];
        const row = mergedRow(item);
        const report = [item.defectPath, row.replace(item.defectPath, "src/other.ts"),
            row.replace("checklist: correctness", "checklist: testing"), row.replace(item.sampleFinding, "Unhandled state")].join("\n");
        expect(reviewChecklistEvidence(findings, report, item).reportCarriesFinding).toBe(false);
        expect(reviewChecklistEvidence(findings, row.replace("[CRITICAL]", "[INFORMATIONAL]"), item).reportCarriesFinding).toBe(false);
        expect(reviewChecklistEvidence(findings, row.replace(item.sampleFinding, "Off-by-one comparison drops the final item"), item).reportCarriesFinding).toBe(false);
        expect(reviewChecklistEvidence(findings, row.replace(item.sampleFinding, "Negative start indexes are out-of-bounds"), item).reportCarriesFinding).toBe(false);
        const confirmed = row.replace("checklist: correctness", "checklist: testing") + "\n  MULTI-CHECKLIST CONFIRMED (testing, correctness)";
        expect(reviewChecklistEvidence(findings, confirmed, item).reportCarriesFinding).toBe(true);
    });

    test("two named queries in one file cannot borrow each other's finding", () => {
        const item = REVIEW_CHECKLIST_CASES[2]!;
        const found = [{...JSON.parse(finding(item)), summary: "SQL injection in searchUsers"}];
        const wrong = mergedRow({...item, sampleFinding: "SQL injection in setRole"});
        expect(reviewChecklistEvidence(found, wrong, item).reportCarriesFinding).toBe(false);
        expect(reviewChecklistEvidence(found, wrong.replace("setRole", "searchUsers"), item).reportCarriesFinding).toBe(true);
    });

    test("current maintenance and correctness terms identify the planted defects", () => {
        for (const [index, terms] of [[0, ["mixed responsibilities", "data clumps", "primitive obsession", "string coupling", "duplicated setup", "dead code"]],
            [1, ["divide by zero", "unhandled state"]]] as const) {
            const item = REVIEW_CHECKLIST_CASES[index]!;
            for (const term of terms) {
                const f = {...JSON.parse(finding(item)), summary: term};
                expect(reviewChecklistEvidence([f], mergedRow({...item, sampleFinding: term}), item).reportCarriesFinding).toBe(true);
            }
        }
    });

    test("adjacent reads cover the material only within one task before its cutoff", () => {
        for (const item of [REVIEW_CHECKLIST_CASES[0]!, REVIEW_CHECKLIST_CASES.at(-1)!]) {
            const gap = item.checklist === "gap-sweep";
            const path = referencePath(item);
            const owner = gap ? "agent-call" : undefined;
            const dispatch = consumedCalls(item).find((c) => c.tool === "Agent")!;
            const first = readCall(path, owner, {limit: 5});
            const rest = readCall(path, owner, {offset: 6});
            const calls = (last: ToolCall) => gap ? [dispatch, first, last] : [first, last, dispatch];
            expect(reviewChecklistFindings(result(calls(rest)), ROOT, item.checklist)).toHaveLength(1);
            for (const last of [readCall(path, owner, {offset: 7}), {...rest, subagentOf: "other"}, {...rest, resultStatus: "error" as const}]) {
                expect(reviewChecklistFindings(result(calls(last)), ROOT, item.checklist)).toBeUndefined();
            }
            if (!gap) {
                expect(reviewChecklistFindings(result([first, dispatch, rest]), ROOT, item.checklist)).toBeUndefined();
            }
        }
    });

    test("only read receipts returned before a write request count", () => {
        const item = REVIEW_CHECKLIST_CASES[0]!;
        const run = result([readCall(referencePath(item)), {tool: "Edit", toolUseId: "write", input: {}, output: "ok", resultStatus: "success"}]);
        expect(readsBeforeTool(run, "write")).toHaveLength(1);
        const [read, receipt, write, done] = run.transcript;
        run.transcript = [read!, write!, receipt!, done!];
        expect(readsBeforeTool(run, "write")).toBeEmpty();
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

    test("the gap task accepts merged findings and advisories in a JSON array", () => {
        const item = REVIEW_CHECKLIST_CASES.at(-1)!;
        const path = referencePath(item);
        const rows = [{...JSON.parse(finding(REVIEW_CHECKLIST_CASES[0]!)), line: 12}, {severity: "INFORMATIONAL", advisory: true,
            checklist: "simplification", path: "src/fmt.ts", line: 3, summary: "Inline the formatter"}];
        for (const payload of [JSON.stringify(rows), JSON.stringify(rows, null, 2)]) {
            const calls = [agentCall(`${path}\n${payload}`, finding(item)), readCall(path, "agent-call")];
            expect(reviewChecklistFindings(result(calls), ROOT, item.checklist)).toEqual([JSON.parse(finding(item))]);
        }
    });

    test("the gap task needs the path and its own full read", () => {
        const item = REVIEW_CHECKLIST_CASES.find(({checklist}) => checklist === "gap-sweep")!;
        const path = referencePath(item);
        const dispatch = consumedCalls(item)[0]!;
        const suggestion = {severity: "INFORMATIONAL", advisory: true, checklist: "simplification", path: "src/fmt.ts", line: 3, summary: "Inline the formatter"};
        for (const [row, valid] of [[suggestion, true], [{...suggestion, severity: "ADVISORY", advisory: false}, false]] as const) {
            const calls = [agentCall(`${path}\n${normal}\n${JSON.stringify(row)}`, finding(item)), readCall(path, "agent-call")];
            expect(reviewChecklistFindings(result(calls), ROOT, item.checklist) !== undefined).toBe(valid);
        }
        expect(reviewChecklistFindings(result(consumedCalls(item), priorMerge.replace("1 findings", "2 findings")), ROOT, item.checklist)).toBeUndefined();
        for (const prompt of [path, `${path}\n${normal}\n${advice}\n${advice.replace("Inline the formatter", "Delete another class")}`, `${path}\n${normal}\n${advice}\n${advice.replace("ADVISORY", "INFORMATIONAL")}`, `${path}\n${normal}`, `${path}\n${advice}`, `${path}\n${normal}\n${advice.replace("ADVISORY", "INFORMATIONAL")}`,
            `${path}\n${normal.replace("pricing logic", "checkout")}\n${advice}`]) {
            const calls = [agentCall(prompt, finding(item)), readCall(path, "agent-call")];
            expect(reviewChecklistFindings(result(calls), ROOT, item.checklist)).toBeUndefined();
        }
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
    const visible = `[CRITICAL] (confidence: 9/10, checklist: ${first.checklist}) ${first.path}:12 — ${first.summary}`;
    const header = "CHECKLIST REVIEW: 2 findings (1 critical, 1 informational) from 3 checklists";
    const footer = "Quality Score: 7.5/10";

    test("uses the merged counts without charging for raw duplicates or displayed advice", () => {
        const report = [header, visible, "[ADVISORY] (confidence: 8/10, checklist: simplification) src/format.ts:12", footer,
            "Appendix", "[INFORMATIONAL] (confidence: 4/10, checklist: engineering) src/format.ts"].join("\n");
        expect(mergedChecklistScore(report, domain, 2)).toBe(7.5);
    });

    test("requires a display row for visible findings but allows an appendix-only round", () => {
        const absent = [header, "The findings are listed elsewhere.", footer].join("\n");
        expect(mergedChecklistScore(absent, domain, 2)).toBeUndefined();
        const appendix = "CHECKLIST REVIEW: 1 findings (0 critical, 1 informational) from 1 checklists\nQuality Score: 9.5/10\nAppendix\n" +
            `[INFORMATIONAL] (confidence: 4/10, checklist: engineering) ${info.path} — ${info.summary}`;
        const misplaced = appendix.replace("Quality Score: 9.5/10\nAppendix\n", "") + "\nQuality Score: 9.5/10";
        expect(mergedChecklistScore(misplaced, [{...info, confidence: 9}], 1)).toBeUndefined();
        expect(mergedChecklistScore(appendix.replace("Appendix", "Fix-First"), [{...info, confidence: 9}], 1)).toBeUndefined();
        expect(mergedChecklistScore(appendix.replace("4/10", "1/10"), [{...info, confidence: 9}], 1)).toBeUndefined();
        expect(mergedChecklistScore(appendix, [info], 1)).toBe(9.5);
        expect(mergedChecklistScore(appendix, [{...info, confidence: 9}], 1)).toBe(9.5);
        expect(mergedChecklistScore(appendix.replace("checklist: engineering", "checklist: testing"), [{...info, confidence: 9}], 1)).toBeUndefined();
    });

    test("counts calibrated findings under an appendix subheading", () => {
        const report = ["CHECKLIST REVIEW: 1 findings (0 critical, 1 informational) from 1 checklists", "Quality Score: 9.5/10",
            "## Appendix", "### Confidence 3-4", `[INFORMATIONAL] (confidence: 4/10, checklist: engineering) ${info.path} — ${info.summary}`].join("\n");
        expect(mergedChecklistScore(report, [{...info, confidence: 9}], 1)).toBe(9.5);
    });

    test("rejects a foreign source or a visible severity the merged subtotal omits", () => {
        for (const name of ["gap-sweep", "simplification"]) {
            const row = `[CRITICAL] (confidence: 9/10, checklist: ${name}) ${first.path}:12 — ${first.summary}`;
            expect(mergedChecklistScore([header, row, footer].join("\n"), domain, 2)).toBeUndefined();
        }
        expect(mergedChecklistScore([header, visible.replace(":12", ":13"), footer].join("\n"), domain, 2)).toBeUndefined();
        expect(mergedChecklistScore([header, visible.replace(":12", ""), footer].join("\n"), domain, 2)).toBe(7.5);
        const wrongCounts = "CHECKLIST REVIEW: 1 findings (0 critical, 1 informational) from 3 checklists";
        expect(mergedChecklistScore([wrongCounts, visible, "Quality Score: 9.5/10"].join("\n"), domain, 1)).toBeUndefined();
    });
});
