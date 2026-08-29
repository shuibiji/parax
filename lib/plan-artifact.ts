/**
 * @fileoverview 读取并改写同一份计划产物里的生成段落
 */

// 规范计划文件名及其时间戳
export const PLAN_FILE_PATTERN = /^.+-plan-(\d{8}-\d{6})\.md$/;
// 计划评审报告的固定二级标题
export const REVIEW_REPORT_HEADING = "## PARAX REVIEW REPORT";
// 计划 CASE 报告的固定二级标题
export const CASE_REPORT_HEADING = "## PARAX CASE REPORT";
// 已批准设计稿的固定二级标题
export const APPROVED_MOCKUPS_HEADING = "## Approved Mockups";
// 拟议设计系统的固定二级标题
export const PROPOSED_DESIGN_HEADING = "## Proposed DESIGN.md";
// 已批准设计方向的固定二级标题
export const APPROVED_DESIGN_DIRECTION_HEADING = "## Approved Design Direction";
// 设计评审运行标记的固定名称
export const DESIGN_REVIEW_RUN_MARKER = "parax-design-review-run";
// 失败模式的固定二级标题
export const FAILURE_MODES_HEADING = "## Failure Modes";
// 实施任务的固定二级标题
export const IMPLEMENTATION_TASKS_HEADING = "## Implementation Tasks";
// 决策审计记录的固定二级标题
export const DECISION_AUDIT_TRAIL_HEADING = "## Decision Audit Trail";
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
    ["recommendedApproach", "## Recommended Approach"],
    ["risksAndDrawbacks", "## Risks & Drawbacks"],
    ["dependencies", "## Dependencies"],
    ["openQuestions", "## Open Questions"],
] as const;
// 计划门禁类型及固定标题
export const PLAN_GATE_TYPES = [
    ["reframe", "## Gate — Reframe"],
    ["riskAccepted", "## Gate — Risk Accepted"],
    ["unverified", "## Unverified — Gate Not Run"],
] as const;
// 计划正文固定章节的规范顺序
const PLAN_BODY_HEADINGS = [
    ...PLAN_BASE_SECTION_FIELDS.map(([, heading]) => heading),
    INDEPENDENT_REVIEW_EVIDENCE_HEADING,
    PROPOSED_DESIGN_HEADING,
    APPROVED_DESIGN_DIRECTION_HEADING,
    APPROVED_MOCKUPS_HEADING,
    FAILURE_MODES_HEADING,
    IMPLEMENTATION_TASKS_HEADING,
    DECISION_AUDIT_TRAIL_HEADING,
] as const;
// 计划门禁结果的固定章节
const PLAN_GATE_HEADINGS = PLAN_GATE_TYPES.map(([, heading]) => heading);
// 条件生成且不得重复的计划章节
const PLAN_SINGLETON_HEADINGS = [
    INDEPENDENT_REVIEW_EVIDENCE_HEADING,
] as const;

// 计划中记录的一行已批准设计稿
export interface ApprovedMockup {
    screen: string;
    path: string;
    runId: string;
    direction: string;
    notes: string;
}

// 计划当前绑定的设计评审证据
export interface DesignEvidence {
    designReviewRunId: string | null;
    approvedMockups: ApprovedMockup[];
}

// 失败模式节点中的一行
export interface FailureMode {
    codePath: string;
    failure: string;
    rescued: "yes" | "no" | "partial";
    rescueAction: string;
    userSees: string;
    test: string;
}

// 实施任务节点中的一条任务
export interface ImplementationTask {
    id: string;
    checked: boolean;
    priority: "P1" | "P2" | "P3";
    component: string;
    title: string;
    surfacedBy: string;
    files: string[];
    verify: string;
}

// 由模型提供且由写入器补充编号的实施任务
export type ImplementationTaskDraft = Omit<ImplementationTask, "id">;

// 由模型提供且由写入器补充序号的决策审计记录
export type DecisionAuditDraft = Omit<DecisionAuditRow, "index">;

// 实施任务节点的解析结果
export interface ImplementationTasks {
    tasks: ImplementationTask[];
    placeholder: string | null;
}

// 决策审计节点中的一行
export interface DecisionAuditRow {
    index: number;
    phase: string;
    decision: string;
    classification: string;
    principle: string;
    rationale: string;
}

// 计划正文语义字段
export type PlanBaseSectionField = (typeof PLAN_BASE_SECTION_FIELDS)[number][0];
// 计划门禁类型
export type PlanGateType = (typeof PLAN_GATE_TYPES)[number][0];

// 计划门禁语义数据
export interface PlanGateDraft {
    type: PlanGateType;
    body: string;
}

// 由模型提供且由写入器渲染的计划基础正文
export interface PlanBaseDraft {
    continues: string | null;
    restorePoint: string | null;
    gate: PlanGateDraft | null;
    sections: Record<PlanBaseSectionField, string | null>;
    independentReviewEvidence: string | null;
}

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
    let fence: {char: string; len: number} | null = null;
    let start = 0;
    while (start <= text.length) {
        const newline = text.indexOf("\n", start);
        const lineEnd = newline < 0 ? text.length : newline;
        const raw = text.slice(start, lineEnd);
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker !== null) {
            const markerCharacter = marker[1]![0]!;
            const markerLength = marker[1]!.length;
            if (fence === null) {
                fence = {char: markerCharacter, len: markerLength};
            } else if (
                markerCharacter === fence.char
                && markerLength >= fence.len
                && marker[2]!.trim() === ""
            ) {
                fence = null;
            }
        } else if (
            fence === null
            && /^ {0,3}##(?:[ \t]|$)/.test(line)
            && !/^ {0,3}###(?:[ \t]|$)/.test(line)
        ) {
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
    return found.map((section, index) => ({
        ...section,
        end: found[index + 1]?.start ?? text.length,
    }));
}

