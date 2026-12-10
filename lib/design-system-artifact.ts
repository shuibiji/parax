/**
 * @fileoverview 校验解析并写入项目设计系统产物
 */

import {lstatSync, readFileSync} from "node:fs";

import {readDesignApproval} from "./design-artifact.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 设计系统产物要求的二级标题顺序
export const DESIGN_SYSTEM_HEADINGS = [
    "Product Context",
    "Aesthetic Direction",
    "Typography",
    "Color",
    "Spacing",
    "Layout",
    "Motion",
    "Decisions Log",
] as const;

/**
 * 已解析的设计系统产物
 */
export interface ParsedDesignSystem {
    project: string;
    content: string;
    sections: Map<string, string>;
}

/**
 * 设计系统语义输入
 */
export interface DesignSystemInput {
    project: string;
    product_context: string;
    aesthetic_direction: string;
    typography: string;
    color: string;
    spacing: string;
    layout: string;
    motion: string;
    decision: {
        date: string;
        decision: string;
        rationale: string;
    };
}

// 设计系统语义输入的固定字段
const DESIGN_SYSTEM_INPUT_FIELDS = [
    "project",
    "product_context",
    "aesthetic_direction",
    "typography",
    "color",
    "spacing",
    "layout",
    "motion",
    "decision",
] as const;
// 设计决策输入的固定字段
const DESIGN_DECISION_FIELDS = ["date", "decision", "rationale"] as const;

/**
 * 设计系统产物检查结果
 */
export type DesignSystemInspection =
    | {status: "missing"}
    | {status: "canonical"; design: ParsedDesignSystem}
    | {status: "invalid"; errors: string[]};

/**
 * Markdown 标题位置
 */
interface Heading {
    level: 1 | 2;
    title: string;
    start: number;
    bodyStart: number;
    end: number;
}

/**
 * 提取围栏代码块外的一二级标题
 * @param content Markdown 内容
 * @returns 标题位置列表
 */
function headings(content: string): Heading[] {
    const found: Array<Omit<Heading, "end">> = [];
    let fence: {char: string; length: number} | null = null;
    let start = 0;
    while (start <= content.length) {
        const newline = content.indexOf("\n", start);
        const lineEnd = newline < 0 ? content.length : newline;
        const line = content.slice(start, lineEnd);
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker) {
            const char = marker[1]![0]!;
            const length = marker[1]!.length;
            if (!fence) {
                fence = {char, length};
            } else if (
                fence.char === char
                && length >= fence.length
                && marker[2]!.trim() === ""
            ) {
                fence = null;
            }
        } else if (!fence) {
            const matched = /^(#{1,2})\s+(.+?)\s*$/.exec(line);
            if (matched) {
                found.push({
                    level: matched[1]!.length as 1 | 2,
                    title: matched[2]!,
                    start,
                    bodyStart: newline < 0 ? content.length : newline + 1,
                });
            }
        }
        if (newline < 0) {
            break;
        }
        start = newline + 1;
    }
    if (fence) {
        throw new Error("invalid DESIGN.md: file contains an unclosed Markdown fence");
    }
    return found.map((heading, index) => ({
        ...heading,
        end: found[index + 1]?.start ?? content.length,
    }));
}

/**
 * 解析并规范化设计系统产物
 * @param content Markdown 内容
 * @returns 已解析设计系统
 */
