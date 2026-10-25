/**
 * @fileoverview 解析、校验并原子更新项目待办产物
 */
import {createHash} from "node:crypto";
import {
    lstatSync,
    readFileSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {basename, dirname, join} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 待办工作量等级
export type TodoEffort = "S" | "M" | "L" | "XL";
// 待办优先级
export type TodoPriority = "P0" | "P1" | "P2" | "P3" | "P4";
// 待办文档检查状态
export type TodosStatus = "missing" | "canonical" | "invalid";

// 新增或更新待办所需的字段
export interface TodoInput {
    component: string;
    title: string;
    what: string;
    why: string;
    context: string;
    effort: TodoEffort;
    priority: TodoPriority;
    dependsOn?: string;
    blockedBy?: string;
    sourceKey: string;
}

// 待办变更结果
export interface TodoMutationResult {
    id: string;
    changed: boolean;
    state: "open" | "completed";
}

// 待办文档检查结果
export interface TodosInspection {
    status: TodosStatus;
    errors: string[];
    content?: string;
}

// 整理时一条待办共有的字段，已有编号的条目用 id，没有编号的用 sourceKey
interface TodoReorganizeFields extends Omit<TodoInput, "sourceKey"> {
    id?: string;
    sourceKey?: string;
}

// 整理时的一条未完成待办
export interface TodoReorganizeOpenItem extends TodoReorganizeFields {
    fixed?: {skill: string; branch: string; date: string};
}

// 整理时的一条已完成待办
export interface TodoReorganizeCompletedItem extends TodoReorganizeFields {
    version: string;
    date: string;
}

// 整理命令的完整输入
export interface TodosReorganizeInput {
    open: TodoReorganizeOpenItem[];
    completed: TodoReorganizeCompletedItem[];
}

// 待办数量统计
export interface TodoStats {
    open: number;
    completed: number;
    priorities: Record<TodoPriority, number>;
}

/**
 * 严格解析后提供给下游的单条待办
 */
export interface TodoRecord {
    id: string;
    component: string | null;
    title: string;
    what: string;
    why: string;
    context: string;
    effort: TodoEffort;
    priority: TodoPriority;
    depends_on: string | null;
    blocked_by: string | null;
    fixed: string | null;
    completed: string | null;
}

/**
 * 严格解析后提供给下游的完整待办状态
 */
export interface TodosSnapshot {
    content: string;
    open: TodoRecord[];
    completed: TodoRecord[];
}

// 已解析待办在文档中的位置、字段和状态
interface ParsedItem {
    id: string;
    start: number;
    end: number;
    titleLine: number;
    title: string;
    component: string | null;
    state: "open" | "completed";
    fields: Map<string, {line: number; value: string}>;
}

// 保留格式信息的已解析待办文档
interface ParsedDocument {
    lines: string[];
    eol: "\n" | "\r\n";
    finalNewline: boolean;
    active: boolean[];
    completedLine: number;
    items: ParsedItem[];
    errors: string[];
}

// 允许的工作量等级
const EFFORTS = new Set<TodoEffort>(["S", "M", "L", "XL"]);
// 按排序顺序排列的优先级
const PRIORITIES: TodoPriority[] = ["P0", "P1", "P2", "P3", "P4"];
// 优先级对应的排序权重
const PRIORITY_RANK = new Map(PRIORITIES.map((priority, index) => [priority, index]));
// 每条待办必须包含的字段
export const TODO_REQUIRED_FIELDS = ["What", "Why", "Context", "Effort", "Priority"] as const;
// 每条待办可以包含的字段
export const TODO_OPTIONAL_FIELDS = ["Depends on", "Blocked by"] as const;
// 解析器内部使用的必填字段列表
const REQUIRED_FIELDS = TODO_REQUIRED_FIELDS;
// 全部受管待办字段
const TODO_FIELDS = [...TODO_REQUIRED_FIELDS, ...TODO_OPTIONAL_FIELDS, "Fixed", "Completed"] as const;
// 受管待办字段查找表
const TODO_FIELD_SET = new Set<string>(TODO_FIELDS);
// 开放待办字段的固定顺序
const OPEN_FIELD_ORDER = [...TODO_REQUIRED_FIELDS, ...TODO_OPTIONAL_FIELDS, "Fixed"] as const;
// 已完成待办字段的固定顺序
const COMPLETED_FIELD_ORDER = [...TODO_REQUIRED_FIELDS, ...TODO_OPTIONAL_FIELDS, "Completed"] as const;
// 待办标识的格式约束
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{7,63}$/;
// 三段发布版本的格式约束
const RELEASE_VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// Skill 名称的格式约束
const SKILL_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
// 待办产物允许的最大字节数
const MAX_TODOS_BYTES = 2 * 1024 * 1024;
// 原子替换中断后可能留下的临时文件后缀
const TODOS_TEMP_SUFFIX = /^TODOS\.md\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

// 严格读取后的待办候选
interface TodosFile {
    content: string;
    parsed: ParsedDocument;
    mode: number;
}

/**
 * 严格读取待办候选文件
 * @param target 待办文件路径
 * @returns 文件不存在时返回空值
 */
function readTodosFile(target: string): TodosFile | null {
    let stat;
    try {
        stat = lstatSync(target);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`TODOS.md must be a regular file: ${target}`);
    }
    const bytes = readFileSync(target);
    if (bytes.byteLength > MAX_TODOS_BYTES) {
        throw new Error("TODOS.md exceeds the 2 MiB limit");
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`TODOS.md is not valid UTF-8: ${target}`);
    }
    return {
        content,
        parsed: parseContent(content),
        mode: stat.mode & 0o777,
    };
}

/**
 * 清理中断后留下的已知原子临时文件
 * @param target 正式待办文件路径
 */
function cleanupTodosTemps(target: string): void {
    if (basename(target) !== "TODOS.md") {
        return;
    }
    for (const name of readdirSync(dirname(target))) {
        if (TODOS_TEMP_SUFFIX.test(name)) {
            rmSync(join(dirname(target), name), {force: true});
        }
    }
}

