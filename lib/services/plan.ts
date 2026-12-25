/**
 * @fileoverview 校验计划引用与工作稿，读写正式计划及其生成段落
 */

import {execFileSync} from "node:child_process";
import {existsSync, lstatSync, readFileSync} from "node:fs";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";
import type {Database} from "bun:sqlite";
import {assertAbsoluteStateRoot, deriveSlug, paraxStateRoot} from "../config/settings.ts";
import {withFileLock, writeFileAtomic} from "../file-write";
import {isVisualTarget} from "./case-visual-target.ts";
import {
    findProjectRowById, formatPlanRef, newAuditFields, parsePlanRef, projectStateDir, refreshFts, utcNow,
    withProjectRead, type AssetRow, type PlanRow,
} from "../db";
import {parseDesignSystem} from "../design/design-system.ts";

// 规范计划文件名及其时间戳
export const PLAN_FILE_PATTERN = /^[A-Za-z0-9._]+(?:-[A-Za-z0-9._]+)*--[a-z0-9]+(?:-[a-z0-9]+)*-plan-(\d{8}-\d{6})\.md$/;
// 规划评审阶段按任务合并顺序排列
export const PLAN_REVIEW_PHASES = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const;
export type PlanReviewPhase = (typeof PLAN_REVIEW_PHASES)[number];
// 计划评审报告的固定二级标题
export const REVIEW_REPORT_HEADING = "## PARAX REVIEW REPORT";
// 草稿评审遗留问题的固定二级标题
const REVIEWER_CONCERNS_HEADING = "## Reviewer Concerns";
// 已批准设计稿的固定二级标题
export const APPROVED_MOCKUPS_HEADING = "## Approved Mockups";
// 拟议设计系统的固定二级标题
const PROPOSED_DESIGN_HEADING = "## Proposed DESIGN.md";
// 已批准设计方向的固定二级标题
const APPROVED_DESIGN_DIRECTION_HEADING = "## Approved Design Direction";
// 失败模式的固定二级标题
export const FAILURE_MODES_HEADING = "## Failure Modes";
// 工程评审失败模式的固定二级标题
export const ENG_FAILURE_MODES_HEADING = "## Eng Review Failure Modes";
// 实施任务的固定二级标题
export const IMPLEMENTATION_TASKS_HEADING = "## Implementation Tasks";
// 独立评审证据的固定二级标题
export const INDEPENDENT_REVIEW_EVIDENCE_HEADING = "## Independent Review Evidence";
// 计划正文语义字段及固定标题
export const PLAN_BASE_SECTION_FIELDS = [
    ["problemStatement", "## Problem Statement"],
    ["motivation", "## Motivation"],
    ["constraints", "## Constraints"],
    ["narrowestWedge", "## Narrowest Wedge"],
    ["nonGoals", "## Non-goals"],
    ["premises", "## Premises"],
    ["approachesConsidered", "## Approaches Considered"],
    ["recommendedApproach", "## Recommended Approach"],
    ["risksAndDrawbacks", "## Risks & Drawbacks"],
    ["dependencies", "## Dependencies"],
    ["openQuestions", "## Open Questions"],
    ["successCriteria", "## Success Criteria"],
    ["distributionPlan", "## Distribution Plan"],
    ["nextSteps", "## Next Steps"],
] as const;
// 计划尾部各节的插入和校验顺序
const PLAN_TAIL_HEADINGS = [
    PROPOSED_DESIGN_HEADING,
    APPROVED_DESIGN_DIRECTION_HEADING,
    APPROVED_MOCKUPS_HEADING,
    FAILURE_MODES_HEADING,
    ENG_FAILURE_MODES_HEADING,
    IMPLEMENTATION_TASKS_HEADING,
    REVIEW_REPORT_HEADING,
] as const;
// 计划正文固定章节的规范顺序
const PLAN_BODY_HEADINGS = [
    ...PLAN_BASE_SECTION_FIELDS.slice(0, 6).map(([, heading]) => heading),
    INDEPENDENT_REVIEW_EVIDENCE_HEADING,
    ...PLAN_BASE_SECTION_FIELDS.slice(6).map(([, heading]) => heading),
    REVIEWER_CONCERNS_HEADING,
    ...PLAN_TAIL_HEADINGS,
] as const;
// 失败模式表格的固定表头和分隔行
const FAILURE_MODES_TABLE_HEADER = [
    "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |",
    "|-----------|-------------------|----------|---------------|-----------|-------|---------|",
] as const;
// 批准设计稿表格的固定表头和分隔行
const APPROVED_MOCKUPS_TABLE_HEADER = [
    "| Screen/Section | Mockup Path | Direction | Notes |",
    "|----------------|-------------|-----------|-------|",
] as const;
// 工程评审失败模式表格的固定表头和分隔行
const ENG_FAILURE_MODES_TABLE_HEADER = [
    "| CODE PATH | WHAT CAN GO WRONG | TEST? | ERROR HANDLING? | USER SEES |",
    "|-----------|-------------------|-------|-----------------|-----------|",
] as const;
// 计划中记录的一行已批准设计稿
interface ApprovedMockup {
    screen: string;
    path: string;
    direction: string;
    notes: string;
}

// 失败模式节点中的一行
export interface FailureMode {
    codePath: string;
    failure: string;
    rescued: "yes" | "no" | "partial";
    rescueAction: string;
    userSees: string;
    test: string;
    logged: "yes" | "no" | "partial";
}

// 工程评审失败模式节点中的一行
export interface EngFailureMode {
    codePath: string;
    failure: string;
    test: "yes" | "no";
    errorHandling: "yes" | "no";
    userSees: "clear" | "silent";
}

// 实施任务的具体时间
export type ImplementationEffort = `~${number}${"min" | "h" | "d" | "w"}`;

/**
 * 判断实施任务时间是否符合固定格式
 * @param value 待检查值
 * @returns 是否为有效实施任务时间
 */
export function isImplementationEffort(value: unknown): value is ImplementationEffort {
    return typeof value === "string" && /^~[1-9]\d*(?:min|h|d|w)$/.test(value);
}

// 实施任务节点中的一条任务
interface ImplementationTask {
    id: string;
    checked: boolean;
    priority: "P1" | "P2" | "P3";
    component: string;
    title: string;
    surfacedBy: string;
    effortHuman: ImplementationEffort;
    effortCc: ImplementationEffort;
    files: string[];
    verify: string;
}

// 由模型提供且由写入器补充编号的实施任务
export type ImplementationTaskDraft = Omit<ImplementationTask, "id">;

// 实施任务节点的解析结果
interface ImplementationTasks {
    tasks: ImplementationTask[];
    placeholder: string | null;
}

// 计划正文语义字段
export type PlanBaseSectionField = (typeof PLAN_BASE_SECTION_FIELDS)[number][0];

// 由模型提供且由写入器渲染的计划基础正文
export interface PlanBaseDraft {
    title: string;
    supersedes: string | null;
    restorePoint: string | null;
    sections: Record<PlanBaseSectionField, string | null>;
    independentReviewEvidence: string | null;
    reviewerConcerns: string | null;
}

// 现有计划可局部更新的基础正文字段
export type PlanBaseUpdateField = PlanBaseSectionField | "independentReviewEvidence" | "reviewerConcerns";

// 现有计划中由模型提供的基础正文变更
export type PlanBaseUpdate = Partial<Record<PlanBaseUpdateField, string>>;

// Markdown 二级标题在原文中的位置范围
interface MarkdownSection {
    heading: string;
    start: number;
    bodyStart: number;
    end: number;
}

/**
 * 忽略 Markdown 围栏中的示例并定位实际二级标题
 *
 * @param text 完整的计划 Markdown
 * @returns 按原文顺序排列的二级标题范围
 */