export function parseDesignSystem(content: string): ParsedDesignSystem {
    const normalized = content.replaceAll("\r\n", "\n");
    if (normalized.includes("\0") || normalized.includes("\r")) {
        throw new Error("invalid DESIGN.md: file contains NUL or a bare carriage return");
    }
    const canonical = `${normalized.trimEnd()}\n`;
    const all = headings(canonical);
    const errors: string[] = [];
    const titles = all.filter((heading) => heading.level === 1);
    if (
        titles.length !== 1
        || titles[0]?.start !== 0
        || !titles[0]?.title.startsWith("Design System — ")
        || titles[0].title.slice("Design System — ".length).trim() === ""
    ) {
        errors.push("the file must start with exactly one '# Design System — <Project>' title");
    } else if (
        canonical[titles[0]!.bodyStart] !== "\n"
        || canonical[titles[0]!.bodyStart + 1] === "\n"
    ) {
        errors.push("the design system title must be followed by one blank line");
    }
    const headingsInOrder = all.filter((heading) => heading.level === 2);
    if (headingsInOrder.length !== DESIGN_SYSTEM_HEADINGS.length
        || DESIGN_SYSTEM_HEADINGS.some((title, index) => headingsInOrder[index]?.title !== title)) {
        errors.push(`the file must contain only the eight fixed sections in their required order: ${DESIGN_SYSTEM_HEADINGS.join(", ")}`);
    }
    const sections = new Map<string, string>();
    for (const heading of headingsInOrder) {
        const body = canonical.slice(heading.bodyStart, heading.end);
        const section = body.trim();
        sections.set(heading.title, section);
        if (!section) {
            errors.push(`'## ${heading.title}' cannot be empty`);
        } else if (body.startsWith("\n")) {
            errors.push(`'## ${heading.title}' body must start on the next line`);
        }
        if (heading.title !== "Decisions Log") {
            if (!body.endsWith("\n\n") || body.endsWith("\n\n\n")) {
                errors.push(`'## ${heading.title}' must end with one blank line before the next section`);
            }
            continue;
        }
        const lines = body.trimEnd().split("\n").map((line) => line.replace(/^ {0,3}/, "").trimEnd());
        sections.set(heading.title, lines.join("\n"));
        if (
            lines[0] !== "| Date | Decision | Rationale |"
            || lines[1] !== "|------|----------|-----------|"
            || lines.length < 3
        ) {
            errors.push("'## Decisions Log' must contain the three-column table and at least one decision");
        } else {
            const malformed = lines.slice(2).some((line) => {
                const row = /^\| (\d{4}-\d{2}-\d{2}) \| ([^|]+) \| ([^|]+) \|$/.exec(line);
                return row === null
                    || !isCalendarDate(row[1]!)
                    || row[2]!.trim() !== row[2]
                    || row[3]!.trim() !== row[3];
            });
            if (malformed) {
                errors.push("'## Decisions Log' contains a malformed decision row");
            }
        }
    }
    if (errors.length > 0) {
        throw new Error(`invalid DESIGN.md: ${errors.join("; ")}`);
    }
    return {
        project: titles[0]!.title.slice("Design System — ".length).trim(),
        content: canonical,
        sections,
    };
}

/**
 * 检查未知值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 检查对象是否恰好包含指定字段
 * @param value 待检查对象
 * @param fields 固定字段
 * @param label 错误标签
 */
function assertInputFields(
    value: Record<string, unknown>,
    fields: readonly string[],
    label: string,
): void {
    if (Object.keys(value).length !== fields.length || fields.some((field) => !Object.hasOwn(value, field))) {
        throw new Error(`${label} must contain exactly ${fields.join(", ")}`);
    }
}

/**
 * 校验设计系统语义文本
 * @param value 待检查值
 * @param label 字段名称
 * @param singleLine 是否只允许单行
 * @returns 校验后的文本
 */
function designInputText(value: unknown, label: string, singleLine = false): string {
    if (
        typeof value !== "string"
        || value.length === 0
        || value.trim() !== value
        || value.includes("\0")
        || value.includes("\r")
        || (singleLine && value.includes("\n"))
    ) {
        throw new Error(`design system input ${label} is invalid`);
    }
    return value;
}

/**
 * 判断字符串是否为真实日历日期
 * @param value 日期字符串
 * @returns 是否为 YYYY-MM-DD 格式的真实日期
 */
function isCalendarDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * 严格解析设计系统语义输入
 * @param value 待解析值
 * @returns 闭合语义输入
 */
export function parseDesignSystemInput(value: unknown): DesignSystemInput {
    if (!isRecord(value)) {
        throw new Error("design system input must be an object");
    }
    assertInputFields(value, DESIGN_SYSTEM_INPUT_FIELDS, "design system input");
    if (!isRecord(value.decision)) {
        throw new Error("design system input decision must be an object");
    }
    assertInputFields(value.decision, DESIGN_DECISION_FIELDS, "design system input decision");
    const date = designInputText(value.decision.date, "decision.date", true);
    if (!isCalendarDate(date)) {
        throw new Error("design system input decision.date must be a real YYYY-MM-DD date");
    }
    const decision = designInputText(value.decision.decision, "decision.decision", true);
    const rationale = designInputText(value.decision.rationale, "decision.rationale", true);
    if (decision.includes("|") || rationale.includes("|")) {
        throw new Error("design system decision fields cannot contain table separators");
    }
    return {
        project: designInputText(value.project, "project", true),
        product_context: designInputText(value.product_context, "product_context"),
        aesthetic_direction: designInputText(value.aesthetic_direction, "aesthetic_direction"),
        typography: designInputText(value.typography, "typography"),
        color: designInputText(value.color, "color"),
        spacing: designInputText(value.spacing, "spacing"),
        layout: designInputText(value.layout, "layout"),
        motion: designInputText(value.motion, "motion"),
        decision: {date, decision, rationale},
    };
}

