/**
 * @fileoverview 解析、校验并原子更新项目待办产物
 */
import {createHash} from "node:crypto";
import {existsSync, readFileSync} from "node:fs";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 待办工作量等级
export type TodoEffort = "S" | "M" | "L" | "XL";
// 待办优先级
export type TodoPriority = "P0" | "P1" | "P2" | "P3" | "P4";
// 待办文档检查状态
export type TodosStatus = "missing" | "canonical" | "disorganized" | "invalid";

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
}

// 待办数量统计
export interface TodoStats {
    open: number;
    completed: number;
    priorities: Record<TodoPriority, number>;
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
// 待办标识的格式约束
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{7,63}$/;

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
 * @returns 与行列表对应的活动状态
 */
function activeLines(lines: string[]): boolean[] {
    const active = new Array<boolean>(lines.length).fill(true);
    let fence: "`" | "~" | null = null;
    for (let index = 0; index < lines.length; index++) {
        const match = lines[index]!.match(/^\s{0,3}(`{3,}|~{3,})/);
        if (fence) {
            active[index] = false;
            if (match?.[1]?.startsWith(fence)) {
                fence = null;
            }
        } else if (match) {
            active[index] = false;
            fence = match[1]!.startsWith("`") ? "`" : "~";
        }
    }
    return active;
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
    const active = activeLines(lines);
    const errors: string[] = [];
    const roots = heading(lines, active, 1, "TODOS");
    const firstContent = lines.findIndex((line) => line.trim() !== "");
    if (roots.length !== 1 || roots[0] !== firstContent) {
        errors.push("the file must start with exactly one '# TODOS' heading");
    }
    const completedHeadings = heading(lines, active, 2, "Completed");
    if (completedHeadings.length !== 1) {
        errors.push("the file must contain exactly one '## Completed' heading");
    }
    const completedLine = completedHeadings[0] ?? lines.length;
    for (const index of heading(lines, active, 2)) {
        if (index > completedLine) {
            errors.push("component headings cannot appear after '## Completed'");
        }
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
        while (titleLine < lines.length && lines[titleLine]!.trim() === "") {
            titleLine++;
        }
        if (!active[titleLine] || !lines[titleLine]?.startsWith("### ")) {
            errors.push(`TODO '${marker.id}' must be followed by a level-three title`);
            titleLine = marker.line;
        }
        titleLines.add(titleLine);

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
        const fields = new Map<string, {line: number; value: string}>();
        for (let index = marker.line; index < end; index++) {
            if (!active[index]) {
                continue;
            }
            const field = lines[index]!.match(/^\*\*(What|Why|Context|Effort|Priority|Depends on|Blocked by|Fixed|Completed):\*\*\s*(.*)$/);
            if (!field) {
                continue;
            }
            if (fields.has(field[1]!)) {
                errors.push(`TODO '${marker.id}' repeats the '${field[1]}' field`);
            }
            fields.set(field[1]!, {line: index, value: field[2]!.trim()});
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
        const state = marker.line > completedLine ? "completed" : "open";
        if (state === "completed" && !fields.get("Completed")?.value) {
            errors.push(`completed TODO '${marker.id}' is missing 'Completed'`);
        }
        if (state === "open" && fields.has("Completed")) {
            errors.push(`open TODO '${marker.id}' cannot contain 'Completed'`);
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
    if (!trimmed || /[\r\n]/.test(trimmed)) {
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
    const effort = validateText(input.effort, "effort") as TodoEffort;
    const priority = validateText(input.priority, "priority") as TodoPriority;
    if (!EFFORTS.has(effort)) {
        throw new Error(`invalid effort '${effort}'`);
    }
    if (!PRIORITY_RANK.has(priority)) {
        throw new Error(`invalid priority '${priority}'`);
    }
    return {
        component: validateText(input.component, "component"),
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
 * 校验严格的世界协调时日期
 * @param value 待校验的日期文本
 * @returns 通过校验的日期文本
 */
function validateDate(value: string): string {
    const parsed = new Date(`${value}T00:00:00Z`);
    if (
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
        || Number.isNaN(parsed.valueOf())
        || parsed.toISOString().slice(0, 10) !== value
    ) {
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
    if (parsed.errors.length === 0) {
        return "canonical";
    }
    return parsed.errors.some((error) =>
        error.includes("'# TODOS'")
        || error.includes("'## Completed'")
        || error.includes("component headings"),
    ) ? "disorganized" : "invalid";
}

/**
 * 读取并确认待办文档采用规范结构
 * @param target 待办文档路径
 * @returns 原始内容和解析模型
 */
function ensureCanonical(target: string): {content: string; parsed: ParsedDocument} {
    if (!existsSync(target)) {
        throw new Error("TODOS.md is missing");
    }
    const content = readFileSync(target, "utf8");
    const parsed = parseContent(content);
    const status = parsedStatus(parsed);
    if (status !== "canonical") {
        throw new Error(`TODOS.md is ${status}: ${parsed.errors.join("; ")}`);
    }
    return {content, parsed};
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
            || left.item.title.localeCompare(right.item.title);
    });
    if (sorted.every((block, index) => block.item.id === blocks[index]!.item.id)) {
        return lines;
    }
    const replacement = sorted.flatMap((block) => block.lines);
    return [...lines.slice(0, firstStart), ...replacement, ...lines.slice(bounds.end)];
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
            const priorityLine = current.fields.get("Priority")!.line;
            updated.splice(priorityLine + 1, 0, `**${field}:** ${value}`);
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
    if (!existsSync(target)) {
        return {status: "missing", errors: []};
    }
    const parsed = parseContent(readFileSync(target, "utf8"));
    const status = parsedStatus(parsed);
    return {status, errors: status === "canonical" ? [] : parsed.errors};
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
        if (!existsSync(target)) {
            const lines = [
                "# TODOS",
                "",
                `## ${input.component}`,
                "",
                ...itemLines(id, input),
                "",
                "## Completed",
            ];
            writeFileAtomic(target, serialize(lines, "\n"));
            return {id, changed: true, state: "open"};
        }

        const {content, parsed} = ensureCanonical(target);
        const existing = parsed.items.find((item) => item.id === id);
        if (existing?.state === "completed") {
            return {id, changed: false, state: "completed"};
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
        lines = sortComponent(lines, input.component, parsed.eol);
        const next = serialize(lines, parsed.eol, true);
        if (next === content) {
            return {id, changed: false, state: "open"};
        }
        const checked = parseContent(next);
        if (checked.errors.length > 0) {
            throw new Error(`refusing invalid TODOS.md update: ${checked.errors.join("; ")}`);
        }
        writeFileAtomic(target, next);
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
    return withFileLock(target, "TODOS.md", () => {
        const {content, parsed} = ensureCanonical(target);
        const item = parsed.items.find((candidate) => candidate.id === options.id);
        if (!item) {
            throw new Error(`TODO '${options.id}' was not found`);
        }
        if (item.state === "completed") {
            return {id: item.id, changed: false, state: "completed"};
        }
        const skill = validateText(options.skill, "skill");
        const branch = validateText(options.branch, "branch");
        const date = validateDate(options.date);
        const value = `${skill} on ${branch} (${date}), pending ship`;
        const line = `**Fixed:** ${value}`;
        const lines = [...parsed.lines];
        const existing = item.fields.get("Fixed");
        if (existing) {
            lines[existing.line] = line;
        } else {
            lines.splice(item.fields.get("Priority")!.line + 1, 0, line);
        }
        const next = serialize(lines, parsed.eol, true);
        if (next === content) {
            return {id: item.id, changed: false, state: "open"};
        }
        writeFileAtomic(target, next);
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
    return withFileLock(target, "TODOS.md", () => {
        const version = validateText(options.version, "version");
        if (!/^\d+\.\d+\.\d+$/.test(version)) {
            throw new Error(`version must use X.Y.Z (got '${version}')`);
        }
        const date = validateDate(options.date);
        const {content, parsed} = ensureCanonical(target);
        const item = parsed.items.find((candidate) => candidate.id === options.id);
        if (!item) {
            throw new Error(`TODO '${options.id}' was not found`);
        }
        if (item.state === "completed") {
            return {id: item.id, changed: false, state: "completed"};
        }

        let block = trimBlankEdges(parsed.lines.slice(item.start, item.end));
        block = block.filter((line) => !/^\*\*(Fixed|Completed):\*\*/.test(line));
        const priorityLine = block.findIndex((line) => line.startsWith("**Priority:**"));
        block.splice(priorityLine + 1, 0, `**Completed:** v${version} (${date})`);

        const lines = [...parsed.lines];
        lines.splice(item.start, item.end - item.start);
        let reparsed = parseContent(serialize(lines, parsed.eol));
        if (item.component) {
            const oldBounds = componentBounds(reparsed, item.component);
            if (oldBounds) {
                const body = lines.slice(oldBounds.start + 1, oldBounds.end);
                if (body.every((line) => line.trim() === "")) {
                    lines.splice(oldBounds.start, oldBounds.end - oldBounds.start);
                }
            }
        }
        reparsed = parseContent(serialize(lines, parsed.eol));
        const insertAt = lines.length;
        if (lines.length > reparsed.completedLine + 1 && lines[lines.length - 1]!.trim() !== "") {
            lines.push("");
        }
        lines.splice(insertAt > lines.length ? lines.length : insertAt, 0, ...block);
        const next = serialize(lines, parsed.eol, true);
        const checked = parseContent(next);
        if (checked.errors.length > 0) {
            throw new Error(`refusing invalid TODO completion: ${checked.errors.join("; ")}`);
        }
        if (next === content) {
            return {id: item.id, changed: false, state: "completed"};
        }
        writeFileAtomic(target, next);
        return {id: item.id, changed: true, state: "completed"};
    });
}

/**
 * 用经过校验的暂存文档替换当前待办文档
 * @param target 当前待办文档路径
 * @param staged 暂存待办文档路径
 * @returns 是否发生变更及最终状态
 */
export function replaceTodos(target: string, staged: string): {changed: boolean; status: "canonical"} {
    return withFileLock(target, "TODOS.md", () => {
        if (!existsSync(staged)) {
            throw new Error(`staged TODOS.md does not exist: ${staged}`);
        }
        const stagedContent = readFileSync(staged, "utf8");
        const parsed = parseContent(stagedContent);
        if (parsed.errors.length > 0) {
            throw new Error(`staged TODOS.md is not canonical: ${parsed.errors.join("; ")}`);
        }
        const current = existsSync(target) ? readFileSync(target, "utf8") : null;
        if (current === stagedContent) {
            return {changed: false, status: "canonical"};
        }
        writeFileAtomic(target, stagedContent);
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