/**
 * 原子发布并严格读回待办文件
 * @param target 正式待办文件路径
 * @param content 规范正文
 * @param mode 需要保留的文件权限
 */
function publishTodos(target: string, content: string, mode: number): void {
    writeFileAtomic(target, content, mode);
    const verified = readTodosFile(target);
    if (
        verified === null
        || verified.content !== content
        || parsedStatus(verified.parsed) !== "canonical"
    ) {
        throw new Error(`TODOS.md failed strict readback: ${target}`);
    }
}

/**
 * 拆分待办文档并保留换行风格
 * @param content 文档内容
 * @returns 行列表、换行符和末尾换行状态
 */
function splitDocument(content: string): Pick<ParsedDocument, "lines" | "eol" | "finalNewline"> {
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const normalized = content.replaceAll("\r\n", "\n");
    const finalNewline = normalized.endsWith("\n");
    const lines = normalized.split("\n");
    if (finalNewline) {
        lines.pop();
    }
    return {lines, eol, finalNewline};
}

/**
 * 将行列表序列化为文档文本
 * @param lines 文档行
 * @param eol 使用的换行符
 * @param finalNewline 是否保留末尾换行
 * @returns 序列化后的文本
 */
function serialize(lines: string[], eol: string, finalNewline = true): string {
    return lines.join(eol) + (finalNewline ? eol : "");
}

/**
 * 标记代码围栏之外可参与解析的行
 * @param lines 文档行
 * @returns 活动行及围栏是否闭合
 */
function activeLines(lines: string[]): {active: boolean[]; balanced: boolean} {
    const active = new Array<boolean>(lines.length).fill(true);
    let fence: {marker: "`" | "~"; length: number} | null = null;
    for (let index = 0; index < lines.length; index++) {
        const match = lines[index]!.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
        if (fence) {
            active[index] = false;
            const token = match?.[1];
            const suffix = match?.[2] ?? "";
            if (
                token
                && token[0] === fence.marker
                && token.length >= fence.length
                && suffix.trim() === ""
            ) {
                fence = null;
            }
        } else if (match?.[1]) {
            active[index] = false;
            fence = {
                marker: match[1][0] as "`" | "~",
                length: match[1].length,
            };
        }
    }
    return {active, balanced: fence === null};
}

/**
 * 查找指定层级和文本的活动标题
 * @param lines 文档行
 * @param active 活动行标记
 * @param level 标题层级
 * @param value 可选的标题文本
 * @returns 匹配标题的行号
 */
function heading(lines: string[], active: boolean[], level: number, value?: string): number[] {
    const prefix = "#".repeat(level) + " ";
    const matches: number[] = [];
    for (let index = 0; index < lines.length; index++) {
        if (!active[index] || !lines[index]!.startsWith(prefix)) {
            continue;
        }
        if (value === undefined || lines[index] === `${prefix}${value}`) {
            matches.push(index);
        }
    }
    return matches;
}

/**
 * 查找待办所属的最近组件标题
 * @param lines 文档行
 * @param active 活动行标记
 * @param markerLine 待办标记行号
 * @param completedLine 已完成分区行号
 * @returns 组件名；不属于开放组件时返回 null
 */
function nearestComponent(
    lines: string[],
    active: boolean[],
    markerLine: number,
    completedLine: number,
): string | null {
    if (markerLine > completedLine) {
        return null;
    }
    for (let index = markerLine - 1; index >= 0; index--) {
        if (active[index] && lines[index]!.startsWith("## ")) {
            return lines[index]!.slice(3).trim();
        }
    }
    return null;
}

/**
 * 解析并校验待办文档结构
 * @param content 文档内容
 * @returns 解析后的文档模型及错误列表
 */