/**
 * 严格读取设计系统临时语义输入
 * @param path 临时 JSON 文件路径
 * @param label 错误标签
 * @returns 闭合语义输入
 */
export function readDesignSystemInputFile(
    path: string,
    label = "DESIGN_SYSTEM_STAGED",
): DesignSystemInput {
    const stat = lstatSync(path);
    if (!stat.isFile()) {
        throw new Error(`${label} must be a regular file: ${path}`);
    }
    const bytes = readFileSync(path);
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`${label} is not valid UTF-8`);
    }
    let value: unknown;
    try {
        value = JSON.parse(content) as unknown;
    } catch {
        throw new Error(`${label} must contain valid JSON`);
    }
    return parseDesignSystemInput(value);
}

/**
 * 按固定节点渲染设计系统语义输入
 * @param input 闭合语义输入
 * @param existing 可选的现有设计系统
 * @returns 规范设计系统
 */
export function renderDesignSystemInput(
    input: DesignSystemInput,
    existing: ParsedDesignSystem | null = null,
): ParsedDesignSystem {
    const canonicalInput = parseDesignSystemInput(input);
    const row = `| ${canonicalInput.decision.date} | ${canonicalInput.decision.decision} | ${canonicalInput.decision.rationale} |`;
    const rows = existing === null ? [] : existing.sections.get("Decisions Log")!.split("\n").slice(2);
    rows.push(row);
    const content = [
        `# Design System — ${canonicalInput.project}`,
        "",
        "## Product Context",
        canonicalInput.product_context,
        "",
        "## Aesthetic Direction",
        canonicalInput.aesthetic_direction,
        "",
        "## Typography",
        canonicalInput.typography,
        "",
        "## Color",
        canonicalInput.color,
        "",
        "## Spacing",
        canonicalInput.spacing,
        "",
        "## Layout",
        canonicalInput.layout,
        "",
        "## Motion",
        canonicalInput.motion,
        "",
        "## Decisions Log",
        "| Date | Decision | Rationale |",
        "|------|----------|-----------|",
        ...rows,
        "",
    ].join("\n");
    return parseDesignSystem(content);
}

/**
 * 检查设计系统文件是否存在并符合结构
 * @param target 设计系统文件路径
 * @returns 检查结果
 */
export function inspectDesignSystem(target: string): DesignSystemInspection {
    let stat;
    try {
        stat = lstatSync(target);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return {status: "missing"};
        }
        return {status: "invalid", errors: [(error as Error).message]};
    }
    if (!stat.isFile()) {
        return {status: "invalid", errors: [`DESIGN.md must be a regular file: ${target}`]};
    }
    const bytes = readFileSync(target);
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        return {status: "invalid", errors: [`DESIGN.md is not valid UTF-8: ${target}`]};
    }
    if (!content.endsWith("\n")) {
        return {status: "invalid", errors: ["DESIGN.md must end with a newline"]};
    }
    try {
        return {status: "canonical", design: parseDesignSystem(content)};
    } catch (error) {
        return {status: "invalid", errors: [(error as Error).message]};
    }
}

/**
 * 将结构化语义输入合并并发布到正式设计系统
 * @param options 目标语义输入批准目录
 * @returns 写入状态和批准方式
 */
export function writeDesignSystemInput(options: {
    target: string;
    input: DesignSystemInput;
    approvalRunDir?: string;
    textApproved?: true;
}): {
    changed: boolean;
    approvalMode: "run" | "text";
} {
    const {target, approvalRunDir, textApproved} = options;
    if (Boolean(approvalRunDir) === Boolean(textApproved)) {
        throw new Error("DESIGN.md write requires exactly one run or text approval mode");
    }
    return withFileLock(target, "DESIGN.md", () => {
        if (approvalRunDir) {
            readDesignApproval(approvalRunDir);
        }
        const inspected = inspectDesignSystem(target);
        if (inspected.status === "invalid") {
            throw new Error(`invalid existing DESIGN.md: ${inspected.errors.join("; ")}`);
        }
        const existing = inspected.status === "canonical" ? inspected.design : null;
        const design = renderDesignSystemInput(options.input, existing);
        writeFileAtomic(target, design.content, existing ? lstatSync(target).mode & 0o777 : undefined);
        return {changed: true, approvalMode: approvalRunDir ? "run" : "text"};
    });
}