function secondLevelSections(text: string): MarkdownSection[] {
    const found: Array<Omit<MarkdownSection, "end">> = [];
    let fence: {char: string; len: number; indent: number} | null = null;
    let start = 0;
    while (start <= text.length) {
        const newline = text.indexOf("\n", start);
        const lineEnd = newline < 0 ? text.length : newline;
        const raw = text.slice(start, lineEnd);
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        // 列表标记占用的缩进也属于围栏；关闭时按同一列表项对齐
        const marker: RegExpExecArray | null = (fence === null
            ? /^( {0,3}(?:(?:[-+*]|\d{1,9}[.)]) {1,4})?)(`{3,}|~{3,})(.*)$/
            : /^( *)(`{3,}|~{3,})(.*)$/).exec(line);
        if (marker !== null) {
            const prefix: string = marker[1]!;
            const token: string = marker[2]!;
            if (fence === null) {
                if (token[0] !== "`" || !marker[3]!.includes("`")) {
                    fence = {char: token[0]!, len: token.length, indent: prefix.trim() ? prefix.length : 0};
                }
            } else if (
                token[0] === fence.char && token.length >= fence.len && !marker[3]!.trim()
                && prefix.length >= fence.indent && prefix.length <= fence.indent + 3
            ) {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}##(?:[ \t]|$)/.test(line)) {
            found.push({
                heading: line.trim(),
                start,
                bodyStart: newline < 0 ? text.length : newline + 1,
            });
        }
        if (newline < 0) {
            break;
        }
        start = newline + 1;
    }
    if (fence !== null) {
        throw new Error("Plan body contains an unclosed Markdown fence");
    }
    return found.map((section, index) => ({
        ...section,
        end: found[index + 1]?.start ?? text.length,
    }));
}

/**
 * 获取指定标题的唯一段落并拒绝重复项
 *
 * @param nodes 计划中的二级段落
 * @param heading 要匹配的完整二级标题
 * @returns 唯一匹配段落，不存在时返回空值
 */
function onlySection(nodes: readonly MarkdownSection[], heading: string): MarkdownSection | null {
    const sections = nodes.filter((node) => node.heading === heading);
    if (sections.length > 1) {
        throw new Error(`${heading.slice(3)} appears ${sections.length} times`);
    }
    return sections[0] ?? null;
}

/**
 * 取出节点原文，只去掉标题和相邻节点的分隔换行
 * @param text 完整计划正文
 * @param section 节点的位置
 */
function sectionContent(text: string, section: MarkdownSection): string {
    const raw = text.slice(section.bodyStart, section.end).replace(/^\n/, "");
    return raw.replace(section.end === text.length ? /\n$/ : /\n\n?$/, "");
}

/**
 * 读取指定二级段落的规范化正文
 *
 * @param text 完整的计划 Markdown
 * @param heading 要读取的完整二级标题
 * @param nodes 已定位的二级段落
 * @returns 保留末尾换行的正文，不存在时返回空值
 */
function sectionBody(text: string, heading: string, nodes = secondLevelSections(text)): string | null {
    const section = onlySection(nodes, heading);
    if (section === null) {
        return null;
    }
    const body = sectionContent(text, section);
    return body === "" ? "" : `${body}\n`;
}

/**
 * 检查计划标题是否为首尾无空白的单行文字
 * @param title 计划标题
 */
function checkPlanTitle(title: string): void {
    if (!title || title.trim() !== title || /[\r\n\0]/.test(title)) {
        throw new Error("Plan title must be a non-empty line without surrounding whitespace");
    }
}

/**
 * 读取计划标题前缀中的固定元数据
 * @param text 完整计划正文
 * @param sections 已定位的二级节点
 * @returns 标题、上版计划文件名和恢复点
 */
function planPrefixMetadata(
    text: string,
    sections: readonly MarkdownSection[],
): Pick<PlanBaseDraft, "title" | "supersedes" | "restorePoint"> {
    const prefix = text.slice(0, sections[0]?.start ?? text.length).replace(/\n+$/, "");
    const blocks = prefix.split("\n\n");
    const heading = blocks.shift()!;
    if (!heading.startsWith("# Plan: ")) {
        throw new Error("Plan artifact must start with # Plan: <title>");
    }
    const title = heading.slice("# Plan: ".length);
    checkPlanTitle(title);
    let supersedes: string | null = null;
    let restorePoint: string | null = null;
    for (const block of blocks) {
        const lineage = /^Supersedes: ([^/\\\r\n]+)$/.exec(block);
        if (lineage !== null && supersedes === null && restorePoint === null) {
            if (!PLAN_FILE_PATTERN.test(lineage[1]!)) {
                throw new Error("Plan Supersedes metadata must name one canonical Plan filename");
            }
            supersedes = lineage[1]!;
            continue;
        }
        const restore = /^<!-- \/autoplan restore point: ([^\r\n]+) -->$/.exec(block);
        if (restore !== null && restorePoint === null) {
            if (restore[1] !== restore[1]!.trim() || restore[1]!.includes("-->")) {
                throw new Error("Plan restorePoint must be one non-empty line");
            }
            restorePoint = restore[1]!;
            continue;
        }
        throw new Error("Plan artifact contains invalid or reordered title metadata");
    }
    return {title, supersedes, restorePoint};
}

/**
 * 读取计划标题、元数据和各基础字段
 * @param text 完整计划正文
 * @param sections 已定位的二级段落
 */
export function extractPlanBase(text: string, sections = secondLevelSections(text)): PlanBaseDraft {
    const metadata = planPrefixMetadata(text, sections);
    const fields = new Map(sections.map((section) => [section.heading, sectionContent(text, section).replace(/\n+$/, "")]));
    return {
        ...metadata,
        sections: Object.fromEntries(PLAN_BASE_SECTION_FIELDS.map(([field, heading]) => [
            field, fields.get(heading) ?? null,
        ])) as PlanBaseDraft["sections"],
        independentReviewEvidence: fields.get(INDEPENDENT_REVIEW_EVIDENCE_HEADING) ?? null,
        reviewerConcerns: fields.get(REVIEWER_CONCERNS_HEADING) ?? null,
    };
}

/**
 * 核对 Markdown 解析出的一级和二级标题，引用和列表里的标题都属于正文
 * @param text 待检查的 Markdown 原文
 * @param expected 固定标题和各个节点的标题总数，单独检查字段时为零
 */
function hasUnexpectedHeadings(text: string, expected: number): boolean {
    let count = 0;
    let nested = false;
    /**
     * 检查引用或列表中是否含有一级或二级标题
     * @param children 已渲染的子节点内容
     */
    const checkNested = (children: string) => {
        nested ||= children.includes("\0");
        return "";
    };
    Bun.markdown.render(text, {
        heading: (_, {level}) => {
            if (level <= 2) {
                count++;
                return "\0";
            }
            return "";
        },
        blockquote: checkNested,
        list: checkNested,
    });
    return nested || count !== expected;
}

/**
 * 校验模型提供的节点正文不会接管固定二级结构
 * @param value 节点语义正文
 * @param label 字段名称
 * @returns 校验后的原文
 */
function semanticSectionBody(value: string, label: string): string {
    if (value !== "" && !value.trim()) {
        throw new Error(`${label} cannot be empty`);
    }
    if (/[\r\0]/.test(value)) {
        throw new Error(`${label} must be LF-only Markdown`);
    }
    if (secondLevelSections(`\n${value}`).length > 0 || hasUnexpectedHeadings(value, 0)) {
        throw new Error(`${label} cannot contain a first- or second-level heading`);
    }
    return value.replace(/\n+$/, "");
}