function parseContent(content: string): ParsedDocument {
    const split = splitDocument(content);
    const {lines} = split;
    const activity = activeLines(lines);
    const {active} = activity;
    const errors: string[] = [];
    if (Buffer.byteLength(content, "utf8") > MAX_TODOS_BYTES) {
        errors.push("the file exceeds the 2 MiB limit");
    }
    if (content.includes("\0")) {
        errors.push("the file cannot contain NUL bytes");
    }
    if (content.includes("\r")) {
        errors.push("the file must use LF line endings");
    }
    if (content && !split.finalNewline) {
        errors.push("the file must end with a final newline");
    } else if (content.endsWith("\n\n")) {
        errors.push("the file must end with exactly one final newline");
    }
    if (!activity.balanced) {
        errors.push("the file contains an unclosed Markdown fence");
    }
    const roots = heading(lines, active, 1, "TODOS");
    const levelOneHeadings = heading(lines, active, 1);
    if (roots.length !== 1 || roots[0] !== 0) {
        errors.push("the file must start with exactly one '# TODOS' heading");
    } else if (lines[1] !== "") {
        errors.push("'# TODOS' must be followed by one blank line");
    }
    if (levelOneHeadings.length !== 1) {
        errors.push("the file must contain exactly one level-one heading");
    }
    const completedHeadings = heading(lines, active, 2, "Completed");
    if (completedHeadings.length !== 1) {
        errors.push("the file must contain exactly one '## Completed' heading");
    }
    const completedLine = completedHeadings[0] ?? lines.length;
    const componentHeadings: Array<{line: number; name: string}> = [];
    const componentNames = new Set<string>();
    for (const index of heading(lines, active, 2)) {
        if (index === completedLine) {
            continue;
        }
        if (index > completedLine) {
            errors.push("component headings cannot appear after '## Completed'");
            continue;
        }
        const rawName = lines[index]!.slice(3);
        const name = rawName.trim();
        if (!name || rawName !== name) {
            errors.push("each component heading must contain one canonical name");
        }
        if (componentNames.has(name)) {
            errors.push(`duplicate component heading '${name}'`);
        }
        componentNames.add(name);
        componentHeadings.push({line: index, name});
    }
    const orderedComponents = componentHeadings.map((component) => component.name);
    const sortedComponents = [...orderedComponents].sort((left, right) =>
        left === right ? 0 : left < right ? -1 : 1
    );
    if (orderedComponents.some((name, index) => name !== sortedComponents[index])) {
        errors.push("component headings are out of order");
    }

    const markerLines: Array<{line: number; id: string}> = [];
    const markerPattern = /^<!--\s*parax-todo-id:\s*([^\s]+)\s*-->$/;
    for (let index = 0; index < lines.length; index++) {
        if (!active[index]) {
            continue;
        }
        const match = lines[index]!.match(markerPattern);
        if (match) {
            markerLines.push({line: index, id: match[1]!});
        }
    }

    const items: ParsedItem[] = [];
    const titleLines = new Set<number>();
    const ids = new Set<string>();
    for (let markerIndex = 0; markerIndex < markerLines.length; markerIndex++) {
        const marker = markerLines[markerIndex]!;
        if (!ID_PATTERN.test(marker.id)) {
            errors.push(`invalid TODO id '${marker.id}'`);
        }
        if (ids.has(marker.id)) {
            errors.push(`duplicate TODO id '${marker.id}'`);
        }
        ids.add(marker.id);

        let titleLine = marker.line + 1;
        if (!active[titleLine] || !lines[titleLine]?.startsWith("### ")) {
            errors.push(`TODO '${marker.id}' must be immediately followed by a level-three title`);
            titleLine = marker.line;
        } else {
            const rawTitle = lines[titleLine]!.slice(4);
            if (!rawTitle || rawTitle !== rawTitle.trim()) {
                errors.push(`TODO '${marker.id}' must have a non-empty canonical title`);
            }
            titleLines.add(titleLine);
        }

        let end = lines.length;
        for (let index = marker.line + 1; index < lines.length; index++) {
            if (!active[index]) {
                continue;
            }
            if (
                index !== titleLine
                && (
                    markerPattern.test(lines[index]!)
                    || lines[index]!.startsWith("## ")
                )
            ) {
                end = index;
                break;
            }
        }
        const state = marker.line > completedLine ? "completed" : "open";
        const fields = new Map<string, {line: number; value: string}>();
        const fieldOrder: string[] = [];
        for (let index = marker.line; index < end; index++) {
            if (!active[index]) {
                continue;
            }
            const field = lines[index]!.match(/^\*\*([^*:\r\n]+):\*\*\s*(.*)$/);
            if (!field) {
                continue;
            }
            const rawName = field[1]!;
            const name = rawName.trim();
            if (rawName !== name) {
                errors.push(`TODO '${marker.id}' has noncanonical field '${name}'`);
                continue;
            }
            if (!TODO_FIELD_SET.has(name)) {
                errors.push(`TODO '${marker.id}' has unknown field '${name}'`);
                continue;
            }
            if (fields.has(name)) {
                errors.push(`TODO '${marker.id}' repeats the '${name}' field`);
            }
            const value = field[2]!.trim();
            if (!value) {
                errors.push(`TODO '${marker.id}' has empty '${name}'`);
            }
            fields.set(name, {line: index, value});
            fieldOrder.push(name);
        }
        for (const field of REQUIRED_FIELDS) {
            if (!fields.get(field)?.value) {
                errors.push(`TODO '${marker.id}' is missing '${field}'`);
            }
        }
        const effort = fields.get("Effort")?.value;
        if (effort && !EFFORTS.has(effort as TodoEffort)) {
            errors.push(`TODO '${marker.id}' has invalid effort '${effort}'`);
        }
        const priority = fields.get("Priority")?.value;
        if (priority && !PRIORITY_RANK.has(priority as TodoPriority)) {
            errors.push(`TODO '${marker.id}' has invalid priority '${priority}'`);
        }
        if (state === "completed" && !fields.get("Completed")?.value) {
            errors.push(`completed TODO '${marker.id}' is missing 'Completed'`);
        }
        if (state === "open" && fields.has("Completed")) {
            errors.push(`open TODO '${marker.id}' cannot contain 'Completed'`);
        }
        if (state === "completed" && fields.has("Fixed")) {
            errors.push(`completed TODO '${marker.id}' cannot contain 'Fixed'`);
        }
        const fixed = fields.get("Fixed")?.value;
        if (fixed && !isValidFixedValue(fixed)) {
            errors.push(`TODO '${marker.id}' has invalid 'Fixed' value`);
        }
        const completed = fields.get("Completed")?.value;
        if (completed && !isValidCompletedValue(completed)) {
            errors.push(`TODO '${marker.id}' has invalid 'Completed' value`);
        }
        const expectedOrder = state === "open" ? OPEN_FIELD_ORDER : COMPLETED_FIELD_ORDER;
        let previousRank = -1;
        for (const field of fieldOrder) {
            const rank = (expectedOrder as readonly string[]).indexOf(field);
            if (rank < 0) {
                continue;
            }
            if (rank < previousRank) {
                errors.push(`TODO '${marker.id}' fields are out of order`);
                break;
            }
            previousRank = rank;
        }
        const component = nearestComponent(lines, active, marker.line, completedLine);
        if (state === "open" && (!component || component === "Completed")) {
            errors.push(`open TODO '${marker.id}' is not inside a component section`);
        }
        items.push({
            id: marker.id,
            start: marker.line,
            end,
            titleLine,
            title: lines[titleLine]?.slice(4).trim() ?? "",
            component,
            state,
            fields,
        });
    }

    for (const component of componentHeadings) {
        const current = items.filter((item) =>
            item.state === "open" && item.component === component.name
        );
        const sorted = [...current].sort((left, right) => {
            const leftPriority = PRIORITY_RANK.get(
                left.fields.get("Priority")?.value as TodoPriority,
            ) ?? Number.POSITIVE_INFINITY;
            const rightPriority = PRIORITY_RANK.get(
                right.fields.get("Priority")?.value as TodoPriority,
            ) ?? Number.POSITIVE_INFINITY;
            return leftPriority - rightPriority
                || (left.title === right.title ? 0 : left.title < right.title ? -1 : 1)
                || (left.id === right.id ? 0 : left.id < right.id ? -1 : 1);
        });
        if (current.some((item, index) => item.id !== sorted[index]?.id)) {
            errors.push(`TODO items in component '${component.name}' are out of order`);
        }
    }
    const completedItems = items.filter((item) => item.state === "completed");
    const sortedCompleted = [...completedItems].sort((left, right) => {
        const leftCompleted = left.fields.get("Completed")?.value ?? "";
        const rightCompleted = right.fields.get("Completed")?.value ?? "";
        return (leftCompleted === rightCompleted ? 0 : leftCompleted < rightCompleted ? -1 : 1)
            || (left.title === right.title ? 0 : left.title < right.title ? -1 : 1)
            || (left.id === right.id ? 0 : left.id < right.id ? -1 : 1);
    });
    if (completedItems.some((item, index) => item.id !== sortedCompleted[index]?.id)) {
        errors.push("completed TODO items are out of order");
    }

    for (let index = 0; index < componentHeadings.length; index++) {
        const component = componentHeadings[index]!;
        const nextLine = componentHeadings[index + 1]?.line ?? completedLine;
        const containsItem = items.some((item) =>
            item.state === "open"
            && item.start > component.line
            && item.start < nextLine
        );
        if (!containsItem) {
            errors.push(`component heading '${component.name}' contains no TODO items`);
        }
    }

    for (const index of heading(lines, active, 3)) {
        if (!titleLines.has(index)) {
            errors.push(`unmarked TODO title '${lines[index]!.slice(4).trim()}'`);
        }
    }

    return {...split, active, completedLine, items, errors};
}