/**
 * 查找计划中具有指定标题的全部二级段落
 *
 * @param text 完整的计划 Markdown
 * @param heading 要匹配的完整二级标题
 * @returns 所有匹配段落的位置范围
 */
function namedSections(text: string, heading: string): MarkdownSection[] {
    return secondLevelSections(text).filter((section) => section.heading === heading);
}

/**
 * 获取指定标题的唯一段落并拒绝重复项
 *
 * @param text 完整的计划 Markdown
 * @param heading 要匹配的完整二级标题
 * @returns 唯一匹配段落，不存在时返回空值
 */
function onlySection(text: string, heading: string): MarkdownSection | null {
    const sections = namedSections(text, heading);
    if (sections.length > 1) {
        throw new Error(`${heading.slice(3)} appears ${sections.length} times`);
    }
    return sections[0] ?? null;
}

/**
 * 读取指定二级段落的规范化正文
 *
 * @param text 完整的计划 Markdown
 * @param heading 要读取的完整二级标题
 * @returns 保留末尾换行的正文，不存在时返回空值
 */
function sectionBody(text: string, heading: string): string | null {
    const section = onlySection(text, heading);
    if (section === null) {
        return null;
    }
    const body = text.slice(section.bodyStart, section.end).trim();
    return body === "" ? "" : `${body}\n`;
}

/**
 * 读取计划标题前缀中的固定元数据
 * @param text 完整计划正文
 * @param sections 已定位的二级节点
 * @returns 关联计划和恢复点
 */
function planPrefixMetadata(
    text: string,
    sections: readonly MarkdownSection[],
): {continues: string | null; restorePoint: string | null} {
    const prefix = text.slice(0, sections[0]?.start ?? text.length).trimEnd();
    const blocks = prefix.split("\n\n");
    if (blocks.shift() !== "# Plan") {
        throw new Error("Plan artifact must start with the fixed # Plan heading");
    }
    let continues: string | null = null;
    let restorePoint: string | null = null;
    for (const block of blocks) {
        const lineage = /^> Continues: ([^/\\\r\n]+)$/.exec(block);
        if (lineage !== null && continues === null && restorePoint === null) {
            if (!PLAN_FILE_PATTERN.test(lineage[1]!)) {
                throw new Error("Plan Continues metadata must name one canonical Plan filename");
            }
            continues = lineage[1]!;
            continue;
        }
        const restore = /^<!-- \/autoplan restore point: ([^\r\n]+) -->$/.exec(block);
        if (restore !== null && restorePoint === null) {
            restorePoint = restore[1]!;
            continue;
        }
        throw new Error("Plan artifact contains invalid or reordered title metadata");
    }
    return {continues, restorePoint};
}

/**
 * 读取 TypeScript 所有的计划基础正文
 * @param text 完整计划正文
 * @returns 关联元数据、门禁和十个可选正文节点
 */
export function extractPlanBase(text: string): PlanBaseDraft {
    const sections = secondLevelSections(text);
    const metadata = planPrefixMetadata(text, sections);
    const gates = PLAN_GATE_TYPES.flatMap(([type, heading]) => {
        const body = sectionBody(text, heading);
        return body === null ? [] : [{type, body: body.trimEnd()}];
    });
    if (gates.length > 1) {
        throw new Error("Plan artifact may contain only one gate outcome");
    }
    const baseSections = Object.fromEntries(PLAN_BASE_SECTION_FIELDS.map(([field, heading]) => {
        const body = sectionBody(text, heading);
        return [field, body === null ? null : body.trimEnd()];
    })) as Record<PlanBaseSectionField, string | null>;
    const independent = sectionBody(text, INDEPENDENT_REVIEW_EVIDENCE_HEADING);
    return {
        ...metadata,
        gate: gates[0] ?? null,
        sections: baseSections,
        independentReviewEvidence: independent === null ? null : independent.trimEnd(),
    };
}

/**
 * 校验模型提供的节点正文不会接管固定二级结构
 * @param value 节点语义正文
 * @param label 字段名称
 * @returns 去除两端空白的正文
 */
function semanticSectionBody(value: string, label: string): string {
    const body = value.trim();
    if (body === "" || body.includes("\0") || body.includes("\r")) {
        throw new Error(`${label} must be non-empty LF-only Markdown`);
    }
    if (secondLevelSections(`${body}\n`).length > 0 || /^#(?:[ \t]|$)/m.test(body)) {
        throw new Error(`${label} cannot contain a first- or second-level heading`);
    }
    return body;
}

/**
 * 用结构化语义数据替换计划基础正文并保留机器尾部
 * @param text 完整计划正文
 * @param draft 关联元数据、门禁和十个可选正文节点
 * @returns 固定标题和固定顺序的完整计划正文
 */