/**
 * 用结构化语义数据替换计划基础正文并保留机器尾部
 * @param text 完整计划正文
 * @param draft 标题、元数据和完整的基础正文
 * @returns 固定标题和固定顺序的完整计划正文
 */
export function replacePlanBase(text: string, draft: PlanBaseDraft): string {
    const sections = secondLevelSections(text);
    checkPlanTitle(draft.title);
    const blocks = [`# Plan: ${draft.title}`];
    if (draft.supersedes !== null) {
        if (!PLAN_FILE_PATTERN.test(draft.supersedes)) {
            throw new Error("Plan supersedes must be one canonical Plan filename");
        }
        blocks.push(`Supersedes: ${draft.supersedes}`);
    }
    if (draft.restorePoint !== null) {
        const restorePoint = draft.restorePoint.trim();
        if (restorePoint === "" || /[\r\n]|-->/.test(restorePoint)) {
            throw new Error("Plan restorePoint must be one non-empty line");
        }
        blocks.push(`<!-- /autoplan restore point: ${restorePoint} -->`);
    }
    for (const [field, heading] of PLAN_BASE_SECTION_FIELDS) {
        const body = draft.sections[field];
        if (body !== null) {
            blocks.push(`${heading}\n\n${semanticSectionBody(body, `Plan ${field}`)}`);
        }
        if (field === "premises" && draft.independentReviewEvidence !== null) {
            blocks.push(
                `${INDEPENDENT_REVIEW_EVIDENCE_HEADING}\n\n${semanticSectionBody(
                    draft.independentReviewEvidence,
                    "Plan independentReviewEvidence",
                )}`,
            );
        }
    }

    if (draft.reviewerConcerns !== null) {
        blocks.push(`${REVIEWER_CONCERNS_HEADING}\n\n${semanticSectionBody(draft.reviewerConcerns, "Plan reviewerConcerns")}`);
    }
    const tailHeadings = new Set<string>(PLAN_TAIL_HEADINGS);
    const tailStart = sections.find((section) => tailHeadings.has(section.heading));
    if (tailStart !== undefined) {
        blocks.push(text.slice(tailStart.start).replace(/\n$/, ""));
    }
    return `${blocks.map((block) => block.replace(/\n+$/, "")).join("\n\n")}\n`;
}

/**
 * 局部更新现有计划的基础正文
 * @param text 完整计划正文
 * @param update 只包含待修改字段的基础正文
 * @returns 保留未提供字段和机器尾部的完整计划正文
 */
export function updatePlanBase(text: string, update: PlanBaseUpdate): string {
    const current = extractPlanBase(text);
    const sections = {...current.sections};
    for (const [field] of PLAN_BASE_SECTION_FIELDS) {
        if (Object.hasOwn(update, field)) {
            const value = update[field];
            if (typeof value !== "string") {
                throw new Error(`Plan ${field} must be a non-empty string`);
            }
            sections[field] = value;
        }
    }
    for (const field of ["independentReviewEvidence", "reviewerConcerns"] as const) {
        if (Object.hasOwn(update, field)) {
            const value = update[field];
            if (typeof value !== "string") {
                throw new Error(`Plan ${field} must be a non-empty string`);
            }
            current[field] = value;
        }
    }
    return replacePlanBase(text, {...current, sections});
}

/**
 * 替换 Autoplan 恢复点并保留所有计划语义节点
 * @param text 完整计划正文
 * @param restorePoint 恢复点产物路径
 * @returns 规范位置含恢复点的完整计划正文
 */
export function replacePlanRestorePoint(text: string, restorePoint: string): string {
    return replacePlanBase(text, {
        ...extractPlanBase(text),
        restorePoint,
    });
}

/**
 * 解析固定列数的 Markdown 表格行
 * @param line 表格行
 * @param columns 固定列数
 * @param label 错误中的节点名称
 * @returns 去除两端空白的单元格
 */
function tableCells(line: string, columns: number, label: string): string[] {
    if (!line.startsWith("|") || !line.endsWith("|")) {
        throw new Error(`${label} contains a non-table row`);
    }
    const cells = line.slice(1, -1).split("|").map((cell) => cell.trim());
    if (cells.length !== columns || cells.some((cell) => cell === "")) {
        throw new Error(`${label} rows must contain ${columns} non-empty columns`);
    }
    return cells;
}

/**
 * 解析失败模式节点的固定七列表格
 * @param text 完整计划正文
 * @param sections 已定位的二级段落
 * @returns 失败模式记录，不存在节点时返回空值
 */
export function extractFailureModes(text: string, sections = secondLevelSections(text)): FailureMode[] | null {
    const body = sectionBody(text, FAILURE_MODES_HEADING, sections);
    if (body === null) {
        return null;
    }
    const lines = body.trim().split("\n");
    if (
        lines.length < 3
        || lines[0] !== FAILURE_MODES_TABLE_HEADER[0]
        || lines[1] !== FAILURE_MODES_TABLE_HEADER[1]
    ) {
        throw new Error("Failure Modes must start with the fixed seven-column table");
    }
    return lines.slice(2).map((line) => {
        const cells = tableCells(line, 7, "Failure Modes");
        if (!/^(yes|no|partial)$/.test(cells[2]!)) {
            throw new Error("Failure Modes RESCUED? must be yes, no, or partial");
        }
        if (!/^(yes|no|partial)$/.test(cells[6]!)) {
            throw new Error("Failure Modes LOGGED? must be yes, no, or partial");
        }
        if (line !== `| ${cells.join(" | ")} |`) {
            throw new Error("Failure Modes rows must use canonical Markdown table spacing");
        }
        return {
            codePath: cells[0]!,
            failure: cells[1]!,
            rescued: cells[2] as FailureMode["rescued"],
            rescueAction: cells[3]!,
            userSees: cells[4]!,
            test: cells[5]!,
            logged: cells[6] as FailureMode["logged"],
        };
    });
}

/**
 * 解析工程评审失败模式节点的固定五列表格
 * @param text 完整计划正文
 * @param sections 已定位的二级段落
 * @returns 工程评审失败模式记录，不存在节点时返回空值
 */
export function extractEngFailureModes(text: string, sections = secondLevelSections(text)): EngFailureMode[] | null {
    const body = sectionBody(text, ENG_FAILURE_MODES_HEADING, sections);
    if (body === null) {
        return null;
    }
    const lines = body.trim().split("\n");
    if (
        lines.length < 3
        || lines[0] !== ENG_FAILURE_MODES_TABLE_HEADER[0]
        || lines[1] !== ENG_FAILURE_MODES_TABLE_HEADER[1]
    ) {
        throw new Error("Eng Review Failure Modes must start with the fixed five-column table");
    }
    return lines.slice(2).map((line) => {
        const cells = tableCells(line, 5, "Eng Review Failure Modes");
        if (!/^(yes|no)$/.test(cells[2]!)) {
            throw new Error("Eng Review Failure Modes TEST? must be yes or no");
        }
        if (!/^(yes|no)$/.test(cells[3]!)) {
            throw new Error("Eng Review Failure Modes ERROR HANDLING? must be yes or no");
        }
        if (!/^(clear|silent)$/.test(cells[4]!)) {
            throw new Error("Eng Review Failure Modes USER SEES must be clear or silent");
        }
        if (line !== `| ${cells.join(" | ")} |`) {
            throw new Error("Eng Review Failure Modes rows must use canonical Markdown table spacing");
        }
        return {
            codePath: cells[0]!,
            failure: cells[1]!,
            test: cells[2] as EngFailureMode["test"],
            errorHandling: cells[3] as EngFailureMode["errorHandling"],
            userSees: cells[4] as EngFailureMode["userSees"],
        };
    });
}

/**
 * 按严格 UTF-8 编码读取普通文件
 * @param path 文件路径
 * @param label 错误标签
 * @returns 解码后的文本
 */