/**
 * 校验单行非空文本
 * @param value 待校验文本
 * @param field 错误信息使用的字段名
 * @returns 去除首尾空白后的文本
 */
function validateText(value: string, field: string): string {
    const trimmed = value.trim();
    if (!trimmed || /[\0\r\n]/.test(trimmed)) {
        throw new Error(`${field} must be one non-empty line`);
    }
    return trimmed;
}

/**
 * 校验并规范化待办输入
 * @param input 原始待办输入
 * @returns 经过校验的待办输入
 */
function validateInput(input: TodoInput): TodoInput {
    const component = validateText(input.component, "component");
    const effort = validateText(input.effort, "effort") as TodoEffort;
    const priority = validateText(input.priority, "priority") as TodoPriority;
    if (component === "Completed") {
        throw new Error("component cannot use the reserved 'Completed' heading");
    }
    if (!EFFORTS.has(effort)) {
        throw new Error(`invalid effort '${effort}'`);
    }
    if (!PRIORITY_RANK.has(priority)) {
        throw new Error(`invalid priority '${priority}'`);
    }
    return {
        component,
        title: validateText(input.title, "title"),
        what: validateText(input.what, "what"),
        why: validateText(input.why, "why"),
        context: validateText(input.context, "context"),
        effort,
        priority,
        dependsOn: input.dependsOn === undefined ? undefined : validateText(input.dependsOn, "dependsOn"),
        blockedBy: input.blockedBy === undefined ? undefined : validateText(input.blockedBy, "blockedBy"),
        sourceKey: validateText(input.sourceKey, "sourceKey"),
    };
}

/**
 * 判断日期是否为真实的世界协调时日期
 * @param value 待判断日期
 * @returns 日期是否有效
 */
function isValidUtcDate(value: string): boolean {
    const parsed = new Date(`${value}T00:00:00Z`);
    return /^\d{4}-\d{2}-\d{2}$/.test(value)
        && !Number.isNaN(parsed.valueOf())
        && parsed.toISOString().slice(0, 10) === value;
}

/**
 * 判断版本是否为规范的三段发布版本
 * @param value 待判断版本
 * @returns 版本是否有效
 */
function isValidReleaseVersion(value: string): boolean {
    return value.length <= 127 && RELEASE_VERSION_PATTERN.test(value);
}

/**
 * 判断已修复字段是否符合固定格式
 * @param value 字段值
 * @returns 字段值是否有效
 */
function isValidFixedValue(value: string): boolean {
    const match = value.match(/^([a-z][a-z0-9-]{0,63}) on (.{1,255}) \((\d{4}-\d{2}-\d{2})\), pending ship$/);
    return Boolean(
        match
        && SKILL_PATTERN.test(match[1]!)
        && match[2] === match[2]!.trim()
        && isValidUtcDate(match[3]!),
    );
}

/**
 * 判断已完成字段是否符合固定格式
 * @param value 字段值
 * @returns 字段值是否有效
 */
function isValidCompletedValue(value: string): boolean {
    const match = value.match(/^v([^\s]+) \((\d{4}-\d{2}-\d{2})\)$/);
    return Boolean(
        match
        && isValidReleaseVersion(match[1]!)
        && isValidUtcDate(match[2]!),
    );
}

/**
 * 校验严格的世界协调时日期
 * @param value 待校验的日期文本
 * @returns 通过校验的日期文本
 */
function validateDate(value: string): string {
    if (!isValidUtcDate(value)) {
        throw new Error(`invalid UTC date '${value}'`);
    }
    return value;
}

/**
 * 生成单条开放待办的文档行
 * @param id 待办标识
 * @param input 待办字段
 * @returns 待办区块的行列表
 */
function itemLines(id: string, input: TodoInput): string[] {
    const lines = [
        `<!-- parax-todo-id: ${id} -->`,
        `### ${input.title}`,
        "",
        `**What:** ${input.what}`,
        "",
        `**Why:** ${input.why}`,
        "",
        `**Context:** ${input.context}`,
        "",
        `**Effort:** ${input.effort}`,
        `**Priority:** ${input.priority}`,
    ];
    if (input.dependsOn) {
        lines.push(`**Depends on:** ${input.dependsOn}`);
    }
    if (input.blockedBy) {
        lines.push(`**Blocked by:** ${input.blockedBy}`);
    }
    return lines;
}

/**
 * 根据解析错误判断待办文档状态
 * @param parsed 已解析的文档
 * @returns 文档状态
 */
function parsedStatus(parsed: ParsedDocument): Exclude<TodosStatus, "missing"> {
    return parsed.errors.length === 0 ? "canonical" : "invalid";
}

