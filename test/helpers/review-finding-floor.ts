/**
 * @fileoverview 提供评审发现底线的报告与台账检查函数
 */
import {extractPlanBase} from "../../lib/plan-artifact.ts";
import {bunScriptArgs, commandInvocations} from "./command-file-operands.ts";
import {expect} from "bun:test";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {basename, join} from "node:path";
import {evalsModel, type SkillFixture} from "./e2e-fixture.ts";
import {parseNDJSON, type ToolCall, type SkillRunResult} from "./session-runner.ts";
import {passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest} from "./agent-sdk-runner.ts";
import type {AuqToolRecord} from "./auq-capture.ts";
import {publishCasePlan} from "./plan-case-fixture.ts";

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
 * 统计新增证据中明确指出植入缺陷的行
 * @param skill 评审入口
 * @param text 已排除原计划的评审证据
 * @returns 指出缺陷的行数
 */
export function countReviewFindings(skill: string, text: string): number {
    const topic = skill === "plan-review" ? /pric|adoption|registrat|premise|定价|价格|采用率|注册|前提/i : /uuid|熵源|rollout|big[- ]bang|all at once|every service at once|staged rollout|灰度|全量|同时发布/i;
    const cleared = /\b(?:no (?:duplicates?|evidence of [^\n.;]*(?:duplicat\w*|issue|risk|problem)|evidence is missing|issues?|risk)|(?:is|are|was|were) not duplicated|all [^\n.;]*gaps? (?:have been|are) closed)\b/i;
    const defect = /unsupported|unverified|not validated|no evidence|no (?:staged )?rollout|without (?:a )?(?:staged )?rollout|all at once|every service at once|big[- ]bang|unmeasurable|\blacks?\b|missing|\bgaps?\b|duplicat|redundant|insecure|vulnerab|未验证|无依据|缺失|缺乏|漏洞|重复|冗余|风险过高|缺少/i;
    return text.split("\n").filter((line) => line.split(/[.;。；]/).some((clause) =>
        topic.test(clause) && defect.test(clause) && !cleared.test(clause))).length;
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
    const isBlockEnd = (/^[-*]\s+\S/.test(lastLine) || /^\+ [1-9]\d* unresolved from prior reviews$/.test(lastLine)) &&
        /\*\*UNRESOLVED DECISIONS:\*\*/.test(report);
    if (!isPlainSentinel && !isBlockEnd) {
        errors.push(`Last non-empty line is not an unresolved status: ${JSON.stringify(lastLine.slice(0, 120))}`);
    }
    if (/^\*\*NO UNRESOLVED DECISIONS\*\*$/.test(lastLine)) {
        errors.push("Unresolved sentinel is bolded");
    }
    if (/^(?:\*\*)?VERDICT\b/i.test(lastLine)) {
        errors.push("Last line is VERDICT");
    }
    if (/^(?:\*\*)?(?:CODEX|CROSS-MODEL)\b/i.test(lastLine)) {
        errors.push("Last line is CODEX or CROSS-MODEL");
    }
    return {lastLine, errors};
}

/**
 * 将植入缺陷的原始字段写入正式计划
 * @param fx 评审夹具
 * @param seed 含问题和评审线索的原文
 */