export function readUtf8File(path: string, label: string): string {
    let stats;
    try {
        stats = lstatSync(path);
    } catch {
        throw new Error(`${label} is unreadable: ${path}`);
    }
    if (!stats.isFile()) {
        throw new Error(`${label} must be a regular file: ${path}`);
    }
    let bytes: Buffer;
    try {
        bytes = readFileSync(path);
    } catch {
        throw new Error(`${label} is unreadable: ${path}`);
    }
    try {
        return new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`${label} must be valid UTF-8: ${path}`);
    }
}

/**
 * 读取计划或区段文件
 * @param path 文件路径
 * @param label 错误标签
 * @returns 文件内容
 */
function readPlanFile(path: string, label: string): string {
    const stats = lstatSync(path, {throwIfNoEntry: false});
    if (!stats) {
        throw new Error(`UNREADABLE_${label}: ${path}`);
    }
    if (!stats.isFile()) {
        throw new Error(`INVALID_${label}: expected a regular file`);
    }
    return decodeText(readFileSync(path), label);
}

export {readPlanFile as read};

/**
 * 解码 UTF-8 输入并检查换行
 * @param bytes 文件或标准输入的字节
 * @param label 错误标签
 */
export function decodeText(bytes: Uint8Array | ArrayBuffer, label: string): string {
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`INVALID_${label}: invalid UTF-8`);
    }
    if (content.includes("\0") || content.includes("\r")) {
        throw new Error(`INVALID_${label}: expected LF text without NUL`);
    }
    return content;
}

/**
 * 解析 JSON 文本
 * @param content JSON 文本
 * @param label 错误标签
 * @returns 已解析但尚未细化类型的值
 */
export function parseJsonText(content: string, label: string): unknown {
    try {
        return JSON.parse(content);
    } catch {
        throw new Error(`INVALID_${label}: expected JSON`);
    }
}

/**
 * 读取临时语义数据中的 JSON 值
 * @param path 临时数据路径
 * @param label 错误标签
 * @returns 已解析但尚未细化类型的值
 */
export function readJson(path: string, label: string): unknown {
    return parseJsonText(readPlanFile(path, label), label);
}

/**
 * 校验对象只含指定字段且没有缺项
 * @param value 待校验值
 * @param fields 固定字段列表
 * @param label 错误标签
 * @returns 可按字符串索引的对象
 */
export function closedObject(
    value: unknown,
    fields: readonly string[],
    label: string,
): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`INVALID_${label}: expected object`);
    }
    const record = value as Record<string, unknown>;
    const actual = Object.keys(record).sort();
    const expected = [...fields].sort();
    if (actual.join(",") !== expected.join(",")) {
        throw new Error(`INVALID_${label}: expected only ${fields.join(", ")}`);
    }
    return record;
}

/**
 * 解析实施任务的结构化临时数据
 * @param path 临时数据路径
 * @returns 实施任务和空任务说明
 */
export function readImplementationTaskDrafts(
    path: string,
): {tasks: ImplementationTaskDraft[]; placeholder: string | null} {
    const root = closedObject(
        readJson(path, "IMPLEMENTATION_TASKS_INPUT"),
        ["tasks", "placeholder"],
        "IMPLEMENTATION_TASKS_INPUT",
    );
    if (!Array.isArray(root["tasks"])) {
        throw new Error("INVALID_IMPLEMENTATION_TASKS_INPUT: tasks must be an array");
    }
    if (root["placeholder"] !== null && typeof root["placeholder"] !== "string") {
        throw new Error("INVALID_IMPLEMENTATION_TASKS_INPUT: placeholder must be string or null");
    }
    const fields = [
        "checked", "priority", "component", "title", "surfacedBy",
        "effortHuman", "effortCc", "files", "verify",
    ];
    const tasks = root["tasks"].map((entry, index) => {
        const row = closedObject(entry, fields, "IMPLEMENTATION_TASKS_INPUT");
        if (
            typeof row["checked"] !== "boolean"
            || typeof row["priority"] !== "string"
            || !/^(P1|P2|P3)$/.test(row["priority"])
            || typeof row["component"] !== "string"
            || typeof row["title"] !== "string"
            || typeof row["surfacedBy"] !== "string"
            || !isImplementationEffort(row["effortHuman"])
            || !isImplementationEffort(row["effortCc"])
            || !Array.isArray(row["files"])
            || row["files"].some((file) => typeof file !== "string")
            || typeof row["verify"] !== "string"
        ) {
            throw new Error(`INVALID_IMPLEMENTATION_TASKS_INPUT: row ${index + 1} has invalid fields`);
        }
        return row as unknown as ImplementationTaskDraft;
    });
    return {
        tasks,
        placeholder: root["placeholder"] as string | null,
    };
}

/**
 * 解析实施任务节点的固定任务语法
 * @param text 完整计划正文
 * @param sections 已定位的二级段落
 * @returns 实施任务和可选空任务说明，不存在节点时返回空值
 */
export function extractImplementationTasks(text: string, sections = secondLevelSections(text)): ImplementationTasks | null {
    const body = sectionBody(text, IMPLEMENTATION_TASKS_HEADING, sections);
    if (body === null) {
        return null;
    }
    const content = body.trim();
    if (/^_[^\r\n_]+_$/.test(content)) {
        const placeholder = content.slice(1, -1).trim();
        if (placeholder !== "") {
            return {tasks: [], placeholder};
        }
    }
    const lines = content.split("\n");
    const taskStart = lines.findIndex((line) => line.startsWith("- ["));
    if (taskStart < 0) {
        throw new Error(
            "Implementation Tasks must contain task records or one italic placeholder",
        );
    }
    if (lines.slice(0, taskStart).some((line) => line !== "")) {
        throw new Error("Implementation Tasks contains an unknown preamble");
    }
    const taskLines = lines.slice(taskStart);
    if (taskLines.some((line) => line === "") || taskLines.length % 6 !== 0) {
        throw new Error("Implementation Tasks records must use exactly six lines");
    }
    const tasks: ImplementationTask[] = [];
    for (let offset = 0; offset < taskLines.length; offset += 6) {
        const heading = /^- \[([ x])\] \*\*(T([1-9]\d*) \((P[123])\))\*\* — ([^—\n]+) — (.+)$/
            .exec(taskLines[offset]!);
        const surfaced = /^  - Surfaced by: (.+)$/.exec(taskLines[offset + 1]!);
        const effortHuman = /^  - Human effort: (~[1-9]\d*(?:min|h|d|w))$/.exec(taskLines[offset + 2]!);
        const effortCc = /^  - Claude Code effort: (~[1-9]\d*(?:min|h|d|w))$/.exec(taskLines[offset + 3]!);
        const files = /^  - Files: (.+)$/.exec(taskLines[offset + 4]!);
        const verify = /^  - Verify: (.+)$/.exec(taskLines[offset + 5]!);
        if (!heading || !surfaced || !effortHuman || !effortCc || !files || !verify) {
            throw new Error("Implementation Tasks contains a malformed task record");
        }
        const id = `T${heading[3]!}`;
        if (id !== `T${tasks.length + 1}`) {
            throw new Error("Implementation Tasks IDs must be unique and sequential from T1");
        }
        const fileList = files[1]!.split(",").map((file) => file.trim());
        if (fileList.some((file) => file === "")) {
            throw new Error("Implementation Tasks Files must contain non-empty paths");
        }
        const checked = heading[1] === "x";
        const priority = heading[4] as ImplementationTask["priority"];
        const component = heading[5]!.trim();
        const title = heading[6]!.trim();
        const surfacedBy = surfaced[1]!.trim();
        const effortHumanValue = effortHuman[1] as ImplementationEffort;
        const effortCcValue = effortCc[1] as ImplementationEffort;
        const verifyText = verify[1]!.trim();
        if (
            taskLines[offset] !== `- [${checked ? "x" : " "}] **${id} (${priority})** — ${component} — ${title}`
            || taskLines[offset + 1] !== `  - Surfaced by: ${surfacedBy}`
            || taskLines[offset + 2] !== `  - Human effort: ${effortHumanValue}`
            || taskLines[offset + 3] !== `  - Claude Code effort: ${effortCcValue}`
            || taskLines[offset + 4] !== `  - Files: ${fileList.join(", ")}`
            || taskLines[offset + 5] !== `  - Verify: ${verifyText}`
        ) {
            throw new Error("Implementation Tasks records must use canonical spacing");
        }
        tasks.push({
            id,
            checked,
            priority,
            component,
            title,
            surfacedBy,
            effortHuman: effortHumanValue,
            effortCc: effortCcValue,
            files: fileList,
            verify: verifyText,
        });
    }
    return {tasks, placeholder: null};
}