/**
 * 读取并确认待办文档采用规范结构
 * @param target 待办文档路径
 * @returns 原始内容和解析模型
 */
function ensureCanonical(target: string): TodosFile {
    const file = readTodosFile(target);
    if (file === null) {
        throw new Error("TODOS.md is missing");
    }
    const status = parsedStatus(file.parsed);
    if (status !== "canonical") {
        throw new Error(`TODOS.md is invalid: ${file.parsed.errors.join("; ")}`);
    }
    return file;
}

/**
 * 查找指定组件在开放待办区的边界
 * @param parsed 已解析的文档
 * @param component 组件名
 * @returns 组件起止行；不存在时返回 null
 */
function componentBounds(parsed: ParsedDocument, component: string): {start: number; end: number} | null {
    for (let index = 0; index < parsed.lines.length; index++) {
        if (
            !parsed.active[index]
            || parsed.lines[index] !== `## ${component}`
            || index >= parsed.completedLine
        ) {
            continue;
        }
        let end = parsed.completedLine;
        for (let cursor = index + 1; cursor < parsed.completedLine; cursor++) {
            if (parsed.active[cursor] && parsed.lines[cursor]!.startsWith("## ")) {
                end = cursor;
                break;
            }
        }
        return {start: index, end};
    }
    return null;
}

/**
 * 用一个空行连接待办区块
 * @param blocks 待办区块
 * @param trailingBlank 最后一个区块后是否保留空行
 * @returns 具有规范边界的行列表
 */
function joinItemBlocks(
    blocks: ReadonlyArray<{lines: string[]}>,
    trailingBlank: boolean,
): string[] {
    return blocks.flatMap((block, index) => [
        ...trimBlankEdges(block.lines),
        ...(index < blocks.length - 1 || trailingBlank ? [""] : []),
    ]);
}

/**
 * 按优先级和标题排序组件内的开放待办
 * @param lines 文档行
 * @param component 组件名
 * @param eol 文档换行符
 * @returns 排序后的文档行
 */
function sortComponent(lines: string[], component: string, eol: "\n" | "\r\n"): string[] {
    const parsed = parseContent(serialize(lines, eol));
    const bounds = componentBounds(parsed, component);
    if (!bounds) {
        return lines;
    }
    const items = parsed.items.filter((item) => item.state === "open" && item.component === component);
    if (items.length < 2) {
        return lines;
    }
    const firstStart = Math.min(...items.map((item) => item.start));
    const blocks = items.map((item) => ({
        item,
        lines: lines.slice(item.start, item.end),
    }));
    const sorted = [...blocks].sort((left, right) => {
        const leftPriority = left.item.fields.get("Priority")!.value as TodoPriority;
        const rightPriority = right.item.fields.get("Priority")!.value as TodoPriority;
        return PRIORITY_RANK.get(leftPriority)! - PRIORITY_RANK.get(rightPriority)!
            || (left.item.title === right.item.title ? 0 : left.item.title < right.item.title ? -1 : 1)
            || (left.item.id === right.item.id ? 0 : left.item.id < right.item.id ? -1 : 1);
    });
    if (sorted.every((block, index) => block.item.id === blocks[index]!.item.id)) {
        return lines;
    }
    const replacement = joinItemBlocks(sorted, true);
    return [...lines.slice(0, firstStart), ...replacement, ...lines.slice(bounds.end)];
}

/**
 * 按名称排序全部开放组件区块
 * @param lines 文档行
 * @returns 排序后的文档行
 */
function sortComponents(lines: string[]): string[] {
    const parsed = parseContent(serialize(lines, "\n"));
    const starts = parsed.lines
        .map((line, index) => ({line, index}))
        .filter(({line, index}) =>
            parsed.active[index]
            && line.startsWith("## ")
            && line !== "## Completed"
            && index < parsed.completedLine
        );
    if (starts.length < 2) {
        return lines;
    }
    const blocks = starts.map((start, index) => ({
        name: start.line.slice(3),
        lines: lines.slice(
            start.index,
            starts[index + 1]?.index ?? parsed.completedLine,
        ),
    }));
    const sorted = [...blocks].sort((left, right) =>
        left.name === right.name ? 0 : left.name < right.name ? -1 : 1
    );
    if (sorted.every((block, index) => block.name === blocks[index]!.name)) {
        return lines;
    }
    return [
        ...lines.slice(0, starts[0]!.index),
        ...sorted.flatMap((block) => block.lines),
        ...lines.slice(parsed.completedLine),
    ];
}

/**
 * 按完成值、标题和标识排序已完成待办
 * @param lines 文档行
 * @returns 排序后的文档行
 */
function sortCompletedItems(lines: string[]): string[] {
    const parsed = parseContent(serialize(lines, "\n"));
    const items = parsed.items.filter((item) => item.state === "completed");
    if (items.length < 2) {
        return lines;
    }
    const blocks = items.map((item) => ({
        item,
        lines: lines.slice(item.start, item.end),
    }));
    const sorted = [...blocks].sort((left, right) => {
        const leftCompleted = left.item.fields.get("Completed")!.value;
        const rightCompleted = right.item.fields.get("Completed")!.value;
        return (leftCompleted === rightCompleted ? 0 : leftCompleted < rightCompleted ? -1 : 1)
            || (left.item.title === right.item.title ? 0 : left.item.title < right.item.title ? -1 : 1)
            || (left.item.id === right.item.id ? 0 : left.item.id < right.item.id ? -1 : 1);
    });
    if (sorted.every((block, index) => block.item.id === blocks[index]!.item.id)) {
        return lines;
    }
    const first = Math.min(...items.map((item) => item.start));
    return [...lines.slice(0, first), ...joinItemBlocks(sorted, false)];
}

/**
 * 更新现有开放待办的字段
 * @param lines 文档行
 * @param item 已解析的待办
 * @param input 新的待办字段
 * @returns 更新后的文档行
 */
