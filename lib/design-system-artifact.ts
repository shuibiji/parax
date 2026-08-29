/**
 * @fileoverview 校验解析并写入项目设计系统产物
 */

import {createHash} from "node:crypto";
import {
    chmodSync,
    lstatSync,
    readFileSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";

import {readDesignApproval} from "./design-artifact.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
import {extractProposedDesign} from "./plan-artifact.ts";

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

// 设计系统产物允许的最大字节数
const MAX_DESIGN_SYSTEM_BYTES = 512 * 1024;
// 原子替换中断后可能留下的临时文件后缀
const DESIGN_SYSTEM_TEMP_SUFFIX = /^DESIGN\.md\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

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
 * 校验设计系统产物的规范字节
 * @param content Markdown 内容
 */
function assertCanonicalDesignBytes(content: string): void {
    if (Buffer.byteLength(content, "utf8") > MAX_DESIGN_SYSTEM_BYTES) {
        throw new Error("invalid DESIGN.md: file exceeds the 512 KiB limit");
    }
    if (content.includes("\0")) {
        throw new Error("invalid DESIGN.md: file contains NUL");
    }
    if (content.includes("\r")) {
        throw new Error("invalid DESIGN.md: file must use LF line endings");
    }
    if (!content.endsWith("\n") || content.endsWith("\n\n")) {
        throw new Error("invalid DESIGN.md: file must end with exactly one newline");
    }
}

/**
 * 检查 Markdown 代码围栏是否闭合
 * @param content Markdown 内容
 */
function assertClosedDesignFences(content: string): void {
    let fence: {char: string; length: number} | null = null;
    for (const line of content.split("\n")) {
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (!marker) {
            continue;
        }
        const token = marker[1]!;
        if (fence === null) {
            fence = {char: token[0]!, length: token.length};
        } else if (
            token[0] === fence.char
            && token.length >= fence.length
            && marker[2]!.trim() === ""
        ) {
            fence = null;
        }
    }
    if (fence !== null) {
        throw new Error("invalid DESIGN.md: file contains an unclosed Markdown fence");
    }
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
        const line = content.slice(start, lineEnd).replace(/\r$/, "");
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
    return found.map((heading, index) => ({
        ...heading,
        end: found[index + 1]?.start ?? content.length,
    }));
}

/**
 * 返回设计系统产物的结构错误
 * @param content Markdown 内容
 * @returns 结构错误列表
 */
function designErrors(content: string): string[] {
    const errors: string[] = [];
    try {
        if (Buffer.byteLength(content, "utf8") > MAX_DESIGN_SYSTEM_BYTES) {
            throw new Error("file exceeds the 512 KiB limit");
        }
        if (content.includes("\0")) {
            throw new Error("file contains NUL");
        }
        assertClosedDesignFences(content);
    } catch (error) {
        return [(error as Error).message.replace(/^invalid DESIGN\.md:\s*/, "")];
    }
    const all = headings(content);
    const titles = all.filter((heading) => heading.level === 1);
    if (
        titles.length !== 1
        || titles[0]?.start !== 0
        || !titles[0]?.title.startsWith("Design System — ")
        || titles[0].title.slice("Design System — ".length).trim() === ""
    ) {
        errors.push("the file must start with exactly one '# Design System — <Project>' title");
    } else if (
        content[titles[0]!.bodyStart] !== "\n"
        || content[titles[0]!.bodyStart + 1] === "\n"
    ) {
        errors.push("the design system title must be followed by one blank line");
    }
    const sections = all.filter((heading) => heading.level === 2);
    const actualHeadings = sections.map((heading) => heading.title);
    if (
        actualHeadings.length !== DESIGN_SYSTEM_HEADINGS.length
        || actualHeadings.some((title, index) => title !== DESIGN_SYSTEM_HEADINGS[index])
    ) {
        errors.push("the file must contain only the eight fixed sections in their required order");
    }
    const byTitle = new Map<string, Heading[]>();
    for (const section of sections) {
        byTitle.set(section.title, [...(byTitle.get(section.title) ?? []), section]);
    }
    let prior = -1;
    for (const required of DESIGN_SYSTEM_HEADINGS) {
        const matches = byTitle.get(required) ?? [];
        if (matches.length !== 1) {
            errors.push(`the file must contain exactly one '## ${required}' section`);
            continue;
        }
        const index = sections.indexOf(matches[0]!);
        if (index <= prior) {
            errors.push(`'## ${required}' is out of order`);
        }
        prior = index;
        const body = content.slice(matches[0]!.bodyStart, matches[0]!.end);
        if (!body.trim()) {
            errors.push(`'## ${required}' cannot be empty`);
            continue;
        }
        if (body.startsWith("\n")) {
            errors.push(`'## ${required}' body must start on the next line`);
        }
        if (
            required !== "Decisions Log"
            && (!body.endsWith("\n\n") || body.endsWith("\n\n\n"))
        ) {
            errors.push(`'## ${required}' must end with one blank line before the next section`);
        }
    }
    const decisions = byTitle.get("Decisions Log")?.[0];
    if (decisions) {
        const lines = content.slice(decisions.bodyStart, decisions.end)
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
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
    return errors;
}

/**
 * 解析并规范化设计系统产物
 * @param content Markdown 内容
 * @returns 已解析设计系统
 */
export function parseDesignSystem(content: string): ParsedDesignSystem {
    const normalized = content.replaceAll("\r\n", "\n");
    const errors = designErrors(normalized);
    if (errors.length > 0) {
        throw new Error(`invalid DESIGN.md: ${errors.join("; ")}`);
    }
    const canonical = `${normalized.trimEnd()}\n`;
    const all = headings(canonical);
    const title = all.find((heading) => heading.level === 1)!;
    const sections = new Map<string, string>();
    for (const heading of all.filter((item) => item.level === 2)) {
        sections.set(heading.title, canonical.slice(heading.bodyStart, heading.end).trim());
    }
    return {
        project: title.title.slice("Design System — ".length).trim(),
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
 * 校验对象字段闭集
 * @param value 待检查对象
 * @param fields 固定字段
 * @param label 错误标签
 */
function assertInputFields(
    value: Record<string, unknown>,
    fields: readonly string[],
    label: string,
): void {
    const actual = Object.keys(value);
    const unknown = actual.filter((field) => !fields.includes(field));
    const missing = fields.filter((field) => !Object.hasOwn(value, field));
    if (unknown.length > 0 || missing.length > 0) {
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
        || Buffer.byteLength(value) > 64 * 1024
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
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`${label} must be a regular file: ${path}`);
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength > MAX_DESIGN_SYSTEM_BYTES) {
        throw new Error(`${label} exceeds the 512 KiB limit`);
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`${label} is not valid UTF-8`);
    }
    if (
        !content.endsWith("\n")
        || content.endsWith("\n\n")
        || content.includes("\r")
        || content.includes("\0")
    ) {
        throw new Error(`${label} must use canonical JSON file bytes`);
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
    if (existing !== null && existing.project !== canonicalInput.project) {
        throw new Error("DESIGN.md project name cannot change");
    }
    const row = `| ${canonicalInput.decision.date} | ${canonicalInput.decision.decision} | ${canonicalInput.decision.rationale} |`;
    const rows = existing === null ? [] : decisionRows(existing);
    if (!rows.includes(row)) {
        rows.push(row);
    }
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
 * 提取设计决策表中的数据行
 * @param design 已解析设计系统
 * @returns 保持原顺序的决策行
 */
function decisionRows(design: ParsedDesignSystem): string[] {
    return design.sections.get("Decisions Log")!
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(2);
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
    if (stat.isSymbolicLink() || !stat.isFile()) {
        return {status: "invalid", errors: [`DESIGN.md must be a regular file: ${target}`]};
    }
    const bytes = readFileSync(target);
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        return {status: "invalid", errors: [`DESIGN.md is not valid UTF-8: ${target}`]};
    }
    try {
        assertCanonicalDesignBytes(content);
    } catch (error) {
        return {status: "invalid", errors: [(error as Error).message]};
    }
    const errors = designErrors(content);
    return errors.length > 0
        ? {status: "invalid", errors}
        : {status: "canonical", design: parseDesignSystem(content)};
}

/**
 * 计算规范化设计系统内容摘要
 * @param content Markdown 内容
 * @returns SHA-256 摘要
 */
export function designSystemDigest(content: string): string {
    return createHash("sha256").update(parseDesignSystem(content).content).digest("hex");
}

/**
 * 对照仓库设计系统与计划中的提案
 * @param options 仓库文件路径和计划文本
 * @returns 两个来源的状态内容与错误
 */
export function resolveDesignSystemSources(options: {
    rootPath: string;
    planText: string | null;
}): {
    status: "none" | "root-only" | "plan-only" | "match" | "conflict" | "invalid";
    root: ParsedDesignSystem | null;
    proposed: ParsedDesignSystem | null;
    errors: string[];
} {
    const errors: string[] = [];
    let root: ParsedDesignSystem | null = null;
    const inspected = inspectDesignSystem(options.rootPath);
    if (inspected.status === "canonical") {
        root = inspected.design;
    } else if (inspected.status === "invalid") {
        errors.push(...inspected.errors.map((error) => `root: ${error}`));
    }

    let proposed: ParsedDesignSystem | null = null;
    if (options.planText !== null) {
        try {
            const content = extractProposedDesign(options.planText);
            if (content !== null) {
                proposed = parseDesignSystem(content);
            }
        } catch (error) {
            errors.push(`plan: ${(error as Error).message}`);
        }
    }
    if (errors.length > 0) {
        return {status: "invalid", root, proposed, errors};
    }
    if (!root && !proposed) {
        return {status: "none", root, proposed, errors};
    }
    if (root && !proposed) {
        return {status: "root-only", root, proposed, errors};
    }
    if (!root && proposed) {
        return {status: "plan-only", root, proposed, errors};
    }
    return {
        status: designSystemDigest(root!.content) === designSystemDigest(proposed!.content)
            ? "match"
            : "conflict",
        root,
        proposed,
        errors,
    };
}

/**
 * 校验正式设计系统路径
 * @param target 目标文件路径
 * @returns 规范绝对路径
 */
function canonicalDesignSystemTarget(target: string): string {
    const canonical = resolve(target);
    if (
        !isAbsolute(target)
        || canonical !== target
        || basename(target) !== "DESIGN.md"
    ) {
        throw new Error(`design system target must be an absolute canonical DESIGN.md path: ${target}`);
    }
    return canonical;
}

/**
 * 清理中断后留下的已知原子临时文件
 * @param target 正式设计系统路径
 */
function cleanupDesignSystemTemps(target: string): void {
    const directory = dirname(target);
    for (const name of readdirSync(directory)) {
        if (DESIGN_SYSTEM_TEMP_SUFFIX.test(name)) {
            rmSync(join(directory, name), {force: true});
        }
    }
}

/**
 * 校验批准记录后原子写入设计系统文件
 * @param options 目标内容批准目录和可选当前摘要
 * @returns 写入状态内容摘要和批准运行编号
 */
export function writeDesignSystem(options: {
    target: string;
    content: string;
    approvalRunDir?: string;
    textApproved?: true;
    expectedCurrentDigest?: string;
}): {
    changed: boolean;
    digest: string;
    approvalMode: "run" | "text";
    approvalRunId: string | null;
} {
    const target = canonicalDesignSystemTarget(options.target);
    const design = parseDesignSystem(options.content);
    if ((options.approvalRunDir ? 1 : 0) + (options.textApproved ? 1 : 0) !== 1) {
        throw new Error("DESIGN.md write requires exactly one run or text approval mode");
    }
    const approval = options.approvalRunDir
        ? readDesignApproval(options.approvalRunDir)
        : null;
    if (
        approval !== null
        && approval.kind !== "consultation"
        && approval.kind !== "plan-review"
    ) {
        throw new Error(`design system approval cannot come from ${approval.kind}`);
    }
    const approvalMode = approval === null ? "text" : "run";
    const approvalRunId = approval?.runId ?? null;
    const digest = designSystemDigest(design.content);
    return withFileLock(target, "DESIGN.md", () => {
        cleanupDesignSystemTemps(target);
        const inspected = inspectDesignSystem(target);
        if (inspected.status === "invalid") {
            throw new Error(`invalid existing DESIGN.md: ${inspected.errors.join("; ")}`);
        }
        if (inspected.status === "canonical") {
            const current = inspected.design;
            const currentDigest = designSystemDigest(current.content);
            if (currentDigest === digest) {
                return {changed: false, digest, approvalMode, approvalRunId};
            }
            if (!options.expectedCurrentDigest || options.expectedCurrentDigest !== currentDigest) {
                throw new Error("DESIGN.md conflicts with the approved content; the current digest must be confirmed");
            }
            const previousDecisions = decisionRows(current);
            const nextDecisions = decisionRows(design);
            if (previousDecisions.some((row, index) => nextDecisions[index] !== row)) {
                throw new Error("DESIGN.md must preserve existing Decisions Log rows in order");
            }
            if (nextDecisions.length === previousDecisions.length) {
                throw new Error("DESIGN.md updates must append a Decisions Log row");
            }
        }
        const mode = inspected.status === "missing"
            ? 0o600
            : lstatSync(target).mode & 0o777;
        writeFileAtomic(target, design.content, mode);
        chmodSync(target, mode);
        const verified = inspectDesignSystem(target);
        if (
            verified.status !== "canonical"
            || designSystemDigest(verified.design.content) !== digest
        ) {
            throw new Error(`DESIGN.md failed strict readback: ${target}`);
        }
        return {changed: true, digest, approvalMode, approvalRunId};
    });
}

/**
 * 将结构化语义输入合并并发布到正式设计系统
 * @param options 目标语义输入批准目录和可选当前摘要
 * @returns 写入状态内容摘要和批准运行编号
 */
export function writeDesignSystemInput(options: {
    target: string;
    input: DesignSystemInput;
    approvalRunDir?: string;
    textApproved?: true;
    expectedCurrentDigest?: string;
}): {
    changed: boolean;
    digest: string;
    approvalMode: "run" | "text";
    approvalRunId: string | null;
} {
    const target = canonicalDesignSystemTarget(options.target);
    const inspected = inspectDesignSystem(target);
    if (inspected.status === "invalid") {
        throw new Error(`invalid existing DESIGN.md: ${inspected.errors.join("; ")}`);
    }
    const design = renderDesignSystemInput(
        options.input,
        inspected.status === "canonical" ? inspected.design : null,
    );
    return writeDesignSystem({
        target,
        content: design.content,
        ...(options.approvalRunDir
            ? {approvalRunDir: options.approvalRunDir}
            : {}),
        ...(options.textApproved ? {textApproved: true as const} : {}),
        ...(options.expectedCurrentDigest
            ? {expectedCurrentDigest: options.expectedCurrentDigest}
            : {}),
    });
}