/**
 * 校验 Markdown 表格单元格的语义值
 * @param value 待校验文本
 * @param label 字段名称
 * @returns 去除两端空白后的文本
 */
function markdownCell(value: string, label: string): string {
    const normalized = value.trim();
    if (normalized === "" || /[|\r\n]/.test(normalized)) {
        throw new Error(`${label} must be one non-empty Markdown table cell`);
    }
    return normalized;
}

/**
 * 用结构化记录替换失败模式节点
 * @param text 完整计划正文
 * @param rows 失败模式记录，为空时移除节点
 * @returns 固定表头和固定位置的计划正文
 */
export function replaceFailureModes(
    text: string,
    rows: readonly FailureMode[],
): string {
    if (rows.length === 0) {
        return removeSection(text, FAILURE_MODES_HEADING);
    }
    const body = [
        ...FAILURE_MODES_TABLE_HEADER,
        ...rows.map((row, index) => {
            if (!/^(yes|no|partial)$/.test(row.rescued)) {
                throw new Error(`Failure Modes row ${index + 1} has invalid rescued value`);
            }
            if (!/^(yes|no|partial)$/.test(row.logged)) {
                throw new Error(`Failure Modes row ${index + 1} has invalid logged value`);
            }
            const values = [
                row.codePath,
                row.failure,
                row.rescued,
                row.rescueAction,
                row.userSees,
                row.test,
                row.logged,
            ].map((value, column) => markdownCell(value, `Failure Modes row ${index + 1} column ${column + 1}`));
            return `| ${values.join(" | ")} |`;
        }),
    ].join("\n");
    const without = removeSection(text, FAILURE_MODES_HEADING);
    return insertSectionBefore(without, FAILURE_MODES_HEADING, body);
}

/**
 * 用本轮工程评审的记录整节替换工程评审失败模式节点
 * @param text 完整计划正文
 * @param rows 工程评审失败模式记录，为空时移除节点
 * @returns 固定表头和固定位置的计划正文
 */
export function replaceEngFailureModes(
    text: string,
    rows: readonly EngFailureMode[],
): string {
    if (rows.length === 0) {
        return removeSection(text, ENG_FAILURE_MODES_HEADING);
    }
    const body = [
        ...ENG_FAILURE_MODES_TABLE_HEADER,
        ...rows.map((row, index) => {
            if (!/^(yes|no)$/.test(row.test)) {
                throw new Error(`Eng Review Failure Modes row ${index + 1} has invalid test value`);
            }
            if (!/^(yes|no)$/.test(row.errorHandling)) {
                throw new Error(`Eng Review Failure Modes row ${index + 1} has invalid errorHandling value`);
            }
            if (!/^(clear|silent)$/.test(row.userSees)) {
                throw new Error(`Eng Review Failure Modes row ${index + 1} has invalid userSees value`);
            }
            const values = [
                row.codePath,
                row.failure,
                row.test,
                row.errorHandling,
                row.userSees,
            ].map((value, column) => markdownCell(value, `Eng Review Failure Modes row ${index + 1} column ${column + 1}`));
            return `| ${values.join(" | ")} |`;
        }),
    ].join("\n");
    const without = removeSection(text, ENG_FAILURE_MODES_HEADING);
    return insertSectionBefore(without, ENG_FAILURE_MODES_HEADING, body);
}

/**
 * 校验实施任务列表中的单行字段
 * @param value 字段原文
 * @param label 字段名称
 */
function taskLine(value: string, label: string): string {
    const normalized = value.trim();
    if (!normalized || /[\r\n\0]/.test(value)) {
        throw new Error(`${label} must be one non-empty line`);
    }
    return normalized;
}

/**
 * 用结构化记录替换实施任务节点
 * @param text 完整计划正文
 * @param tasks 实施任务记录
 * @param placeholder 无任务时的说明
 * @returns 固定任务语法和固定位置的计划正文
 */
export function replaceImplementationTasks(
    text: string,
    tasks: readonly ImplementationTaskDraft[],
    placeholder: string | null,
): string {
    if ((tasks.length === 0) === (placeholder === null)) {
        throw new Error("Implementation Tasks requires tasks or one placeholder");
    }
    let body: string;
    if (placeholder !== null) {
        const normalized = placeholder.trim();
        if (normalized === "" || /[\r\n_]/.test(normalized)) {
            throw new Error("Implementation Tasks placeholder must be one non-empty plain line");
        }
        body = `_${normalized}_`;
    } else {
        body = tasks.map((task, index) => {
            if (!/^(P1|P2|P3)$/.test(task.priority)) {
                throw new Error(`Implementation Tasks row ${index + 1} has invalid priority`);
            }
            const component = taskLine(task.component, `Implementation Tasks row ${index + 1} component`);
            if (component.includes("—")) {
                throw new Error(`Implementation Tasks row ${index + 1} component cannot contain an em dash`);
            }
            const title = taskLine(task.title, `Implementation Tasks row ${index + 1} title`);
            const surfacedBy = taskLine(task.surfacedBy, `Implementation Tasks row ${index + 1} surfacedBy`);
            if (!isImplementationEffort(task.effortHuman)) {
                throw new Error(`Implementation Tasks row ${index + 1} has invalid human effort`);
            }
            if (!isImplementationEffort(task.effortCc)) {
                throw new Error(`Implementation Tasks row ${index + 1} has invalid Claude Code effort`);
            }
            const verify = taskLine(task.verify, `Implementation Tasks row ${index + 1} verify`);
            if (!Array.isArray(task.files) || task.files.length === 0) {
                throw new Error(`Implementation Tasks row ${index + 1} requires files`);
            }
            const files = task.files.map((file) => {
                const normalized = taskLine(file, `Implementation Tasks row ${index + 1} file`);
                if (normalized.includes(",")) {
                    throw new Error(`Implementation Tasks row ${index + 1} file cannot contain a comma`);
                }
                return normalized;
            });
            return [
                `- [${task.checked ? "x" : " "}] **T${index + 1} (${task.priority})** — ${component} — ${title}`,
                `  - Surfaced by: ${surfacedBy}`,
                `  - Human effort: ${task.effortHuman}`,
                `  - Claude Code effort: ${task.effortCc}`,
                `  - Files: ${files.join(", ")}`,
                `  - Verify: ${verify}`,
            ].join("\n");
        }).join("\n");
    }
    const without = removeSection(text, IMPLEMENTATION_TASKS_HEADING);
    return insertSectionBefore(without, IMPLEMENTATION_TASKS_HEADING, body);
}

/**
 * 移除指定节点，保留相邻节点的内容和换行
 * @param text 完整计划正文
 * @param heading 要移除的二级标题
 */