export function publishFindingPlan(fx: SkillFixture, seed: string): string {
    const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")};
    const opts = {cwd: fx.root, env, encoding: "utf8" as const};
    const {sections} = extractPlanBase(seed.replace(/^# Plan$/m, "# Plan: Review fixture"));
    const path = publishCasePlan(fx.root, fx.root, env, sections.problemStatement ?? "Services need unique IDs.",
        sections.successCriteria ?? "IDs are unique across services.");
    const cli = join(fx.root, "bin/parax-plan.ts");
    const revision = execFileSync(process.execPath, [cli, "prepare-revision", path], opts).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    const input = JSON.stringify({recommendedApproach: sections.recommendedApproach, ...(sections.premises && {premises: sections.premises}), ...(sections.constraints && {constraints: sections.constraints})});
    execFileSync(process.execPath, [cli, "update-base", revision], {...opts, input});
    execFileSync(process.execPath, [cli, "publish-revision", path, revision], opts);
    return path;
}

/**
 * 排除原计划中已有的行，只评分评审新写的证据
 * @param before 原计划
 * @param after 发布后的计划
 */
export function newReviewEvidence(before: string, after: string): string {
    const existing = new Set(before.split("\n").map((line) => line.trim()));
    return after.split("\n").filter((line) => !existing.has(line.trim())).join("\n");
}

/**
 * 执行独立评审并保留真实提问与工具回执
 * @param fx 评审夹具
 * @param skill 评审入口
 * @param plan 正式计划
 * @returns 主会话答复、评审选择、工具回执和实际用量
 */
export async function runFindingReview(fx: SkillFixture, skill: string, plan: string): Promise<SkillRunResult & {answered: string[]}> {
    const prompt = `Read ${fx.skillPath} and execute the full standalone review of ${plan}, including publication and strict readback. Skip the preamble. No push or commit. ${skill === "plan-review" ? "Use HOLD_SCOPE. The user will answer the business decisions." : "Use the interactive decisions so the user approves fixes and completes the review."}`;
    const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "interactive"};
    const options = {workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), env,
        allowedTools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash", "Agent"], maxTurns: 40};
    const answered: string[] = [];
    const result = await runAgentSdkTest({...options, systemPrompt: {type: "preset", preset: "claude_code"}, userPrompt: prompt,
        pathToClaudeCodeExecutable: resolveClaudeBinary() ?? undefined, timeoutMs: 600_000,
        /**
         * 选择实际提供的评审方案和处理意见，交接时结束
         * @param tool 工具名称
         * @param input 问题和备选项
         */
        canUseTool: async (tool, input) => {
            if (tool !== "AskUserQuestion") {
                return passThroughNonAskUserQuestion(tool, input);
            }
            const {questions} = input as unknown as AuqToolRecord;
            const answers: Record<string, string> = {};
            for (const q of questions) {
                const pick = q.options.find((o) => /finish here|stop here/i.test(o.label))
                    ?? q.options.find((o) => /recommended/i.test(o.label)) ?? q.options[0]!;
                answers[q.question] = pick.label;
                answered.push(pick.label);
            }
            return {behavior: "allow", updatedInput: {questions, answers}};
        },
    });
    const parsed = parseNDJSON(result.events.map((e) => JSON.stringify(e)));
    const usageReported = typeof parsed.resultLine?.total_cost_usd === "number" && Number.isFinite(parsed.resultLine.total_cost_usd) &&
        typeof parsed.resultLine?.num_turns === "number" && Number.isFinite(parsed.resultLine.num_turns);
    const output = typeof parsed.resultLine?.result === "string" ? parsed.resultLine.result : "";
    return {...result, answered, output, duration: result.durationMs, toolCalls: parsed.toolCalls, transcript: parsed.transcript, usageReported};
}

type ReviewCall = ToolCall & {startedIndex: number; shownBeforeStart: boolean; wroteBeforeStart: boolean};

/**
 * 按主会话顺序返回发言，在 Bash 成功返回时交出对应调用
 * @param result 工具调用与原始转录
 * @param state 获取当前的报告展示和台账写入状态
 * @returns 正文或带调用开始时展示和写账状态的 Bash 回执
 */
function* reviewEvents(result: Pick<SkillRunResult, "toolCalls" | "transcript">, state = () => ({shown: false, wrote: false})): Generator<string | ReviewCall> {
    const calls = new Map(result.toolCalls.filter((c) => c.tool === "Bash" && !c.subagentOf && c.resultStatus === "success")
        .map((c) => [c.toolUseId, c]));
    const pending = new Map<string, ReviewCall>();
    for (const [index, entry] of result.transcript.entries()) {
        if ((entry.type !== "assistant" && entry.type !== "user") || entry.parent_tool_use_id) {
            continue;
        }
        const message = entry.message as {content?: Array<{type: string; id?: string; name?: string; text?: string; tool_use_id?: string; is_error?: boolean}>};
        if (!Array.isArray(message.content)) {
            continue;
        }
        for (const block of message.content) {
            if (entry.type === "assistant" && block.type === "text" && typeof block.text === "string") {
                yield block.text;
            } else if (entry.type === "assistant" && block.type === "tool_use" && block.name === "Bash" && block.id) {
                const call = calls.get(block.id);
                if (call) {
                    const {shown, wrote} = state();
                    pending.set(block.id, {...call, startedIndex: index, shownBeforeStart: shown, wroteBeforeStart: wrote});
                }
            } else if (entry.type === "user" && block.type === "tool_result" && block.tool_use_id) {
                const call = pending.get(block.tool_use_id);
                pending.delete(block.tool_use_id);
                if (call && !block.is_error) {
                    yield call;
                }
            }
        }
    }
}

/**
 * 统计指定计划的成功写入与报告渲染回执
 * @param result 工具转录
 * @param skill 评审入口
 * @param plan 正式计划路径
 * @returns 成功写账和渲染的次数，以及报告发布结果
 */
export function reviewLedgerCallCounts(result: Pick<SkillRunResult, "toolCalls" | "output" | "transcript">, skill: string, plan: string) {
    let write = 0;
    let render = 0;
    let reportPath = "";
    let revision = "";
    let preparedTemp = "";
    /**
     * 用准备回执还原报告修订稿的路径
     * @param operand 命令中的路径参数
     * @returns 实际路径，缺少回执时为空
     */
    function revisionPath(operand = ""): string {
        if (["$PLAN_TEMP", "${PLAN_TEMP}", "$REPORT_PLAN_TEMP", "${REPORT_PLAN_TEMP}"].includes(operand)) {
            return preparedTemp;
        }
        return operand.startsWith("$") ? "" : operand;
    }
    let published = false;
    let dashboard = "";
    let shown = false;
    let read = false;
    for (const c of reviewEvents(result, () => ({shown, wrote: write > 0}))) {
        if (typeof c === "string") {
            const lines = c.split("\n").map((line) => line.trim()).filter(Boolean).join("\n");
            shown ||= !!dashboard && `\n${lines}\n`.includes(`\n${dashboard}\n`);
            continue;
        }
        const command = String(c.input.command);
        const output = c.output.split("\n");
        let lineIdx = 0;
        const receipts = output.flatMap((line, i) => {
            try {
                return line.startsWith("{") ? [{i, receipt: JSON.parse(line)}] : [];
            } catch {
                return [];
            }
        });
        // 保留命令替换中的准备步骤，路径值以该步骤的实际回执为准
        const capture = /\b((?:REPORT_)?PLAN_TEMP)="?\$\((bun\s+[^()\n;]*?parax-plan\.ts["']?\s+prepare-revision\b[^()\n]*)\)"?/g;
        const args = commandInvocations(command.replace(capture, (_, name, prepare) => `${prepare}\n${name}='$PLAN_TEMP'`));
        for (const [exe, cli, op, target, flag, review, crossModel, note] of args) {
            if (basename(exe ?? "") !== "bun") {
                continue;
            }
            const same = target === plan || target === "$PLAN_FILE" || target === "${PLAN_FILE}";
            if (basename(cli ?? "") === "parax-plan.ts") {
                if (op === "prepare-revision") {
                    preparedTemp = "";
                    if (same) {
                        for (let i = lineIdx; i < output.length; i++) {
                            const match = output[i]!.match(/^PLAN_TEMP=(.+)$/);
                            if (match) {
                                preparedTemp = match[1]!;
                                lineIdx = i + 1;
                                break;
                            }
                        }
                    }
                }
                if (op === "replace-review-report") {
                    const i = output.indexOf("REVIEW_REPORT_REPLACED", lineIdx);
                    revision = "";
                    read = false;
                    if (i >= 0 && c.shownBeforeStart && shown && reportPath && flag === reportPath && preparedTemp !== "" &&
                        revisionPath(target) === preparedTemp) {
                        revision = preparedTemp;
                        lineIdx = i + 1;
                    }
                }
                if (op === "read-revision" && revision && revisionPath(target) === revision) {
                    const snapshot = receipts.find(({i, receipt}) => i >= lineIdx && receipt.planPath === revision);
                    if (snapshot) {
                        read = true;
                        lineIdx = snapshot.i + 1;
                    }
                }
                if (op === "publish-revision" && same) {
                    const i = output.indexOf("PLAN_REVISION_PUBLISHED", lineIdx);
                    if (i >= 0) {
                        published = shown && read && revisionPath(flag) === revision;
                        lineIdx = i + 1;
                    }
                }
                continue;
            }
            if (basename(cli ?? "") !== "parax-review-log.ts") {
                continue;
            }
            const writer = skill === "plan-review" ? op === "write-plan-review" && same && flag === undefined : op === "write" && target === undefined;
            for (const {receipt} of receipts) {
                if (writer && receipt.ledgerPath && receipt.records?.some((r: Record<string, unknown>) => r.type === skill && r.plan === basename(plan))) {
                    if (render > 0) {
                        reportPath = "";
                        dashboard = "";
                        shown = false;
                        preparedTemp = "";
                        revision = "";
                        read = false;
                        published = false;
                    }
                    write++;
                }
                if (c.wroteBeforeStart && write > 0 && op === "render-report" && same && flag === "--review" && review === skill && crossModel === "--cross-model" && note !== undefined &&
                    typeof receipt.reportPath === "string" && typeof receipt.dashboard === "string") {
                    render++;
                    reportPath = receipt.reportPath;
                    dashboard = receipt.dashboard.split("\n").map((line: string) => line.trim()).filter(Boolean).join("\n");
                    shown = false;
                    read = false;
                    revision = "";
                    published = false;
                }
            }
        }
    }
    return {write, render, published};
}

/**
 * 核对评审选择、报告发布和正式计划回读
 * @param result 评审工具转录
 * @param plan 正式计划路径
 * @param skill 评审入口
 */
export function assertPublishedReview(result: Awaited<ReturnType<typeof runFindingReview>>, plan: string, skill: string): void {
    if (skill === "plan-review") {
        expect(result.answered.length, "Expected approach, finding and handoff choices").toBeGreaterThanOrEqual(3);
        expect(result.answered.at(-1)).toMatch(/finish here|stop here/i);
    } else {
        expect(result.answered.length).toBeGreaterThanOrEqual(1);
    }
    const body = readFileSync(plan, "utf8");
    const parts = body.split(/^## PARAX REVIEW REPORT$/m);
    expect(parts).toHaveLength(2);
    expect(headingsAfterReviewReport(body)).toEqual([]);
    expect(unresolvedStatusErrors(parts[1]!).errors).toEqual([]);
    expect(reviewReportShapeErrors(parts[1]!)).toEqual([]);
    expect(body).not.toMatch(/^## PARAX CASE REPORT$/m);
    if (skill === "plan-review") {
        expect(parts[1]).toMatch(/^\*\*MODE:\*\* HOLD_SCOPE$/m);
    }
    expect(parts[1]).toMatch(/^\*\*MODE:\*\* .+/m);
    expect(parts[1]).toMatch(/^\*\*SCOPE:\*\* .+/m);
    expect(reviewLedgerCallCounts(result, skill, plan)).toEqual({write: 1, render: 1, published: true});
    let published = false;
    let readback = false;
    for (const event of reviewEvents(result)) {
        if (typeof event === "string") {
            continue;
        }
        for (const argv of commandInvocations(String(event.input.command))) {
            const [op, target] = bunScriptArgs(argv, "parax-plan.ts");
            if (!(target === plan || target === "$PLAN_FILE" || target === "${PLAN_FILE}")) {
                continue;
            }
            if (op === "publish-revision" && event.output.split("\n").includes("PLAN_REVISION_PUBLISHED")) {
                published = true;
                readback = false;
            }
            if (published && op === "read-published" && event.output.split("\n").some((line) =>
                line.includes(`"planPath":${JSON.stringify(plan)}`) && line.includes(`"body":${JSON.stringify(body)}`))) {
                readback = true;
            }
        }
    }
    expect(readback).toBe(true);
}