function updateExisting(lines: string[], item: ParsedItem, input: TodoInput): string[] {
    const updated = [...lines];
    updated[item.titleLine] = `### ${input.title}`;
    const values: Record<string, string | undefined> = {
        What: input.what,
        Why: input.why,
        Context: input.context,
        Effort: input.effort,
        Priority: input.priority,
        "Depends on": input.dependsOn,
        "Blocked by": input.blockedBy,
    };
    for (const [field, value] of Object.entries(values)) {
        const existing = item.fields.get(field);
        if (existing && value) {
            updated[existing.line] = `**${field}:** ${value}`;
        } else if (existing && !value) {
            updated.splice(existing.line, 1);
            const reparsed = parseContent(serialize(updated, "\n"));
            const current = reparsed.items.find(
                (candidate) => candidate.id === item.id,
            )!;
            return updateExisting(updated, current, input);
        } else if (!existing && value) {
            const reparsed = parseContent(serialize(updated, "\n"));
            const current = reparsed.items.find((candidate) => candidate.id === item.id)!;
            const managedOrder = [...TODO_REQUIRED_FIELDS, ...TODO_OPTIONAL_FIELDS] as readonly string[];
            const fieldIndex = managedOrder.indexOf(field);
            const previousField = managedOrder
                .slice(0, fieldIndex)
                .reverse()
                .find((candidate) => current.fields.has(candidate));
            const anchor = previousField ? current.fields.get(previousField) : undefined;
            if (!anchor) {
                throw new Error(`cannot place TODO field '${field}'`);
            }
            updated.splice(anchor.line + 1, 0, `**${field}:** ${value}`);
            const nextParsed = parseContent(serialize(updated, "\n"));
            const nextItem = nextParsed.items.find(
                (candidate) => candidate.id === item.id,
            )!;
            return updateExisting(updated, nextItem, input);
        }
    }
    return updated;
}

/**
 * 将已解析待办转换为闭合下游记录
 * @param item 已解析待办
 * @returns 固定字段顺序的待办记录
 */
function todoRecord(item: ParsedItem): TodoRecord {
    return {
        id: item.id,
        component: item.component,
        title: item.title,
        what: item.fields.get("What")!.value,
        why: item.fields.get("Why")!.value,
        context: item.fields.get("Context")!.value,
        effort: item.fields.get("Effort")!.value as TodoEffort,
        priority: item.fields.get("Priority")!.value as TodoPriority,
        depends_on: item.fields.get("Depends on")?.value ?? null,
        blocked_by: item.fields.get("Blocked by")?.value ?? null,
        fixed: item.fields.get("Fixed")?.value ?? null,
        completed: item.fields.get("Completed")?.value ?? null,
    };
}

/**
 * 判断不可变的待办是否与重复输入一致
 * @param item 已进入不可变生命周期的待办
 * @param input 已校验输入
 * @returns 内容是否一致
 */
function immutableItemMatchesInput(item: ParsedItem, input: TodoInput): boolean {
    return item.title === input.title
        && item.fields.get("What")?.value === input.what
        && item.fields.get("Why")?.value === input.why
        && item.fields.get("Context")?.value === input.context
        && item.fields.get("Effort")?.value === input.effort
        && item.fields.get("Priority")?.value === input.priority
        && (item.fields.get("Depends on")?.value ?? undefined) === input.dependsOn
        && (item.fields.get("Blocked by")?.value ?? undefined) === input.blockedBy;
}

/**
 * 根据组件和来源键生成稳定的待办标识
 * @param component 组件名
 * @param sourceKey 来源键
 * @returns 稳定的待办标识
 */
export function todoId(component: string, sourceKey: string): string {
    const normalizedComponent = validateText(component, "component").toLowerCase();
    const normalizedSourceKey = validateText(sourceKey, "sourceKey");
    const key = `${normalizedComponent}\0${normalizedSourceKey}`;
    return `todo-${createHash("sha256").update(key).digest("hex").slice(0, 20)}`;
}

/**
 * 检查待办文档是否存在并符合规范
 * @param target 待办文档路径
 * @returns 文档状态和错误列表
 */
export function inspectTodos(target: string): TodosInspection {
    try {
        const file = readTodosFile(target);
        if (file === null) {
            return {status: "missing", errors: []};
        }
        const status = parsedStatus(file.parsed);
        if (status === "canonical") {
            return {status, errors: []};
        }
        return {status, errors: file.parsed.errors, content: file.content};
    } catch (error) {
        return {status: "invalid", errors: [(error as Error).message]};
    }
}

/**
 * 严格读取完整待办内容供下游消费
 * @param target 待办文档路径
 * @returns 规范正文及开放和已完成记录
 */
export function readTodosSnapshot(target: string): TodosSnapshot {
    const {content, parsed} = ensureCanonical(target);
    return {
        content,
        open: parsed.items.filter((item) => item.state === "open").map(todoRecord),
        completed: parsed.items.filter((item) => item.state === "completed").map(todoRecord),
    };
}

/**
 * 在项目根目录初始化空待办文档
 * @param target 待办文档路径
 * @returns 是否发生变更及最终状态
 */
export function initializeTodos(target: string): {changed: boolean; status: "canonical"} {
    return withFileLock(target, "TODOS.md", () => {
        cleanupTodosTemps(target);
        const inspection = inspectTodos(target);
        if (inspection.status === "invalid") {
            throw new Error(`TODOS.md is invalid: ${inspection.errors.join("; ")}`);
        }
        if (inspection.status === "canonical") {
            return {changed: false, status: "canonical"};
        }
        publishTodos(target, "# TODOS\n\n## Completed\n", 0o600);
        return {changed: true, status: "canonical"};
    });
}

/**
 * 新增待办或更新同一来源的开放待办
 * @param target 待办文档路径
 * @param rawInput 原始待办输入
 * @returns 待办标识、变更状态和当前状态
 */