function removeSection(text: string, heading: string): string {
    const section = onlySection(secondLevelSections(text), heading);
    if (section === null) {
        return text;
    }
    const before = text.slice(0, section.start);
    return section.end === text.length ? before.replace(/\n\n$/, "\n") : before + text.slice(section.end);
}

/**
 * 在计划末尾追加一个二级段落
 *
 * @param text 完整的计划 Markdown
 * @param heading 要追加的完整二级标题
 * @param body 段落正文
 * @returns 追加段落后的计划文本
 */
function appendSection(text: string, heading: string, body: string): string {
    return `${text.replace(/\n$/, "")}\n\n${heading}${body ? `\n\n${body}` : ""}\n`;
}

/**
 * 在首个可用锚点前插入一个二级段落
 *
 * @param text 完整的计划 Markdown
 * @param heading 要插入的完整二级标题
 * @param body 段落正文
 * @returns 插入段落后的计划文本
 */
function insertSectionBefore(
    text: string,
    heading: (typeof PLAN_TAIL_HEADINGS)[number],
    body: string,
): string {
    const sections = secondLevelSections(text);
    const anchor = PLAN_TAIL_HEADINGS.slice(PLAN_TAIL_HEADINGS.indexOf(heading) + 1)
        .map((candidate) => sections.find((section) => section.heading === candidate))
        .find((section) => section !== undefined);
    if (anchor === undefined) {
        return appendSection(text, heading, body);
    }
    return `${text.slice(0, anchor.start)}${heading}${body ? `\n\n${body}` : ""}\n\n${text.slice(anchor.start)}`;
}

/**
 * 读取计划中的拟议 DESIGN.md 正文并解开专用围栏
 *
 * @param text 完整的计划 Markdown
 * @param sections 已定位的二级段落
 * @returns 拟议设计正文，不存在时返回空值
 */