export function replacePlanBase(text: string, draft: PlanBaseDraft): string {
    const blocks = ["# Plan"];
    if (draft.continues !== null) {
        if (!PLAN_FILE_PATTERN.test(draft.continues) || /[/\\]/.test(draft.continues)) {
            throw new Error("Plan continues must be one canonical Plan filename");
        }
        blocks.push(`> Continues: ${draft.continues}`);
    }
    if (draft.restorePoint !== null) {
        const restorePoint = draft.restorePoint.trim();
        if (restorePoint === "" || /[\r\n]|-->/.test(restorePoint)) {
            throw new Error("Plan restorePoint must be one non-empty line");
        }
        blocks.push(`<!-- /autoplan restore point: ${restorePoint} -->`);
    }
    if (draft.gate !== null) {
        const gate = PLAN_GATE_TYPES.find(([type]) => type === draft.gate!.type);
        if (gate === undefined) {
            throw new Error("Plan gate has invalid type");
        }
        blocks.push(`${gate[1]}\n\n${semanticSectionBody(draft.gate.body, "Plan gate body")}`);
    }
    for (const [field, heading] of PLAN_BASE_SECTION_FIELDS) {
        const body = draft.sections[field];
        if (body !== null) {
            blocks.push(`${heading}\n\n${semanticSectionBody(body, `Plan ${field}`)}`);
        }
    }
    if (draft.independentReviewEvidence !== null) {
        blocks.push(
            `${INDEPENDENT_REVIEW_EVIDENCE_HEADING}\n\n${semanticSectionBody(
                draft.independentReviewEvidence,
                "Plan independentReviewEvidence",
            )}`,
        );
    }

    const sections = secondLevelSections(text);
    const tailHeadings = new Set([
        PROPOSED_DESIGN_HEADING,
        APPROVED_DESIGN_DIRECTION_HEADING,
        APPROVED_MOCKUPS_HEADING,
        FAILURE_MODES_HEADING,
        IMPLEMENTATION_TASKS_HEADING,
        DECISION_AUDIT_TRAIL_HEADING,
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
    const tailStart = sections.find((section) => tailHeadings.has(section.heading));
    if (tailStart !== undefined) {
        blocks.push(text.slice(tailStart.start).trim());
    }
    return `${blocks.join("\n\n")}\n`;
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
 * 解析失败模式节点的固定六列表格
 * @param text 完整计划正文
 * @returns 失败模式记录，不存在节点时返回空值
 */
export function extractFailureModes(text: string): FailureMode[] | null {
    const body = sectionBody(text, FAILURE_MODES_HEADING);
    if (body === null) {
        return null;
    }
    const lines = body.trim().split("\n");
    if (
        lines.length < 3
        || lines[0] !== "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? |"
        || lines[1] !== "|-----------|-------------------|----------|---------------|-----------|-------|"
    ) {
        throw new Error("Failure Modes must start with the fixed six-column table");
    }
    return lines.slice(2).map((line) => {
        const cells = tableCells(line, 6, "Failure Modes");
        if (!/^(yes|no|partial)$/.test(cells[2]!)) {
            throw new Error("Failure Modes RESCUED? must be yes, no, or partial");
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
        };
    });
}

/**
 * 解析实施任务节点的固定任务语法
 * @param text 完整计划正文
 * @returns 实施任务和可选空任务说明，不存在节点时返回空值
 */
export function extractImplementationTasks(text: string): ImplementationTasks | null {
    const body = sectionBody(text, IMPLEMENTATION_TASKS_HEADING);
    if (body === null) {
        return null;
    }
    const content = body.trim();
    if (/^_[^\r\n]+_$/.test(content)) {
        return {tasks: [], placeholder: content.slice(1, -1)};
    }
    const lines = content.split("\n");
    const taskStart = lines.findIndex((line) => line.startsWith("- ["));
    if (taskStart < 0) {
        throw new Error(
            "Implementation Tasks must contain task records or one italic placeholder",
        );
    }
    const prefix = lines.slice(0, taskStart).filter((line) => line !== "");
    const normalizedPrefix = prefix.join(" ");
    if (
        prefix.length > 0
        && !normalizedPrefix.startsWith("Synthesized from this review's findings.")
        && !(prefix.length === 1 && prefix[0]!.startsWith("**Scope:** "))
    ) {
        throw new Error("Implementation Tasks contains an unknown preamble");
    }
    const taskLines = lines.slice(taskStart);
    if (taskLines.some((line) => line === "") || taskLines.length % 4 !== 0) {
        throw new Error("Implementation Tasks records must use exactly four lines");
    }
    const tasks: ImplementationTask[] = [];
    for (let offset = 0; offset < taskLines.length; offset += 4) {
        const heading = /^- \[([ x])\] \*\*(T([1-9]\d*) \((P[123])\))\*\* — ([^—\n]+) — (.+)$/
            .exec(taskLines[offset]!);
        const surfaced = /^  - Surfaced by: (.+)$/.exec(taskLines[offset + 1]!);
        const files = /^  - Files: (.+)$/.exec(taskLines[offset + 2]!);
        const verify = /^  - Verify: (.+)$/.exec(taskLines[offset + 3]!);
        if (!heading || !surfaced || !files || !verify) {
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
        const verifyText = verify[1]!.trim();
        if (
            taskLines[offset] !== `- [${checked ? "x" : " "}] **${id} (${priority})** — ${component} — ${title}`
            || taskLines[offset + 1] !== `  - Surfaced by: ${surfacedBy}`
            || taskLines[offset + 2] !== `  - Files: ${fileList.join(", ")}`
            || taskLines[offset + 3] !== `  - Verify: ${verifyText}`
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
            files: fileList,
            verify: verifyText,
        });
    }
    return {tasks, placeholder: null};
}

/**
 * 解析决策审计节点的固定六列表格
 * @param text 完整计划正文
 * @returns 决策审计记录，不存在节点时返回空值
 */
export function extractDecisionAuditTrail(text: string): DecisionAuditRow[] | null {
    const body = sectionBody(text, DECISION_AUDIT_TRAIL_HEADING);
    if (body === null) {
        return null;
    }
    const lines = body.trim().split("\n");
    if (
        lines.length < 3
        || lines[0] !== "| # | Phase | Decision | Classification | Principle | Rationale |"
        || lines[1] !== "|---|-------|----------|----------------|-----------|-----------|"
    ) {
        throw new Error("Decision Audit Trail must start with the fixed six-column table");
    }
    return lines.slice(2).map((line, index) => {
        const cells = tableCells(line, 6, "Decision Audit Trail");
        const rowIndex = Number(cells[0]);
        if (!Number.isInteger(rowIndex) || rowIndex !== index + 1) {
            throw new Error("Decision Audit Trail indexes must be sequential from 1");
        }
        if (line !== `| ${cells.join(" | ")} |`) {
            throw new Error("Decision Audit Trail rows must use canonical Markdown table spacing");
        }
        return {
            index: rowIndex,
            phase: cells[1]!,
            decision: cells[2]!,
            classification: cells[3]!,
            principle: cells[4]!,
            rationale: cells[5]!,
        };
    });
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
 * @param rows 失败模式记录
 * @returns 固定表头和固定位置的计划正文
 */
export function replaceFailureModes(
    text: string,
    rows: readonly FailureMode[],
): string {
    if (rows.length === 0) {
        throw new Error("Failure Modes requires at least one record");
    }
    const body = [
        "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? |",
        "|-----------|-------------------|----------|---------------|-----------|-------|",
        ...rows.map((row, index) => {
            const values = [
                row.codePath,
                row.failure,
                row.rescued,
                row.rescueAction,
                row.userSees,
                row.test,
            ].map((value, column) => markdownCell(value, `Failure Modes row ${index + 1} column ${column + 1}`));
            return `| ${values.join(" | ")} |`;
        }),
    ].join("\n");
    const without = removeSections(text, new Set([FAILURE_MODES_HEADING]));
    return insertSectionBefore(without, FAILURE_MODES_HEADING, body, [
        IMPLEMENTATION_TASKS_HEADING,
        DECISION_AUDIT_TRAIL_HEADING,
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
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
            const component = markdownCell(task.component, `Implementation Tasks row ${index + 1} component`);
            if (component.includes("—")) {
                throw new Error(`Implementation Tasks row ${index + 1} component cannot contain an em dash`);
            }
            const title = markdownCell(task.title, `Implementation Tasks row ${index + 1} title`);
            const surfacedBy = markdownCell(task.surfacedBy, `Implementation Tasks row ${index + 1} surfacedBy`);
            const verify = markdownCell(task.verify, `Implementation Tasks row ${index + 1} verify`);
            if (!Array.isArray(task.files) || task.files.length === 0) {
                throw new Error(`Implementation Tasks row ${index + 1} requires files`);
            }
            const files = task.files.map((file) => {
                const normalized = markdownCell(
                    file,
                    `Implementation Tasks row ${index + 1} file`,
                );
                if (normalized.includes(",")) {
                    throw new Error(`Implementation Tasks row ${index + 1} file cannot contain a comma`);
                }
                return normalized;
            });
            return [
                `- [${task.checked ? "x" : " "}] **T${index + 1} (${task.priority})** — ${component} — ${title}`,
                `  - Surfaced by: ${surfacedBy}`,
                `  - Files: ${files.join(", ")}`,
                `  - Verify: ${verify}`,
            ].join("\n");
        }).join("\n");
    }
    const without = removeSections(text, new Set([IMPLEMENTATION_TASKS_HEADING]));
    return insertSectionBefore(without, IMPLEMENTATION_TASKS_HEADING, body, [
        DECISION_AUDIT_TRAIL_HEADING,
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
}

/**
 * 合并聚合任务并在空结果时保留现有有效节点
 * @param text 完整计划正文
 * @param tasks 聚合得到的任务
 * @param placeholder 无任务时的说明
 * @returns 合并后的计划正文
 */
export function mergeImplementationTasks(
    text: string,
    tasks: readonly ImplementationTaskDraft[],
    placeholder: string | null,
): string {
    const rendered = replaceImplementationTasks(text, tasks, placeholder);
    if (tasks.length === 0 && extractImplementationTasks(text) !== null) {
        return text;
    }
    return rendered;
}

/**
 * 追加一条结构化决策审计记录
 * @param text 完整计划正文
 * @param draft 不含序号的决策记录
 * @returns 固定表头和连续序号的计划正文
 */
export function appendDecisionAuditRow(
    text: string,
    draft: DecisionAuditDraft,
): string {
    const existing = extractDecisionAuditTrail(text) ?? [];
    const row: DecisionAuditRow = {
        index: existing.length + 1,
        phase: markdownCell(draft.phase, "Decision Audit Trail phase"),
        decision: markdownCell(draft.decision, "Decision Audit Trail decision"),
        classification: markdownCell(draft.classification, "Decision Audit Trail classification"),
        principle: markdownCell(draft.principle, "Decision Audit Trail principle"),
        rationale: markdownCell(draft.rationale, "Decision Audit Trail rationale"),
    };
    if (existing.some((entry) => (
        entry.phase === row.phase
        && entry.decision === row.decision
        && entry.classification === row.classification
        && entry.principle === row.principle
        && entry.rationale === row.rationale
    ))) {
        return text;
    }
    const rows = [...existing, row];
    const body = [
        "| # | Phase | Decision | Classification | Principle | Rationale |",
        "|---|-------|----------|----------------|-----------|-----------|",
        ...rows.map((entry) => (
            `| ${entry.index} | ${entry.phase} | ${entry.decision} | ${entry.classification} | ${entry.principle} | ${entry.rationale} |`
        )),
    ].join("\n");
    const without = removeSections(text, new Set([DECISION_AUDIT_TRAIL_HEADING]));
    return insertSectionBefore(without, DECISION_AUDIT_TRAIL_HEADING, body, [
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
}

/**
 * 从计划中移除指定标题的全部二级段落
 *
 * @param text 完整的计划 Markdown
 * @param headings 要移除的完整二级标题集合
 * @returns 移除目标段落后的计划文本
 */
function removeSections(text: string, headings: ReadonlySet<string>): string {
    const ranges = secondLevelSections(text)
        .filter((section) => headings.has(section.heading))
        .sort((left, right) => right.start - left.start);
    let result = text;
    for (const range of ranges) {
        result = `${result.slice(0, range.start).trimEnd()}\n${result.slice(range.end).trimStart()}`;
    }
    return result.trimEnd();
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
    const content = body.trim();
    return `${text.trimEnd()}\n\n${heading}${content === "" ? "" : `\n\n${content}`}\n`;
}

/**
 * 在首个可用锚点前插入一个二级段落
 *
 * @param text 完整的计划 Markdown
 * @param heading 要插入的完整二级标题
 * @param body 段落正文
 * @param anchors 按优先级排列的后继标题
 * @returns 插入段落后的计划文本
 */
function insertSectionBefore(
    text: string,
    heading: string,
    body: string,
    anchors: readonly string[],
): string {
    const sections = secondLevelSections(text);
    const anchor = anchors
        .map((candidate) => sections.find((section) => section.heading === candidate))
        .find((section) => section !== undefined);
    if (anchor === undefined) {
        return appendSection(text, heading, body);
    }
    const before = text.slice(0, anchor.start).trimEnd();
    const after = text.slice(anchor.start).trimStart();
    const content = body.trim();
    return `${before}\n\n${heading}${content === "" ? "" : `\n\n${content}`}\n\n${after.trimEnd()}\n`;
}

/**
 * 在首个可用锚点前插入一段完整 Markdown 块
 *
 * @param text 完整的计划 Markdown
 * @param block 要插入的 Markdown 块
 * @param anchors 按优先级排列的后继标题
 * @returns 插入块后的计划文本
 */
function insertBlockBefore(
    text: string,
    block: string,
    anchors: readonly string[],
): string {
    const sections = secondLevelSections(text);
    const anchor = anchors
        .map((candidate) => sections.find((section) => section.heading === candidate))
        .find((section) => section !== undefined);
    if (anchor === undefined) {
        return `${text.trimEnd()}\n\n${block.trim()}\n`;
    }
    return `${text.slice(0, anchor.start).trimEnd()}\n\n${block.trim()}\n\n${text.slice(anchor.start).trimStart().trimEnd()}\n`;
}

/**
 * 读取计划中的拟议 DESIGN.md 正文并解开专用围栏
 *
 * @param text 完整的计划 Markdown
 * @returns 拟议设计正文，不存在时返回空值
 */
export function extractProposedDesign(text: string): string | null {
    const body = sectionBody(text, PROPOSED_DESIGN_HEADING);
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
    if (!/^# Design System — .+/m.test(content)) {
        throw new Error("Proposed DESIGN.md must contain a Design System title");
    }
    const without = removeSections(text, new Set([PROPOSED_DESIGN_HEADING]));
    const fenced = `~~~~markdown\n${content}\n~~~~`;
    return insertSectionBefore(without, PROPOSED_DESIGN_HEADING, fenced, [
        APPROVED_DESIGN_DIRECTION_HEADING,
        "## Implementation Tasks",
        "## Decision Audit Trail",
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
}

/**
 * 读取计划中的已批准设计方向正文
 *
 * @param text 完整的计划 Markdown
 * @returns 已批准设计方向，不存在时返回空值
 */
export function extractApprovedDesignDirection(text: string): string | null {
    return sectionBody(text, APPROVED_DESIGN_DIRECTION_HEADING);
}

/**
 * 校验并替换计划中的已批准设计方向
 *
 * @param text 完整的计划 Markdown
 * @param body 新的已批准设计方向正文
 * @returns 替换设计方向后的计划文本
 */
export function replaceApprovedDesignDirection(text: string, body: string): string {
    const content = body.trim();
    if (!content) {
        throw new Error("Approved Design Direction cannot be empty");
    }
    const without = removeSections(text, new Set([APPROVED_DESIGN_DIRECTION_HEADING]));
    return insertSectionBefore(without, APPROVED_DESIGN_DIRECTION_HEADING, content, [
        "## Implementation Tasks",
        "## Decision Audit Trail",
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
}

// 设计评审运行标记在原文中的位置
interface DesignRunMarker {
    id: string;
    start: number;
    end: number;
}

/**
 * 忽略代码围栏并定位计划中的设计评审运行标记
 *
 * @param text 完整的计划 Markdown
 * @returns 按原文顺序排列的设计运行标记
 */
function designRunMarkers(text: string): DesignRunMarker[] {
    const markers: DesignRunMarker[] = [];
    let fence: {char: string; len: number} | null = null;
    let start = 0;
    while (start <= text.length) {
        const newline = text.indexOf("\n", start);
        const lineEnd = newline < 0 ? text.length : newline;
        const raw = text.slice(start, lineEnd).replace(/\r$/, "");
        const fenceMarker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(raw);
        if (fenceMarker !== null) {
            const markerCharacter = fenceMarker[1]![0]!;
            const markerLength = fenceMarker[1]!.length;
            if (fence === null) {
                fence = {char: markerCharacter, len: markerLength};
            } else if (
                markerCharacter === fence.char
                && markerLength >= fence.len
                && fenceMarker[2]!.trim() === ""
            ) {
                fence = null;
            }
        } else if (fence === null) {
            const matched = /^<!-- parax-design-review-run: ([A-Za-z0-9][A-Za-z0-9._-]{0,127}) -->$/
                .exec(raw);
            if (matched !== null) {
                markers.push({
                    id: matched[1]!,
                    start,
                    end: newline < 0 ? text.length : newline + 1,
                });
            }
        }
        if (newline < 0) {
            break;
        }
        start = newline + 1;
    }
    return markers;
}

/**
 * 从计划中移除全部设计评审运行标记
 *
 * @param text 完整的计划 Markdown
 * @returns 移除标记后的计划文本
 */
function removeDesignRunMarkers(text: string): string {
    let result = text;
    for (const marker of designRunMarkers(text).sort((left, right) => right.start - left.start)) {
        result = `${result.slice(0, marker.start)}${result.slice(marker.end)}`;
    }
    return result.trimEnd();
}

/**
 * 解析并校验已批准设计稿的五列表格
 *
 * @param body 已批准设计稿段落正文
 * @returns 表格中的设计稿记录
 */
function parseApprovedMockups(body: string): ApprovedMockup[] {
    const lines = body.split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => (
            line !== ""
            && !line.startsWith(`<!-- ${DESIGN_REVIEW_RUN_MARKER}:`)
        ));
    if (lines.length === 0) {
        return [];
    }
    if (
        lines.length < 2
        || lines[0] !== "| Screen/Section | Mockup Path | Run ID | Direction | Notes |"
        || !/^\|(?:\s*:?-+:?\s*\|){5}$/.test(lines[1]!)
    ) {
        throw new Error("Approved Mockups must start with the five-column mockup table");
    }
    const rows = lines.slice(2).map((line, index) => {
        if (!line.startsWith("|") || !line.endsWith("|")) {
            throw new Error(`Approved Mockups row ${index + 1} is not a Markdown table row`);
        }
        const cells = line.slice(1, -1).split("|").map((cell) => cell.trim());
        if (cells.length !== 5 || cells.some((cell) => cell === "")) {
            throw new Error(`Approved Mockups row ${index + 1} must contain five non-empty columns`);
        }
        return {
            screen: cells[0]!,
            path: cells[1]!,
            runId: cells[2]!,
            direction: cells[3]!,
            notes: cells[4]!,
        };
    });
    const screens = new Set<string>();
    for (const row of rows) {
        const key = row.screen.toLowerCase();
        if (screens.has(key)) {
            throw new Error(`Approved Mockups contains duplicate screen: ${row.screen}`);
        }
        screens.add(key);
    }
    return rows;
}

/**
 * 读取计划当前绑定的设计运行和已批准设计稿
 *
 * @param text 完整的计划 Markdown
 * @returns 设计评审运行标识与已批准设计稿列表
 */
export function extractDesignEvidence(text: string): DesignEvidence {
    const section = onlySection(text, APPROVED_MOCKUPS_HEADING);
    const markers = designRunMarkers(text);
    if (section === null) {
        if (markers.length > 1) {
            throw new Error(`design review run marker appears ${markers.length} times`);
        }
        return {designReviewRunId: markers[0]?.id ?? null, approvedMockups: []};
    }
    if (markers.length !== 1) {
        throw new Error(`design review run marker appears ${markers.length} times`);
    }
    const body = text.slice(section.bodyStart, section.end).trim();
    return {
        designReviewRunId: markers[0]!.id,
        approvedMockups: parseApprovedMockups(body),
    };
}

/**
 * 替换设计维护的计划段落，并保留评审与 CASE 尾部段落
 *
 * @param text 完整的计划 Markdown
 * @param body 新的已批准设计稿表格正文
 * @param designRunId 新的设计评审运行标识
 * @returns 替换设计证据后的计划文本
 */
export function replaceApprovedMockups(
    text: string,
    body: string,
    designRunId: string,
): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(designRunId)) {
        throw new Error(`invalid design review run ID: ${designRunId}`);
    }
    const existing = onlySection(text, APPROVED_MOCKUPS_HEADING);
    const markers = designRunMarkers(text);
    if (markers.length > 1 || (existing !== null && markers.length !== 1)) {
        throw new Error(`design review run marker appears ${markers.length} times`);
    }
    const rows = parseApprovedMockups(body);
    const withoutSection = removeSections(text, new Set([APPROVED_MOCKUPS_HEADING]));
    const without = removeDesignRunMarkers(withoutSection);
    const marker = `<!-- ${DESIGN_REVIEW_RUN_MARKER}: ${designRunId} -->`;
    const anchors = [
        "## Implementation Tasks",
        "## Decision Audit Trail",
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ];
    if (rows.length === 0) {
        return insertBlockBefore(without, marker, anchors);
    }
    const sectionBody = `${marker}\n\n${approvedMockupTable(rows)}`;
    return insertSectionBefore(without, APPROVED_MOCKUPS_HEADING, sectionBody, anchors);
}

/**
 * 将已批准设计稿记录序列化为固定五列表格
 *
 * @param rows 已批准设计稿记录
 * @returns Markdown 表格，记录为空时返回空字符串
 */
function approvedMockupTable(rows: readonly ApprovedMockup[]): string {
    if (rows.length === 0) {
        return "";
    }
    return [
        "| Screen/Section | Mockup Path | Run ID | Direction | Notes |",
        "|----------------|-------------|--------|-----------|-------|",
        ...rows.map((row) => (
            `| ${row.screen} | ${row.path} | ${row.runId} | ${row.direction} | ${row.notes} |`
        )),
    ].join("\n");
}

/**
 * 按页面名称合并已批准设计稿并推进设计评审运行
 *
 * @param text 完整的计划 Markdown
 * @param body 待合并的已批准设计稿表格正文
 * @param designRunId 新的设计评审运行标识
 * @returns 合并设计稿后的计划文本
 */
export function upsertApprovedMockups(
    text: string,
    body: string,
    designRunId: string,
): string {
    const current = extractDesignEvidence(text);
    const incoming = parseApprovedMockups(body);
    const byScreen = new Map(current.approvedMockups.map((row) => [
        row.screen.toLowerCase(),
        row,
    ]));
    for (const row of incoming) {
        byScreen.set(row.screen.toLowerCase(), row);
    }
    return replaceApprovedMockups(text, approvedMockupTable([...byScreen.values()]), designRunId);
}

/**
 * 读取当前 CASE 正文，不包含计划级标题
 *
 * @param text 完整的计划 Markdown
 * @returns 当前 CASE 正文，不存在时返回空值
 */
export function extractCaseReport(text: string): string | null {
    return sectionBody(text, CASE_REPORT_HEADING);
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
 * 替换唯一的当前 CASE，并把已有评审报告保留在它前面
 *
 * @param text 完整的计划 Markdown
 * @param body 新的 CASE 正文
 * @returns 替换 CASE 后的计划文本
 */
export function replaceCaseReport(text: string, body: string): string {
    onlySection(text, CASE_REPORT_HEADING);
    const review = sectionBody(text, REVIEW_REPORT_HEADING);
    let result = removeSections(
        text,
        new Set([CASE_REPORT_HEADING, ...(review === null ? [] : [REVIEW_REPORT_HEADING])]),
    );
    if (review !== null) {
        result = appendSection(result, REVIEW_REPORT_HEADING, review);
    }
    return appendSection(result, CASE_REPORT_HEADING, body);
}

/**
 * 替换评审报告，并把可选的终末 CASE 保留在它后面
 *
 * @param text 完整的计划 Markdown
 * @param body 新的评审报告正文
 * @returns 替换评审报告后的计划文本
 */
export function replaceReviewReport(text: string, body: string): string {
    onlySection(text, REVIEW_REPORT_HEADING);
    const caseBody = sectionBody(text, CASE_REPORT_HEADING);
    let result = removeSections(
        text,
        new Set([REVIEW_REPORT_HEADING, ...(caseBody === null ? [] : [CASE_REPORT_HEADING])]),
    );
    result = appendSection(result, REVIEW_REPORT_HEADING, body);
    if (caseBody !== null) {
        result = appendSection(result, CASE_REPORT_HEADING, caseBody);
    }
    return result;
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
 * 检查计划生成段落的顺序、唯一性与内容结构
 *
 * @param text 完整的计划 Markdown
 * @returns 发现的结构问题列表
 */
export function checkPlanArtifactShape(text: string): string[] {
    if (!text.trim()) {
        return ["Plan artifact cannot be empty"];
    }
    if (
        text.includes("\0")
        || text.includes("\r")
        || !text.endsWith("\n")
        || text.endsWith("\n\n")
    ) {
        return ["Plan artifact must use LF and exactly one final newline"];
    }
    const problems: string[] = [];
    const sections = secondLevelSections(text);
    try {
        extractPlanBase(text);
    } catch (error) {
        problems.push((error as Error).message);
    }
    const knownHeadings = new Set<string>([
        ...PLAN_BODY_HEADINGS,
        ...PLAN_GATE_HEADINGS,
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
    for (const section of sections) {
        if (!knownHeadings.has(section.heading)) {
            problems.push(`unknown Plan section: ${section.heading}`);
        }
    }
    problems.push(...orderedSectionProblems(sections, PLAN_BODY_HEADINGS));
    const problemStatement = sections.find(
        (section) => section.heading === "## Problem Statement",
    );
    for (const heading of PLAN_GATE_HEADINGS) {
        const matches = sections.filter((section) => section.heading === heading);
        if (matches.length > 1) {
            problems.push(`${heading.slice(3)} appears ${matches.length} times`);
        }
        if (
            problemStatement !== undefined
            && matches.some((section) => section.start > problemStatement.start)
        ) {
            problems.push(`${heading.slice(3)} must precede Problem Statement`);
        }
    }
    for (const heading of PLAN_SINGLETON_HEADINGS) {
        const matches = sections.filter((section) => section.heading === heading);
        if (matches.length > 1) {
            problems.push(`${heading.slice(3)} appears ${matches.length} times`);
        }
    }
    const mockups = sections.filter(
        (section) => section.heading === APPROVED_MOCKUPS_HEADING,
    );
    const proposedDesigns = sections.filter(
        (section) => section.heading === PROPOSED_DESIGN_HEADING,
    );
    const approvedDirections = sections.filter(
        (section) => section.heading === APPROVED_DESIGN_DIRECTION_HEADING,
    );
    const reviews = sections.filter(
        (section) => section.heading === REVIEW_REPORT_HEADING,
    );
    const cases = sections.filter(
        (section) => section.heading === CASE_REPORT_HEADING,
    );
    const markers = designRunMarkers(text);
    const failureModes = sections.filter(
        (section) => section.heading === FAILURE_MODES_HEADING,
    );
    const implementationTasks = sections.filter(
        (section) => section.heading === IMPLEMENTATION_TASKS_HEADING,
    );
    const decisionAuditTrails = sections.filter(
        (section) => section.heading === DECISION_AUDIT_TRAIL_HEADING,
    );
    const tasks = implementationTasks[0];
    for (const [matches, parse] of [
        [failureModes, extractFailureModes],
        [implementationTasks, extractImplementationTasks],
        [decisionAuditTrails, extractDecisionAuditTrail],
    ] as const) {
        if (matches.length === 1) {
            try {
                parse(text);
            } catch (error) {
                problems.push((error as Error).message);
            }
        }
    }
    if (proposedDesigns.length === 1) {
        if (tasks && proposedDesigns[0]!.start > tasks.start) {
            problems.push("Proposed DESIGN.md must precede Implementation Tasks");
        }
        const proposal = extractProposedDesign(text);
        if (!proposal?.trim().startsWith("# Design System — ")) {
            problems.push("Proposed DESIGN.md must contain a Design System title");
        }
    }
    if (approvedDirections.length === 1) {
        if (tasks && approvedDirections[0]!.start > tasks.start) {
            problems.push("Approved Design Direction must precede Implementation Tasks");
        }
        if (!extractApprovedDesignDirection(text)?.trim()) {
            problems.push("Approved Design Direction cannot be empty");
        }
        if (
            proposedDesigns.length === 1
            && approvedDirections[0]!.start < proposedDesigns[0]!.start
        ) {
            problems.push("Approved Design Direction must follow Proposed DESIGN.md");
        }
    }
    if (markers.length > 1 || (mockups.length === 1 && markers.length !== 1)) {
        problems.push(`design review run marker appears ${markers.length} times`);
    }
    if (markers.length === 1) {
        const tasks = sections.find((section) => section.heading === "## Implementation Tasks");
        if (tasks !== undefined && markers[0]!.start > tasks.start) {
            problems.push("design review run marker must precede Implementation Tasks");
        }
    }
    if (mockups.length === 1) {
        const tasks = sections.find((section) => section.heading === "## Implementation Tasks");
        if (tasks !== undefined && mockups[0]!.start > tasks.start) {
            problems.push("Approved Mockups must precede Implementation Tasks");
        }
        if (markers.length === 1) {
            const mockupSection = mockups[0]!;
            const tableStart = text.indexOf(
                "| Screen/Section | Mockup Path | Run ID | Direction | Notes |",
                mockupSection.bodyStart,
            );
            if (
                markers[0]!.start < mockupSection.bodyStart
                || markers[0]!.start >= mockupSection.end
                || (tableStart >= 0 && markers[0]!.start > tableStart)
            ) {
                problems.push(
                    "design review run marker must be inside Approved Mockups before its table",
                );
            }
        }
        try {
            extractDesignEvidence(text);
        } catch (error) {
            problems.push((error as Error).message);
        }
    }
    if (reviews.length > 1) {
        problems.push(`PARAX REVIEW REPORT appears ${reviews.length} times`);
    } else if (
        reviews.length === 1
        && sectionBody(text, REVIEW_REPORT_HEADING)?.trim() === ""
    ) {
        problems.push("PARAX REVIEW REPORT cannot be empty");
    }
    if (cases.length > 1) {
        problems.push(`PARAX CASE REPORT appears ${cases.length} times`);
    }
    if (cases.length === 1 && sections.at(-1) !== cases[0]) {
        problems.push("PARAX CASE REPORT must be the final second-level section");
    }
    if (reviews.length === 1) {
        const expected = cases.length === 1 ? sections.at(-2) : sections.at(-1);
        if (expected !== reviews[0]) {
            if (cases.length === 1) {
                problems.push(
                    "PARAX REVIEW REPORT must immediately precede PARAX CASE REPORT",
                );
            } else {
                problems.push(
                    "PARAX REVIEW REPORT must be the final second-level section when CASE is absent",
                );
            }
        }
    }
    return [...new Set(problems)];
}