export function addTodo(target: string, rawInput: TodoInput): TodoMutationResult {
    const input = validateInput(rawInput);
    const id = todoId(input.component, input.sourceKey);
    return withFileLock(target, "TODOS.md", () => {
        cleanupTodosTemps(target);
        const file = readTodosFile(target);
        if (file === null) {
            const lines = [
                "# TODOS",
                "",
                `## ${input.component}`,
                "",
                ...itemLines(id, input),
                "",
                "## Completed",
            ];
            const next = serialize(lines, "\n");
            const checked = parseContent(next);
            if (checked.errors.length > 0) {
                throw new Error(`refusing invalid TODOS.md creation: ${checked.errors.join("; ")}`);
            }
            publishTodos(target, next, 0o600);
            return {id, changed: true, state: "open"};
        }

        const {content, parsed, mode} = ensureCanonical(target);
        const existing = parsed.items.find((item) => item.id === id);
        if (existing?.state === "completed") {
            if (!immutableItemMatchesInput(existing, input)) {
                throw new Error(`completed TODO '${id}' conflicts with the repeated source input`);
            }
            return {id, changed: false, state: "completed"};
        }
        if (existing?.fields.has("Fixed")) {
            if (!immutableItemMatchesInput(existing, input)) {
                throw new Error(`fixed TODO '${id}' conflicts with the repeated source input`);
            }
            return {id, changed: false, state: "open"};
        }

        let lines = [...parsed.lines];
        if (existing) {
            lines = updateExisting(lines, existing, input);
        } else {
            const bounds = componentBounds(parsed, input.component);
            if (bounds) {
                lines.splice(bounds.end, 0, ...itemLines(id, input), "");
            } else {
                lines.splice(parsed.completedLine, 0, `## ${input.component}`, "", ...itemLines(id, input), "");
            }
        }
        lines = sortComponent(lines, input.component, "\n");
        lines = sortComponents(lines);
        const next = serialize(lines, "\n", true);
        if (next === content) {
            return {id, changed: false, state: "open"};
        }
        const checked = parseContent(next);
        if (checked.errors.length > 0) {
            throw new Error(`refusing invalid TODOS.md update: ${checked.errors.join("; ")}`);
        }
        publishTodos(target, next, mode);
        return {id, changed: true, state: "open"};
    });
}

/**
 * 为开放待办记录已解决但待发布的信息
 * @param target 待办文档路径
 * @param options 待办标识、技能、分支和日期
 * @returns 待办变更结果
 */
export function annotateTodoFixed(
    target: string,
    options: {id: string; skill: string; branch: string; date: string},
): TodoMutationResult {
    const id = validateText(options.id, "id");
    if (!ID_PATTERN.test(id)) {
        throw new Error(`invalid TODO id '${id}'`);
    }
    const skill = validateText(options.skill, "skill");
    if (!SKILL_PATTERN.test(skill)) {
        throw new Error(`invalid skill '${skill}'`);
    }
    const branch = validateText(options.branch, "branch");
    const date = validateDate(options.date);
    return withFileLock(target, "TODOS.md", () => {
        cleanupTodosTemps(target);
        const {content, parsed, mode} = ensureCanonical(target);
        const item = parsed.items.find((candidate) => candidate.id === id);
        if (!item) {
            throw new Error(`TODO '${id}' was not found`);
        }
        if (item.state === "completed") {
            return {id: item.id, changed: false, state: "completed"};
        }
        const value = `${skill} on ${branch} (${date}), pending ship`;
        const line = `**Fixed:** ${value}`;
        const lines = [...parsed.lines];
        const existing = item.fields.get("Fixed");
        if (existing) {
            lines[existing.line] = line;
        } else {
            const anchorField = [...TODO_OPTIONAL_FIELDS]
                .reverse()
                .find((field) => item.fields.has(field)) ?? "Priority";
            lines.splice(item.fields.get(anchorField)!.line + 1, 0, line);
        }
        const next = serialize(lines, "\n", true);
        const checked = parseContent(next);
        if (checked.errors.length > 0) {
            throw new Error(`refusing invalid TODO annotation: ${checked.errors.join("; ")}`);
        }
        if (next === content) {
            return {id: item.id, changed: false, state: "open"};
        }
        publishTodos(target, next, mode);
        return {id: item.id, changed: true, state: "open"};
    });
}

/**
 * 去除区块首尾的空行
 * @param lines 区块行
 * @returns 去除边缘空行后的行列表
 */
function trimBlankEdges(lines: string[]): string[] {
    let start = 0;
    let end = lines.length;
    while (start < end && lines[start]!.trim() === "") {
        start++;
    }
    while (end > start && lines[end - 1]!.trim() === "") {
        end--;
    }
    return lines.slice(start, end);
}

/**
 * 将开放待办移动到已完成分区
 * @param target 待办文档路径
 * @param options 待办标识、发布版本和完成日期
 * @returns 待办变更结果
 */