export function extractProposedDesign(text: string, sections = secondLevelSections(text)): string | null {
    const body = sectionBody(text, PROPOSED_DESIGN_HEADING, sections);
    if (body === null) {
        return null;
    }
    const matched = /^(~{4,}|`{4,})markdown\s*\n([\s\S]*?)\n\1\s*$/.exec(body.trim());
    return matched ? `${matched[2]!.trimEnd()}\n` : body;
}

/**
 * 校验并替换计划中的拟议 DESIGN.md 段落
 *
 * @param text 完整的计划 Markdown
 * @param body 新的设计系统正文
 * @returns 写入专用围栏后的计划文本
 */
export function replaceProposedDesign(text: string, body: string): string {
    const content = body.trim();
    const without = removeSection(text, PROPOSED_DESIGN_HEADING);
    // 外层围栏要比设计正文里的波浪线围栏长，里面的标题才会留在提案中
    let length = 4;
    for (const marker of content.matchAll(/^ {0,3}(~{3,})/gm)) {
        length = Math.max(length, marker[1]!.length + 1);
    }
    const fence = "~".repeat(length);
    const fenced = `${fence}markdown\n${content}\n${fence}`;
    return insertSectionBefore(without, PROPOSED_DESIGN_HEADING, fenced);
}

/**
 * 读取计划中的已批准设计方向正文
 *
 * @param text 完整的计划 Markdown
 * @param sections 已定位的二级段落
 * @returns 已批准设计方向，不存在时返回空值
 */
export function extractApprovedDesignDirection(text: string, sections = secondLevelSections(text)): string | null {
    return sectionBody(text, APPROVED_DESIGN_DIRECTION_HEADING, sections);
}

/**
 * 校验并替换计划中的已批准设计方向
 *
 * @param text 完整的计划 Markdown
 * @param body 新的已批准设计方向正文
 * @returns 替换设计方向后的计划文本
 */
export function replaceApprovedDesignDirection(text: string, body: string): string {
    const content = semanticSectionBody(body, "Approved Design Direction").replace(/\n+$/, "");
    const without = removeSection(text, APPROVED_DESIGN_DIRECTION_HEADING);
    return insertSectionBefore(without, APPROVED_DESIGN_DIRECTION_HEADING, content);
}

/**
 * 校验批准设计稿的闭合语义输入
 * @param input 完整的批准设计稿输入
 * @returns 校验后的最终设计稿列表
 */
function parseApprovedMockupsInput(input: unknown): ApprovedMockup[] {
    if (
        input === null || typeof input !== "object" || Array.isArray(input)
        || Object.keys(input).length !== 1 || !Object.hasOwn(input, "mockups")
        || !Array.isArray((input as Record<string, unknown>)["mockups"])
    ) {
        throw new Error("Approved Mockups input must contain only a mockups array");
    }
    const fields = ["screen", "path", "direction", "notes"] as const;
    const screens = new Set<string>();
    return ((input as Record<string, unknown>)["mockups"] as unknown[]).map((entry, index) => {
        if (
            entry === null || typeof entry !== "object" || Array.isArray(entry)
            || Object.keys(entry).length !== fields.length
            || fields.some((field) => !Object.hasOwn(entry, field))
        ) {
            throw new Error(`Approved Mockups row ${index + 1} must contain exactly screen, path, direction, notes`);
        }
        const row = Object.fromEntries(fields.map((field) => {
            const value = (entry as Record<string, unknown>)[field];
            if (typeof value !== "string" || value.trim() === "" || /[\r\n\0]/.test(value)) {
                throw new Error(`Approved Mockups row ${index + 1} ${field} must be one non-empty line`);
            }
            return [field, value.trim()];
        })) as unknown as ApprovedMockup;
        if (!isVisualTarget(row.path)) {
            throw new Error(`Approved Mockups row ${index + 1} has an invalid visual target`);
        }
        const screen = row.screen.toLowerCase();
        if (screens.has(screen)) {
            throw new Error(`Approved Mockups contains duplicate screen: ${row.screen}`);
        }
        screens.add(screen);
        return row;
    });
}

/**
 * 将批准设计稿编码为固定四列表格
 * @param rows 已校验的批准设计稿列表
 * @returns 转义后的表格正文
 */
function approvedMockupTable(rows: readonly ApprovedMockup[]): string {
    return [
        ...APPROVED_MOCKUPS_TABLE_HEADER,
        ...rows.map((row) => {
            const cells = [row.screen, row.path, row.direction, row.notes]
                .map((value) => value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|"));
            return `| ${cells.join(" | ")} |`;
        }),
    ].join("\n");
}

/**
 * 从计划的四列表格严格读取批准设计稿
 * @param text 完整计划正文
 * @param sections 已定位的二级段落
 * @returns 批准设计稿列表，没有节点时返回空列表
 */
export function extractApprovedMockups(text: string, sections = secondLevelSections(text)): ApprovedMockup[] {
    const body = sectionBody(text, APPROVED_MOCKUPS_HEADING, sections);
    if (body === null) {
        return [];
    }
    const lines = body.trim().split("\n");
    if (
        lines.length < 3
        || lines[0] !== APPROVED_MOCKUPS_TABLE_HEADER[0]
        || lines[1] !== APPROVED_MOCKUPS_TABLE_HEADER[1]
    ) {
        throw new Error("Approved Mockups must start with the fixed four-column table");
    }
    const rows = lines.slice(2).map((line, index) => {
        const match = /^\| ((?:\\[\\|]|[^\\|])*) \| ((?:\\[\\|]|[^\\|])*) \| ((?:\\[\\|]|[^\\|])*) \| ((?:\\[\\|]|[^\\|])*) \|$/.exec(line);
        if (match === null) {
            throw new Error(`Approved Mockups row ${index + 1} must contain four escaped columns`);
        }
        const cells = match.slice(1).map((cell) => cell.replace(/\\([\\|])/g, "$1"));
        return {screen: cells[0]!, path: cells[1]!, direction: cells[2]!, notes: cells[3]!};
    });
    const mockups = parseApprovedMockupsInput({mockups: rows});
    if (approvedMockupTable(mockups) !== body.trim()) {
        throw new Error("Approved Mockups must use canonical Markdown table spacing and escaping");
    }
    return mockups;
}

/**
 * 用最终批准列表替换计划中的设计稿节点
 * @param text 完整计划正文
 * @param input 闭合的最终批准设计稿输入
 * @returns 保留其他节点和报告尾部的完整计划正文
 */
export function replaceApprovedMockups(text: string, input: unknown): string {
    const rows = parseApprovedMockupsInput(input);
    const without = removeSection(text, APPROVED_MOCKUPS_HEADING);
    if (rows.length === 0) {
        return without;
    }
    return insertSectionBefore(without, APPROVED_MOCKUPS_HEADING, approvedMockupTable(rows));
}

/**
 * 读取当前评审报告正文，不包含计划级标题
 *
 * @param text 完整的计划 Markdown
 * @returns 当前评审报告正文，不存在时返回空值
 */
export function extractReviewReport(text: string): string | null {
    return sectionBody(text, REVIEW_REPORT_HEADING);
}

/**
 * 替换计划末尾的评审报告
 * @param text 完整的计划 Markdown
 * @param body 新的评审报告正文
 * @returns 替换评审报告后的计划文本
 */
export function replaceReviewReport(text: string, body: string): string {
    if (body === "") {
        throw new Error("PARAX REVIEW REPORT cannot be empty");
    }
    const result = removeSection(text, REVIEW_REPORT_HEADING);
    return appendSection(result, REVIEW_REPORT_HEADING, semanticSectionBody(body, "PARAX REVIEW REPORT"));
}

/**
 * 校验固定章节的唯一性和相对顺序
 * @param sections 计划中的全部二级章节
 * @param headings 按规范顺序排列的固定标题
 * @returns 发现的结构问题
 */
function orderedSectionProblems(
    sections: readonly MarkdownSection[],
    headings: readonly string[],
): string[] {
    const problems: string[] = [];
    let previous: MarkdownSection | null = null;
    for (const heading of headings) {
        const matches = sections.filter((section) => section.heading === heading);
        if (matches.length > 1) {
            problems.push(`${heading.slice(3)} appears ${matches.length} times`);
        }
        const current = matches[0];
        if (current === undefined) {
            continue;
        }
        if (previous !== null && current.start < previous.start) {
            problems.push(`${heading.slice(3)} must follow ${previous.heading.slice(3)}`);
            continue;
        }
        previous = current;
    }
    return problems;
}

/**
 * 校验完整计划并提取快照字段
 * @param text 完整计划正文
 */
export function parsePlan(text: string) {
    if (!text.trim()) {
        throw new Error("Plan artifact cannot be empty");
    }
    if (
        text.includes("\0")
        || text.includes("\r")
        || !text.endsWith("\n")
        || text.endsWith("\n\n")
    ) {
        throw new Error("Plan artifact must use LF and exactly one final newline");
    }
    const problems: string[] = [];
    const sections = secondLevelSections(text);
    const planBase = extractPlanBase(text, sections);
    if (hasUnexpectedHeadings(text, sections.length + 1)) {
        problems.push("Plan body cannot contain a first- or second-level heading");
    }
    const knownHeadings = new Set<string>(PLAN_BODY_HEADINGS);
    for (const section of sections) {
        const body = text.slice(section.bodyStart, section.end);
        if (!knownHeadings.has(section.heading)) {
            problems.push(`unknown Plan section: ${section.heading}`);
        } else if (!body.trim() && (section.heading === REVIEW_REPORT_HEADING || /[^\n]/.test(body))) {
            problems.push(`${section.heading.slice(3)} cannot be empty`);
        }
    }
    problems.push(...orderedSectionProblems(sections, PLAN_BODY_HEADINGS));
    try {
        const fields = {
            planBase,
            failureModes: extractFailureModes(text, sections),
            engFailureModes: extractEngFailureModes(text, sections),
            implementationTasks: extractImplementationTasks(text, sections),
            approvedMockups: extractApprovedMockups(text, sections),
            proposedDesign: extractProposedDesign(text, sections),
            approvedDesignDirection: extractApprovedDesignDirection(text, sections),
        };
        if (fields.proposedDesign !== null) {
            parseDesignSystem(fields.proposedDesign);
        }
        if (problems.length === 0) {
            return fields;
        }
    } catch (error) {
        const message = (error as Error).message;
        if (!problems.includes(message)) {
            problems.push(message);
        }
    }
    throw new Error(problems.join("\n"));
}

// 需求字段和库列按固定章节顺序对应
const BASE_COLUMNS = [
    "problem_statement", "motivation", "constraints", "narrowest_wedge", "non_goals", "premises",
    "approaches_considered", "recommended_approach", "risks_and_drawbacks", "dependencies", "open_questions",
    "success_criteria", "distribution_plan", "next_steps",
] as const;

/**
 * 按项目和编号取正式方案，关联前件编号供正文展示
 * @param db 当前连接
 * @param projectId 项目主键
 * @param key 方案编号
 */
export function planRow(db: Database, projectId: string, key: string) {
    const row = db.query<PlanRow, [string, string]>(
        "SELECT * FROM parax_plans WHERE project_id = ? AND plan_key = ?",
    ).get(projectId, key);
    if (!row) {
        throw new Error(`UNREADABLE_PLAN: ${key}`);
    }
    const prior = row.supersedes_id && findProjectRowById<PlanRow>(db, "parax_plans", projectId, row.supersedes_id);
    return {...row, prior: prior ? prior.plan_key : null};
}

/**
 * 解析当前项目的正式方案引用
 * @param ref 方案引用
 * @param slug 当前项目代号
 */
export function projectPlanRef(ref: string, slug: string) {
    try {
        const plan = parsePlanRef(ref);
        return plan.slug === slug && PLAN_FILE_PATTERN.test(plan.planKey) ? plan : null;
    } catch {
        return null;
    }
}

/**
 * 读取 Git 命令输出
 * @param args Git 参数
 * @param cwd Git 工作目录
 * @returns 成功时的输出或失败时的空值
 */
export function planGitOutput(args: string[], cwd: string): string | null {
    try {
        return execFileSync("git", args, {
            cwd,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
    } catch {
        return null;
    }
}

/**
 * 读取当前仓库最上层目录
 * @returns 仓库最上层目录的规范路径
 */
export function repositoryRoot(): string {
    const root = planGitOutput(["rev-parse", "--show-toplevel"], process.cwd());
    if (!root) {
        throw new Error("PLAN: NOT_GIT_REPOSITORY");
    }
    return resolve(root);
}

/**
 * 获取当前规划项目代号
 */
export function projectSlug(): string {
    assertAbsoluteStateRoot();
    return deriveSlug(process.cwd(), false);
}

/**
 * 核对正式引用所属的当前项目
 * @param rawPlanPath 待选方案引用
 */
export function validateExistingPlanPath(rawPlanPath: string): string {
    repositoryRoot();
    const slug = projectSlug();
    if (!projectPlanRef(rawPlanPath, slug)) {
        throw new Error("PLAN: INVALID_PLAN_PATH");
    }
    return rawPlanPath;
}

/**
 * 按项目和源计划定位该计划的工作稿目录
 * @param planPath 正式计划路径
 */
export function revisionDirectory(planPath: string): string {
    return join(paraxStateRoot(), "tmp", "plan-revisions", basename(dirname(planPath)), basename(planPath));
}

/**
 * 核对工作稿所属的正式计划和文件名
 * @param stagedPath 工作稿的绝对路径
 * @param planPath 已校验的正式计划路径
 */
export function isPlanRevisionFor(stagedPath: string, planPath: string): boolean {
    return dirname(stagedPath) === revisionDirectory(planPath)
        && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.md$/.test(basename(stagedPath))
        && existsSync(stagedPath);
}

/**
 * 只读查找已登记项目的正式方案
 * @param root 状态根目录
 * @param slug 项目代号
 * @param key 方案编号
 */
export function readPlanRow(root: string, slug: string, key: string) {
    const row = withProjectRead(root, slug, (db, projectId) => planRow(db, projectId, key));
    if (!row) {
        throw new Error(`UNREADABLE_PLAN: ${formatPlanRef(slug, key)}`);
    }
    return row;
}

/**
 * 依正式段序重建正文并返回严格快照
 * @param slug 项目代号
 * @param row 方案及前件编号
 */
export function storedSnapshot(slug: string, row: ReturnType<typeof planRow>) {
    const planPath = formatPlanRef(slug, row.plan_key);
    try {
        const sections = Object.fromEntries(PLAN_BASE_SECTION_FIELDS.map(([field], i) => [field, row[BASE_COLUMNS[i]!]]));
        let body = replacePlanBase("", {
            title: row.title, supersedes: row.prior, restorePoint: row.restore_point_id,
            sections: sections as PlanBaseDraft["sections"], independentReviewEvidence: row.independent_review_evidence,
            reviewerConcerns: row.reviewer_concerns,
        });
        if (row.proposed_design !== null) {
            body = replaceProposedDesign(body, row.proposed_design);
        }
        if (row.approved_design_direction !== null) {
            body = replaceApprovedDesignDirection(body, row.approved_design_direction);
        }
        if (row.approved_mockups_json !== null) {
            body = replaceApprovedMockups(body, {mockups: JSON.parse(row.approved_mockups_json)});
        }
        if (row.failure_modes_json !== null) {
            body = replaceFailureModes(body, JSON.parse(row.failure_modes_json));
        }
        if (row.eng_failure_modes_json !== null) {
            body = replaceEngFailureModes(body, JSON.parse(row.eng_failure_modes_json));
        }
        if (row.implementation_tasks_json !== null) {
            body = replaceImplementationTasks(body, JSON.parse(row.implementation_tasks_json), row.implementation_tasks_placeholder);
        }
        if (row.review_report !== null) {
            body = replaceReviewReport(body, row.review_report);
        }
        return {planPath, body, ...parsePlan(body)};
    } catch (error) {
        throw new Error(`INVALID_PLAN_ARTIFACT: ${planPath}: ${(error as Error).message}`);
    }
}

/**
 * 读取指定状态根下的正式方案
 * @param root 状态根目录
 * @param ref 正式引用
 */
export function readStoredPlan(root: string, ref: string) {
    const {slug, planKey} = parsePlanRef(ref);
    return storedSnapshot(slug, readPlanRow(root, slug, planKey));
}

/**
 * 读取并解析当前项目中的规范计划
 * @param rawPlanPath 规范计划路径
 * @returns 固定字段顺序的计划快照
 */
export function snapshotDurablePlan(rawPlanPath: string) {
    return readStoredPlan(paraxStateRoot(), validateExistingPlanPath(rawPlanPath));
}

/**
 * 写入整份方案，修订沿用原主键和创建信息
 * @param db 当前连接
 * @param projectId 项目主键
 * @param userId 当前用户
 * @param plan 已校验的方案正文、解析字段和关联主键
 */
export function storePlan(db: Database, projectId: string, userId: string, plan: {
    key: string;
    branch: string;
    body: string;
    fields: ReturnType<typeof parsePlan>;
    supersedesId: string | null;
    id?: string;
}): void {
    const {key, branch, body, fields, supersedesId, id} = plan;
    const base = fields.planBase;
    const now = utcNow();
    const data = {
        updated_by: userId, updated_at: now, title: base.title, supersedes_id: supersedesId, restore_point_id: base.restorePoint,
        ...Object.fromEntries(PLAN_BASE_SECTION_FIELDS.map(([field], i) => [BASE_COLUMNS[i], base.sections[field]])),
        independent_review_evidence: base.independentReviewEvidence, reviewer_concerns: base.reviewerConcerns,
        proposed_design: fields.proposedDesign, approved_design_direction: fields.approvedDesignDirection,
        approved_mockups_json: fields.approvedMockups.length ? JSON.stringify(fields.approvedMockups) : null,
        failure_modes_json: fields.failureModes && JSON.stringify(fields.failureModes),
        eng_failure_modes_json: fields.engFailureModes && JSON.stringify(fields.engFailureModes),
        implementation_tasks_json: fields.implementationTasks && JSON.stringify(fields.implementationTasks.tasks),
        implementation_tasks_placeholder: fields.implementationTasks?.placeholder ?? null, review_report: extractReviewReport(body),
    };
    const row = id ? {...data, id, project_id: projectId} : {
        ...newAuditFields(userId, now), project_id: projectId, plan_key: key, branch, ...data,
    };
    const columns = Object.keys(row);
    const sql = id
        ? `UPDATE parax_plans SET ${Object.keys(data).map((name) => `${name} = ?`).join(", ")} WHERE id = ? AND project_id = ?`
        : `INSERT INTO parax_plans (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
    if (db.run(sql, Object.values(row) as (string | null)[]).changes) {
        refreshFts(db, {project_id: projectId, source_table: "parax_plans", source_id: row.id, title: base.title, content: body, tags: branch});
    }
}

/**
 * 一次解析一组获批图的本地路径
 * @param root 状态根目录
 * @param slug 项目代号
 * @param targets 方案中的视觉标记
 */
export function mockupPaths(root: string, slug: string, targets: string[]): string[] {
    const ids = targets.filter((target) => !isAbsolute(target));
    if (!ids.length) {
        return targets;
    }
    const rows = withProjectRead(root, slug, (db, projectId) => db.query<Pick<AssetRow, "id" | "rel_path">, string[]>(`
        SELECT id, rel_path FROM parax_assets WHERE project_id = ?
        AND id IN (SELECT value FROM json_each(?))`).all(projectId, JSON.stringify(ids))) ?? [];
    const paths = new Map(rows.map((row) => [row.id, row.rel_path]));
    const dir = projectStateDir(root, slug);
    return targets.map((target) => isAbsolute(target) ? target : join(dir, paths.get(target) ?? target));
}

/**
 * 校验工作稿属于当前项目及指定的源计划
 * @param rawPath 工作稿路径
 * @param source 已选中的正式计划路径
 */
export function validateStagedPlanPath(rawPath: string, source?: string): string {
    const path = resolve(rawPath);
    const name = basename(dirname(path));
    if (!PLAN_FILE_PATTERN.test(name) || !isPlanRevisionFor(path, source ?? formatPlanRef(projectSlug(), name))) {
        throw new Error("PLAN: INVALID_STAGED_PLAN_PATH");
    }
    return path;
}

/**
 * 校验计划正文并为命令错误标出产物类型
 * @param body 完整计划正文
 */
export function validatedFields(body: string) {
    try {
        return parsePlan(body);
    } catch (error) {
        throw new Error((error as Error).message.split("\n").map((problem) => `INVALID_PLAN_ARTIFACT: ${problem}`).join("\n"));
    }
}

/**
 * 在锁内校验并原子改写完整计划
 * @param planPath 计划文件路径
 * @param replace 计划替换函数
 */
export function rewritePlan(
    planPath: string,
    replace: (plan: string) => string,
): void {
    withFileLock(planPath, "parax plan artifact", () => {
        const plan = readPlanFile(planPath, "PLAN");
        validatedFields(plan);
        const next = replace(plan);
        validatedFields(next);
        writeFileAtomic(planPath, next, lstatSync(planPath).mode & 0o777);
    });
}