export function completeTodo(
    target: string,
    options: {id: string; version: string; date: string},
): TodoMutationResult {
    const id = validateText(options.id, "id");
    if (!ID_PATTERN.test(id)) {
        throw new Error(`invalid TODO id '${id}'`);
    }
    const version = validateText(options.version, "version");
    if (!isValidReleaseVersion(version)) {
        throw new Error(`version must use canonical X.Y.Z (got '${version}')`);
    }
    const date = validateDate(options.date);
    return withFileLock(target, "TODOS.md", () => {
        cleanupTodosTemps(target);
        const {content, parsed, mode} = ensureCanonical(target);
        const item = parsed.items.find((candidate) => candidate.id === id);
        if (!item) {
            throw new Error(`TODO '${id}' was not found`);
        }
        if (item.state === "completed") {
            const expected = `v${version} (${date})`;
            if (item.fields.get("Completed")?.value !== expected) {
                throw new Error(`completed TODO '${item.id}' conflicts with version or date`);
            }
            return {id: item.id, changed: false, state: "completed"};
        }
        if (!item.fields.has("Fixed")) {
            throw new Error(`TODO '${item.id}' must be annotated fixed before completion`);
        }

        // 只去掉解析出的 Fixed 和 Completed 字段行，代码块里的同名示例照原样保留
        const fieldLines = new Set(["Fixed", "Completed"].flatMap((name) => {
            const field = item.fields.get(name);
            return field ? [field.line] : [];
        }));
        let block = trimBlankEdges(parsed.lines.slice(item.start, item.end));
        block = block.filter((_line, offset) => !fieldLines.has(item.start + offset));
        block.push(`**Completed:** v${version} (${date})`);

        const lines = [...parsed.lines];
        lines.splice(item.start, item.end - item.start);
        let reparsed = parseContent(serialize(lines, "\n"));
        if (item.component) {
            const oldBounds = componentBounds(reparsed, item.component);
            if (oldBounds) {
                const body = lines.slice(oldBounds.start + 1, oldBounds.end);
                if (body.every((line) => line.trim() === "")) {
                    lines.splice(oldBounds.start, oldBounds.end - oldBounds.start);
                }
            }
        }
        reparsed = parseContent(serialize(lines, "\n"));
        const existingCompleted = reparsed.items.filter((candidate) =>
            candidate.state === "completed"
        );
        if (existingCompleted.length === 0 && lines[reparsed.completedLine + 1] !== "") {
            lines.splice(reparsed.completedLine + 1, 0, "");
        }
        if (lines[lines.length - 1]!.trim() !== "") {
            lines.push("");
        }
        lines.push(...block);
        const next = serialize(sortCompletedItems(lines), "\n", true);
        const checked = parseContent(next);
        if (checked.errors.length > 0) {
            throw new Error(`refusing invalid TODO completion: ${checked.errors.join("; ")}`);
        }
        if (next === content) {
            return {id: item.id, changed: false, state: "completed"};
        }
        publishTodos(target, next, mode);
        return {id: item.id, changed: true, state: "completed"};
    });
}

/**
 * 校验整理输入里的一条待办并算出它的编号
 * @param item 整理输入里的一条待办
 * @returns 待办编号和校验后的字段
 */
function reorganizeItem(item: TodoReorganizeFields): {id: string; input: TodoInput} {
    if ((item.id === undefined) === (item.sourceKey === undefined)) {
        throw new Error("each reorganized TODO needs exactly one of id or sourceKey");
    }
    const input = validateInput({...item, sourceKey: item.sourceKey ?? item.id!});
    if (item.id === undefined) {
        return {id: todoId(input.component, input.sourceKey), input};
    }
    const id = validateText(item.id, "id");
    if (!ID_PATTERN.test(id)) {
        throw new Error(`invalid TODO id '${id}'`);
    }
    return {id, input};
}

/**
 * 按正式结构重写格式有误的待办文件
 * @param target 待办文档路径
 * @param reorganize 整理后的全部未完成和已完成待办
 * @returns 是否发生变更及最终状态
 */
export function reorganizeTodos(
    target: string,
    reorganize: TodosReorganizeInput,
): {changed: boolean; status: "canonical"} {
    const open = reorganize.open.map((item) => {
        const {id, input} = reorganizeItem(item);
        const lines = itemLines(id, input);
        if (item.fixed) {
            const fixed = `${validateText(item.fixed.skill, "fixed skill")} on ${validateText(item.fixed.branch, "fixed branch")} (${validateDate(item.fixed.date)}), pending ship`;
            if (!isValidFixedValue(fixed)) {
                throw new Error(`invalid Fixed value for TODO '${id}'`);
            }
            lines.push(`**Fixed:** ${fixed}`);
        }
        return {id, input, lines};
    });
    const completed = reorganize.completed.map((item) => {
        const {id, input} = reorganizeItem(item);
        const version = validateText(item.version, "version");
        if (!isValidReleaseVersion(version)) {
            throw new Error(`version must use canonical X.Y.Z (got '${version}')`);
        }
        const value = `v${version} (${validateDate(item.date)})`;
        return {id, input, value, lines: [...itemLines(id, input), `**Completed:** ${value}`]};
    });
    /**
     * 按码点顺序比较两个字符串
     * @param left 左侧字符串
     * @param right 右侧字符串
     * @returns 排序结果
     */
    const compare = (left: string, right: string): number => (left === right ? 0 : left < right ? -1 : 1);
    open.sort((left, right) => compare(left.input.component, right.input.component)
        || PRIORITY_RANK.get(left.input.priority)! - PRIORITY_RANK.get(right.input.priority)!
        || compare(left.input.title, right.input.title)
        || compare(left.id, right.id));
    completed.sort((left, right) => compare(left.value, right.value)
        || compare(left.input.title, right.input.title)
        || compare(left.id, right.id));
    const lines = ["# TODOS", ""];
    let component: string | null = null;
    for (const item of open) {
        if (item.input.component !== component) {
            component = item.input.component;
            lines.push(`## ${component}`, "");
        }
        lines.push(...item.lines, "");
    }
    lines.push("## Completed");
    for (const item of completed) {
        lines.push("", ...item.lines);
    }
    const next = serialize(lines, "\n", true);
    const checked = parseContent(next);
    if (checked.errors.length > 0) {
        throw new Error(`refusing invalid TODOS.md reorganization: ${checked.errors.join("; ")}`);
    }
    return withFileLock(target, "TODOS.md", () => {
        cleanupTodosTemps(target);
        const file = readTodosFile(target);
        if (file === null) {
            throw new Error("TODOS.md is missing; reorganize only rewrites a malformed existing file");
        }
        if (parsedStatus(file.parsed) === "canonical") {
            return {changed: false, status: "canonical"};
        }
        publishTodos(target, next, file.mode);
        return {changed: true, status: "canonical"};
    });
}

/**
 * 统计开放和已完成待办及各优先级数量
 * @param target 待办文档路径
 * @returns 待办统计结果
 */
export function todoStats(target: string): TodoStats {
    const {parsed} = ensureCanonical(target);
    const priorities: Record<TodoPriority, number> = {P0: 0, P1: 0, P2: 0, P3: 0, P4: 0};
    let open = 0;
    let completed = 0;
    for (const item of parsed.items) {
        if (item.state === "completed") {
            completed++;
        } else {
            open++;
            priorities[item.fields.get("Priority")!.value as TodoPriority]++;
        }
    }
    return {open, completed, priorities};
}
