/**
 * @fileoverview 管理设计审查主报告与回归基线
 */

import {lstatSync, mkdirSync, realpathSync} from "node:fs";
import {basename, dirname, isAbsolute, join, resolve, sep} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

import {validateBrowserUrl} from "../browser/browser-commands.ts";
import {readImageMetadata} from "../image-metadata.ts";
import type {Database} from "bun:sqlite";
import {type DesignRow, findProject, projectStateDir, withParaxDbReadOnly} from "../db";
import {designScope, designRow, saveDesign} from "./design-artifact.ts";
import {projectPlanRef, readPlanning, writePlanning} from "../artifacts/plan-artifact.ts";
import {sanitizeBranch, slugify} from "../../bin/parax-slug.ts";

// 需要从 URL 中遮蔽的敏感查询键
const SENSITIVE_QUERY_KEY = /auth|code|credential|key|password|secret|session|signature|token/i;

/**
 * 判断值是否为普通记录对象
 *
 * @param value 待检查的值
 * @returns 值是否为非数组对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 遮蔽 URL 查询参数和片段中的敏感值
 *
 * @param value 待处理的浏览器 URL
 * @param inDescription 是否保留页面说明中无敏感值的原文
 * @returns 已遮蔽敏感值的 URL
 */
function redactUrl(value: string, inDescription = false): string {
    const url = inDescription ? URL.parse(value) : new URL(validateBrowserUrl(value));
    if (!url) {
        return value;
    }
    const original = url.href;
    url.username = "";
    url.password = "";
    for (const key of [...url.searchParams.keys()]) {
        if (SENSITIVE_QUERY_KEY.test(key)) {
            url.searchParams.set(key, "[REDACTED]");
        }
    }
    const hash = url.hash.slice(1);
    const route = /^\/[^?]*\??/.exec(hash)?.[0] ?? "";
    const fragment = new URLSearchParams(hash.slice(route.length));
    let changed = false;
    for (const key of [...fragment.keys()]) {
        if (!SENSITIVE_QUERY_KEY.test(key)) {
            continue;
        }
        fragment.set(key, "[REDACTED]");
        changed = true;
    }
    if (changed) {
        url.hash = route + fragment.toString();
    }
    return inDescription && url.href === original ? value : url.href;
}

// 主报告的固定节点顺序
const REPORT_SECTIONS = [
    "Scope", "First Impression", "Inferred Design System", "Interaction Flows",
    "Cross-Page Consistency", "Findings", "Scores", "Regression", "Quick Wins", "Summary", "PR Summary",
] as const;
// 十个审查维度及显示名称和权重
const REPORT_CATEGORIES = {
    hierarchy: ["Visual Hierarchy", 15], typography: ["Typography", 15], spacing: ["Spacing & Layout", 15],
    color: ["Color & Contrast", 10], interaction: ["Interaction States", 10], responsive: ["Responsive", 10],
    content: ["Content Quality", 10], aiSlop: ["AI Slop", 5], motion: ["Motion", 5], performance: ["Performance Feel", 5],
} as const;
// 问题的固定标签及对应语义字段
const FINDING_LABELS = {
    title: "Title", impact: "Impact", category: "Category", page: "Page", evidence: "Evidence",
    fixStatus: "Fix Status", commitSha: "Commit SHA", filesChanged: "Files Changed", before: "Before", after: "After",
} as const;
// 问题的固定正文节点
const FINDING_BODIES = {observation: "Observation", recommendation: "Recommendation", fixResult: "Fix Result"} as const;
// 截图字段在报告中使用可打开的文件链接
const SCREENSHOT_LISTS = ["evidence", "before", "after"];
// 标签下使用列表的字段
const FINDING_LISTS = [...SCREENSHOT_LISTS, "filesChanged"];

// 修复前与修复后使用相同的评分结构
interface ReportGrades {
    designScore: string;
    aiSlopScore: string;
    categoryGrades: Record<keyof typeof REPORT_CATEGORIES, string>;
}

// 每个问题的语义数据
interface ReportFinding {
    id: string;
    title: string;
    impact: "high" | "medium" | "polish";
    category: keyof typeof REPORT_CATEGORIES;
    page: string;
    evidence: string[];
    observation: string;
    recommendation: string;
    fixStatus?: "verified" | "best-effort" | "reverted" | "deferred";
    commitSha?: string;
    filesChanged?: string[];
    before?: string[];
    after?: string[];
    fixResult?: string;
}

// 回归比较所需的六字段初始记录
interface ReportBaseline extends ReportGrades {
    date: string;
    url: string;
    findings: Array<Pick<ReportFinding, "id" | "title" | "impact" | "category">>;
}

// 主报告的准确路径、原文及已完成节点
interface ReportSnapshot {
    reportPath: string;
    content: string;
    sections: Record<string, string>;
    findings: ReportFinding[];
    scores: {baseline: ReportGrades; final: ReportGrades | null; rationale: string} | null;
}

// Markdown 实际标题的行边界
interface ReportHeading {
    level: number;
    title: string;
    start: number;
    body: number;
    end: number;
}

/**
 * 定位报告中的实际标题并忽略引用和代码示例
 * @param content 完整 Markdown
 */
function reportHeadings(content: string): ReportHeading[] {
    const headings: ReportHeading[] = [];
    let fence: {char: string; length: number} | null = null;
    let comment = false;
    const lines = content.split("\n");
    for (const [index, line] of lines.entries()) {
        if (comment || /^ {0,3}<!--/.test(line)) {
            comment = !line.includes("-->");
            continue;
        }
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker) {
            if (fence === null) {
                fence = {char: marker[1]![0]!, length: marker[1]!.length};
            } else if (marker[1]![0] === fence.char && marker[1]!.length >= fence.length && !marker[2]!.trim()) {
                fence = null;
            }
            continue;
        }
        if (fence !== null) {
            continue;
        }
        const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
        if (heading) {
            headings.push({level: heading[1]!.length, title: heading[2]!, start: index, body: index + 1, end: lines.length});
        }
    }
    if (fence !== null || comment) {
        throw new Error("design report has an unclosed Markdown fence or comment");
    }
    for (const [index, heading] of headings.entries()) {
        heading.end = headings.slice(index + 1).find((next) => next.level <= heading.level)?.start ?? lines.length;
    }
    return headings;
}

/**
 * 校验封闭语义对象的字段
 * @param value 待校验值
 * @param required 必需字段
 * @param optional 可选字段
 */
function reportObject(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
    if (!isRecord(value) || !required.every((key) => Object.hasOwn(value, key))
        || Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))) {
        throw new Error(`design report requires fields: ${required.join(", ")}; optional: ${optional.join(", ")}`);
    }
    return value;
}

/**
 * 校验非空语义文本
 * @param value 待校验值
 */
function reportText(value: unknown): string {
    if (typeof value !== "string" || !value.trim() || value.includes("\0")) {
        throw new Error("design report text must be non-empty");
    }
    return value.replaceAll("\r\n", "\n").trim();
}

/**
 * 将标签值转义为单行 Markdown 并保留原字符
 * @param value 标签语义值
 */
function reportInline(value: unknown): string {
    return reportText(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;").replaceAll("\n", "&#10;").replace(/([\\`*_\[\]#|])/g, "\\$1");
}

/**
 * 读取标签值的原始语义
 * @param value 已转义的标签值
 */
function reportUnescape(value: string): string {
    return value.replace(/\\([\\`*_\[\]#|])/g, "$1").replaceAll("&#10;", "\n")
        .replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&amp;", "&");
}

/**
 * 保留正文而不让正文标题接管固定节点
 * @param value 模型提供的正文
 * @param level 所在固定节点的标题级别
 */
function reportBody(value: unknown, level: number): string {
    const text = reportText(value);
    const lines = text.split("\n");
    for (const heading of reportHeadings(text)) {
        if (heading.level <= level) {
            lines[heading.start] = lines[heading.start]!.replace(/^( {0,3})#/, "$1\\#");
        }
    }
    return lines.join("\n");
}

/**
 * 校验真实截图路径和图片内容
 * @param value 截图路径列表
 * @param reportPath 本次主报告的路径
 */
function reportImages(value: unknown, reportPath: string): string[] {
    if (!Array.isArray(value) || value.length === 0) {
        throw new Error("design report requires at least one actual screenshot");
    }
    return value.map((path) => {
        if (typeof path !== "string" || !isAbsolute(path) || path !== resolve(path) || !lstatSync(path).isFile()) {
            throw new Error("design report screenshot must be an exact regular file");
        }
        const directory = dirname(reportPath);
        if (!path.startsWith(join(directory, "screenshots") + sep)
            || !realpathSync(path).startsWith(join(realpathSync(directory), "screenshots") + sep)) {
            throw new Error("design report screenshot must be inside this report's screenshots directory");
        }
        const image = readImageMetadata(path);
        if (image.mimeType !== "image/png") {
            throw new Error("design report screenshot must be a PNG");
        }
        return path;
    });
}

/**
 * 校验十类评分而不推导评分数值
 * @param value 本阶段评分
 */
function reportGrades(value: unknown): ReportGrades {
    const grades = reportObject(value, ["designScore", "aiSlopScore", "categoryGrades"]);
    const categories = reportObject(grades.categoryGrades, Object.keys(REPORT_CATEGORIES));
    for (const grade of [grades.designScore, grades.aiSlopScore, ...Object.values(categories)]) {
        if (typeof grade !== "string" || !/^[ABCDF][+-]?$/.test(grade)) {
            throw new Error("design report grades must be letter grades");
        }
    }
    return grades as unknown as ReportGrades;
}

/**
 * 校验主报告中的问题编号
 * @param id 问题编号
 */
function validateFindingId(id: string): void {
    if (typeof id !== "string" || !/^FINDING-\d{3}$/.test(id)) {
        throw new Error("invalid design report finding ID");
    }
}

/**
 * 校验一个问题及其实际引用
 * @param value 完整问题语义
 * @param reportPath 本次主报告的路径
 */
function reportFinding(value: unknown, reportPath: string): ReportFinding {
    const required = ["id", "title", "impact", "category", "page", "evidence", "observation", "recommendation"];
    const data = reportObject(value, required, ["fixStatus", "commitSha", "filesChanged", "before", "after", "fixResult"]);
    if (!["high", "medium", "polish"].includes(data.impact as string)
        || typeof data.category !== "string" || !Object.hasOwn(REPORT_CATEGORIES, data.category)) {
        throw new Error("invalid design report finding impact or category");
    }
    for (const key of ["title", "observation", "recommendation", "fixResult", "commitSha"]) {
        if (Object.hasOwn(data, key)) {
            reportText(data[key]);
        }
    }
    data.page = redactUrl(reportText(data.page));
    reportImages(data.evidence, reportPath);
    for (const key of ["before", "after"]) {
        if (Object.hasOwn(data, key)) {
            reportImages(data[key], reportPath);
        }
    }
    if (Object.hasOwn(data, "filesChanged") && (!Array.isArray(data.filesChanged)
        || data.filesChanged.length === 0 || data.filesChanged.some((path) => typeof path !== "string" || !path.trim()))) {
        throw new Error("design report filesChanged must list actual changed files");
    }
    if (Object.hasOwn(data, "fixStatus") && !["verified", "best-effort", "reverted", "deferred"].includes(data.fixStatus as string)) {
        throw new Error("invalid design report fix status");
    }
    return data as unknown as ReportFinding;
}

/**
 * 读取固定标签和列表而不匹配正文示例
 * @param content 标签区域正文
 * @param labels 语义字段与显示标签
 * @param lists 使用列表的语义字段
 */
function reportFields(content: string, labels: Record<string, string>, lists: readonly string[]): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    let current: string | null = null;
    for (const line of content.split("\n")) {
        if (!line.trim()) {
            continue;
        }
        const field = /^- ([^:]+):(?: (.*))?$/.exec(line);
        if (field) {
            current = Object.keys(labels).find((key) => labels[key] === field[1]) ?? null;
            if (current === null || Object.hasOwn(result, current)) {
                throw new Error(`unknown or duplicate design report field: ${field[1]}`);
            }
            if (lists.includes(current) || field[2] === undefined) {
                if (field[2]) {
                    throw new Error(`design report ${field[1]} must use a list`);
                }
                result[current] = [];
            } else {
                result[current] = reportUnescape(field[2] ?? "");
            }
        } else if (current !== null && Array.isArray(result[current]) && line.startsWith("  - ")) {
            const item = line.slice(4);
            const link = SCREENSHOT_LISTS.includes(current) && /^\[Screenshot\]\(<(file:[^>]+)>\)$/.exec(item);
            (result[current] as string[]).push(link ? fileURLToPath(link[1]!) : reportUnescape(item));
        } else {
            throw new Error("invalid design report field boundary");
        }
    }
    return result;
}

/**
 * 渲染标签及其列表
 * @param data 字段语义值
 * @param labels 固定标签
 * @param lists 列表字段
 */
function renderReportFields(data: Record<string, unknown>, labels: Record<string, string>, lists: readonly string[]): string {
    return Object.entries(labels).filter(([key]) => Object.hasOwn(data, key)).map(([key, label]) => {
        if (lists.includes(key) || Array.isArray(data[key])) {
            const items = (data[key] as string[]).map((item) => SCREENSHOT_LISTS.includes(key)
                ? `  - [Screenshot](<${pathToFileURL(item).href}>)` : `  - ${reportInline(item)}`);
            return `- ${label}:\n${items.join("\n")}`;
        }
        return `- ${label}: ${reportInline(data[key])}`;
    }).join("\n");
}

/**
 * 从问题节点读取字段与三个正文节点
 * @param id 当前报告内的问题编号
 * @param content 此问题的完整正文
 * @param reportPath 本次主报告的路径
 */
function parseReportFinding(id: string, content: string, reportPath: string): ReportFinding {
    validateFindingId(id);
    const lines = content.split("\n");
    const headings = reportHeadings(content).filter((heading) => heading.level <= 4);
    const data = reportFields(lines.slice(0, headings[0]?.start ?? lines.length).join("\n"), FINDING_LABELS, FINDING_LISTS);
    for (const heading of headings) {
        const key = Object.keys(FINDING_BODIES).find((field) => FINDING_BODIES[field as keyof typeof FINDING_BODIES] === heading.title);
        if (heading.level !== 4 || !key || Object.hasOwn(data, key)) {
            throw new Error("unknown or duplicate design report finding body");
        }
        data[key] = lines.slice(heading.body, heading.end).join("\n").trim();
    }
    return reportFinding({id, ...data}, reportPath);
}

/**
 * 渲染一个问题的固定结构
 * @param finding 完整问题语义
 */
function renderReportFinding(finding: ReportFinding): string {
    const data = finding as unknown as Record<string, unknown>;
    return `### ${finding.id}\n\n${renderReportFields(data, FINDING_LABELS, FINDING_LISTS)}\n\n`
        + Object.entries(FINDING_BODIES).filter(([key]) => Object.hasOwn(data, key))
            .map(([key, title]) => `#### ${title}\n\n${reportBody(data[key], 4)}`).join("\n\n") + "\n";
}

/**
 * 读取评分表的固定行列
 * @param content Scores 节正文
 */
function parseReportScores(content: string): NonNullable<ReportSnapshot["scores"]> {
    const lines = content.split("\n");
    const headings = reportHeadings(content).filter((heading) => heading.level <= 3);
    if (headings.length !== 2 || headings[0]?.title !== "Headline Scores" || headings[1]?.title !== "Category Grades"
        || headings.some((heading) => heading.level !== 3)) {
        throw new Error("invalid design report score headings");
    }
    const baseline = {categoryGrades: {}} as ReportGrades;
    const final = {categoryGrades: {}} as ReportGrades;
    let populated = 0;
    let rationale = "";
    for (const [index, heading] of headings.entries()) {
        const rows = lines.slice(heading.body, heading.end).join("\n").trim().split("\n");
        const labels = index === 0 ? ["Design Score", "AI Slop Score"] : Object.values(REPORT_CATEGORIES).map(([label]) => label);
        const header = index === 0 ? "| Score | Baseline | Final |" : "| Category | Weight | Baseline | Final |";
        if (rows[0] !== header || !/^\|(?: --- \|){3,4}$/.test(rows[1] ?? "")) {
            throw new Error("invalid design report score table");
        }
        for (const [row, label] of labels.entries()) {
            const cells = rows[row + 2]?.split("|").slice(1, -1).map((cell) => cell.trim());
            if (!cells || cells.length !== (index === 0 ? 3 : 4) || cells[0] !== label) {
                throw new Error("invalid design report score row");
            }
            const before = cells.at(-2)!;
            const after = cells.at(-1)!;
            populated += after === "" ? 0 : 1;
            if (index === 0) {
                const key = row === 0 ? "designScore" : "aiSlopScore";
                baseline[key] = before;
                final[key] = after;
            } else {
                const key = Object.keys(REPORT_CATEGORIES)[row] as keyof typeof REPORT_CATEGORIES;
                if (cells[1] !== `${REPORT_CATEGORIES[key][1]}%`) {
                    throw new Error("invalid design report category weight");
                }
                baseline.categoryGrades[key] = before;
                final.categoryGrades[key] = after;
            }
        }
        const tail = rows.slice(labels.length + 2).join("\n").trim();
        if (index === 0 && tail) {
            throw new Error("unexpected design report headline score content");
        }
        rationale = tail;
    }
    if (populated !== 0 && populated !== 12) {
        throw new Error("design report final scores must include all twelve grades");
    }
    return {baseline: reportGrades(baseline), final: populated === 0 ? null : reportGrades(final), rationale};
}

/**
 * 渲染评分并分别保留修复前后列
 * @param scores 两阶段评分及实际理由
 */
function renderReportScores(scores: NonNullable<ReportSnapshot["scores"]>): string {
    return [
        "### Headline Scores", "", "| Score | Baseline | Final |", "| --- | --- | --- |",
        `| Design Score | ${scores.baseline.designScore} | ${scores.final?.designScore ?? ""} |`,
        `| AI Slop Score | ${scores.baseline.aiSlopScore} | ${scores.final?.aiSlopScore ?? ""} |`, "",
        "### Category Grades", "", "| Category | Weight | Baseline | Final |", "| --- | --- | --- | --- |",
        ...Object.entries(REPORT_CATEGORIES).map(([key, [label, weight]]) => {
            const category = key as keyof typeof REPORT_CATEGORIES;
            const baseline = scores.baseline.categoryGrades[category];
            const final = scores.final?.categoryGrades[category] ?? "";
            return `| ${label} | ${weight}% | ${baseline} | ${final} |`;
        }),
        "", scores.rationale,
    ].join("\n");
}

/**
 * 校验 Scope 的范围和实际来源
 * @param value Scope 字段
 * @param slug 当前项目代号
 * @param checkFiles 登记引用时检查文件，读取历史记录时只检查路径格式
 */
function reportScope(value: unknown, slug: string, checkFiles = true): Record<string, unknown> {
    const scope = reportObject(value, ["url", "mode", "pages", "references", "limitations"]);
    scope.url = redactUrl(reportText(scope.url));
    if (!["Full", "Quick", "Deep", "Diff-aware", "Regression"].includes(scope.mode as string)) {
        throw new Error("invalid design report mode");
    }
    for (const limitation of Array.isArray(scope.limitations) ? scope.limitations : [scope.limitations]) {
        reportText(limitation);
    }
    for (const key of ["pages", "references"]) {
        if (!Array.isArray(scope[key])) {
            throw new Error(`design report ${key} must be a list`);
        }
        scope[key] = (scope[key] as unknown[]).map((item) => {
            const text = reportText(item);
            if (key === "pages") {
                return text.replace(/\((https?:\/\/[^\s<>]+)\)(?=[\s,.;:!?]|$)|https?:\/\/[^\s<>]+/gi,
                    (match, enclosed) => enclosed ? `(${redactUrl(enclosed, true)})` : redactUrl(match, true));
            }
            if (projectPlanRef(text, slug)) {
                return text;
            }
            if (!isAbsolute(text) || text !== resolve(text) || (checkFiles && !lstatSync(text).isFile())) {
                throw new Error("design report references must name actual files or a formal Plan in the current project");
            }
            return text;
        });
    }
    return scope;
}

// Scope 字段的固定英文标签
const SCOPE_LABELS = {url: "URL", mode: "Mode", pages: "Pages", references: "References", limitations: "Limitations"};

/**
 * 校验主报告所在的固定目录
 * @param path 主报告绝对路径
 */
function reportLocation(path: string) {
    if (!isAbsolute(path) || path !== resolve(path) || !/^design-audit-[a-zA-Z0-9._-]+\.md$/.test(basename(path))
        || !/^design-audit-\d{8}$/.test(basename(dirname(path))) || basename(dirname(dirname(path))) !== "designs") {
        throw new Error("design report requires the exact domain report in its dated audit directory");
    }
    return {...designScope(dirname(path)), domain: basename(path).slice("design-audit-".length, -3)};
}

/**
 * 完整解析报告并校验已存在节点
 * @param reportPath 主报告路径
 * @param content 实际 Markdown 内容
 * @param slug 当前项目代号
 */
function parseDesignReport(reportPath: string, content: string, slug: string): ReportSnapshot {
    const lines = content.split("\n");
    const headings = reportHeadings(content);
    const roots = headings.filter((heading) => heading.level <= 2);
    if (roots[0]?.level !== 1 || roots[0].title !== "Design Audit" || roots[0].start !== 0) {
        throw new Error("design report must start with # Design Audit");
    }
    const sections: Record<string, string> = {};
    let last = -1;
    for (const heading of roots.slice(1)) {
        const order = REPORT_SECTIONS.indexOf(heading.title as typeof REPORT_SECTIONS[number]);
        if (heading.level !== 2 || order <= last || order < 0) {
            throw new Error(`unknown, duplicate, or reordered design report section: ${heading.title}`);
        }
        last = order;
        sections[heading.title] = lines.slice(heading.body, heading.end).join("\n").trim();
    }
    const scope = reportScope(reportFields(sections.Scope ?? "", SCOPE_LABELS, ["pages", "references"]), slug, false);
    const domain = new URL(scope.url as string).hostname.replace(/[^a-zA-Z0-9._-]/g, "-");
    if (basename(reportPath) !== `design-audit-${domain}.md`) {
        throw new Error("design report filename does not match its target URL");
    }
    const findings: ReportFinding[] = [];
    const body = sections.Findings ?? "";
    const findingLines = body.split("\n");
    const entries = reportHeadings(body).filter((heading) => heading.level <= 3);
    if (findingLines.slice(0, entries[0]?.start ?? findingLines.length).join("\n").trim()) {
        throw new Error("design report Findings must contain only finding nodes");
    }
    for (const entry of entries) {
        if (entry.level !== 3 || findings.some((finding) => finding.id === entry.title)) {
            throw new Error("invalid or duplicate design report finding ID");
        }
        findings.push(parseReportFinding(entry.title, findingLines.slice(entry.body, entry.end).join("\n"), reportPath));
    }
    const scores = sections.Scores === undefined ? null : parseReportScores(sections.Scores);
    return {reportPath, content, sections, findings, scores};
}

/**
 * 读取主报告的完整内容和实际字段
 * @param reportPath 主报告路径
 */
export function readDesignReport(reportPath: string): ReportSnapshot {
    const {root, slug, runKey, domain} = reportLocation(reportPath);
    const row = readPlanning(root, slug, (db, project) => designRow(db, project, "audit", runKey, domain));
    if (!row) {
        throw new Error(`design report not found: ${reportPath}`);
    }
    return parseDesignReport(reportPath, row.content, slug);
}

/**
 * 只替换指定二级节或按固定顺序插入
 * @param content 完整报告
 * @param title 固定节标题
 * @param body 已渲染的节正文
 */
function replaceReportSection(content: string, title: string, body: string): string {
    const lines = content.split("\n");
    const headings = reportHeadings(content).filter((heading) => heading.level === 2);
    const found = headings.find((heading) => heading.title === title);
    const order = REPORT_SECTIONS.indexOf(title as typeof REPORT_SECTIONS[number]);
    if (order < 0) {
        throw new Error("unknown design report section");
    }
    const start = found?.start ?? headings.find((heading) =>
        REPORT_SECTIONS.indexOf(heading.title as typeof REPORT_SECTIONS[number]) > order,
    )?.start ?? lines.length;
    const end = found?.end ?? start;
    return [...lines.slice(0, start), `## ${title}`, "", body.trim(), "", ...lines.slice(end)].join("\n");
}

/**
 * 提取报告引用的正式方案编号
 * @param scope 报告范围
 */
function reportPlanKey(scope: Record<string, unknown>) {
    const ref = (scope.references as string[]).find((text) => text.startsWith("parax-plan://"));
    return ref ? basename(ref) : undefined;
}

/**
 * 在写事务中读取本次更新或提取基线所用的报告
 * @param reportPath 主报告路径
 * @param location 报告所属项目和运行键
 * @param write 使用当前报告的写操作
 */
function withDesignReport<T>(reportPath: string, location: ReturnType<typeof reportLocation>,
    write: (db: Database, project: string, user: string, report: ReportSnapshot) => T): T {
    const {root, slug, runKey, domain} = location;
    if (!withParaxDbReadOnly(root, db => findProject(db, slug))) {
        throw new Error(`design report not found: ${reportPath}`);
    }
    return writePlanning(root, slug, (db, project, user) => {
        const row = designRow(db, project, "audit", runKey, domain);
        if (!row) {
            throw new Error(`design report not found: ${reportPath}`);
        }
        return write(db, project, user, parseDesignReport(reportPath, row.content, slug));
    });
}

/**
 * 在项目事务中更新报告、截图归属和本次发布的索引
 * @param reportPath 主报告路径
 * @param update 只修改目标节点的转换
 * @param index 发布时的索引位置和分支
 * @param location 主报告路径的解析结果
 */
function updateDesignReport(reportPath: string, update: (report: ReportSnapshot, baseline?: ReportBaseline) => string,
    index?: {indexPath: string; branch: string}, location = reportLocation(reportPath)): ReportSnapshot {
    const {root, slug, runKey, domain} = location;
    return withDesignReport(reportPath, location, (db, project, user, current) => {
        const baseline = index ? designRow(db, project, "baseline", runKey) : null;
        const content = update(current, baseline ? parseBaseline(baseline.meta_json) : undefined).trimEnd() + "\n";
        const report = parseDesignReport(reportPath, content, slug);
        const scope = reportFields(report.sections.Scope!, SCOPE_LABELS, ["pages", "references"]);
        const planKey = reportPlanKey(scope);
        saveDesign(db, project, user, {
            kind: "audit", runKey, domain, content, planKey, project: projectStateDir(root, slug),
            images: report.findings.flatMap((item) => [...item.evidence, ...item.before ?? [], ...item.after ?? []]),
        });
        if (index) {
            saveDesign(db, project, user, {
                kind: "audit_index", runKey: basename(index.indexPath), planKey, branch: index.branch,
                meta: {reportPath, indexPath: index.indexPath},
                content: `${report.sections["PR Summary"]}\n\nReport: ${reportPath}\n`,
            });
        }
        return report;
    });
}

/**
 * 在项目日期目录建立主报告及截图目录
 * @param stateRoot 状态根目录
 * @param slug 项目标识
 * @param input 已确定的 Scope 语义
 */
export function createDesignReport(stateRoot: string, slug: string, input: unknown): ReportSnapshot {
    const scope = reportScope(input, slug);
    const date = new Date().toLocaleDateString("sv-SE").replaceAll("-", "");
    const domain = new URL(scope.url as string).hostname.replace(/[^a-zA-Z0-9._-]/g, "-");
    const directory = join(projectStateDir(stateRoot, slug), "designs", `design-audit-${date}`);
    const reportPath = join(directory, `design-audit-${domain}.md`);
    const content = `# Design Audit\n\n## Scope\n\n${renderReportFields(scope, SCOPE_LABELS, ["pages", "references"])}\n`;
    const {runKey} = reportLocation(reportPath);
    const report = parseDesignReport(reportPath, content, slug);
    return writePlanning(stateRoot, slug, (db, project, user) => {
        const previous = designRow(db, project, "audit", runKey, domain);
        if (previous) {
            parseDesignReport(reportPath, previous.content, slug);
        }
        mkdirSync(join(directory, "screenshots"), {recursive: true});
        saveDesign(db, project, user, {
            kind: "audit", runKey, domain, content, planKey: reportPlanKey(scope), project: projectStateDir(stateRoot, slug), images: [],
        });
        return report;
    });
}

/**
 * 更新一个已执行阶段的正文
 * @param reportPath 准确主报告路径
 * @param section 固定节名称
 * @param input 此节的语义正文或 Scope 字段
 */
export function writeDesignReportSection(reportPath: string, section: string, input: unknown): ReportSnapshot {
    let body: string;
    let location: ReturnType<typeof reportLocation> | undefined;
    if (section === "Scope") {
        location = reportLocation(reportPath);
        body = renderReportFields(reportScope(input, location.slug), SCOPE_LABELS, ["pages", "references"]);
    } else if ([
        "First Impression", "Inferred Design System", "Interaction Flows", "Cross-Page Consistency", "Quick Wins",
    ].includes(section)) {
        body = reportBody(reportObject(input, ["body"]).body, 2);
    } else if (section === "Regression") {
        const data = reportObject(input, ["categories", "newFindings", "resolvedFindings"]);
        const categories = reportObject(data.categories, Object.keys(REPORT_CATEGORIES));
        body = "| Category | Previous | Current | Change |\n| --- | --- | --- | --- |\n"
            + Object.entries(REPORT_CATEGORIES).map(([key, [label]]) => {
                const row = reportObject(categories[key], ["previous", "current", "change"]);
                return `| ${label} | ${reportInline(row.previous)} | ${reportInline(row.current)} | ${reportInline(row.change)} |`;
            }).join("\n")
            + `\n\n### New Findings\n\n${reportBody(data.newFindings, 3)}`
            + `\n\n### Resolved Findings\n\n${reportBody(data.resolvedFindings, 3)}`;
    } else {
        throw new Error("use the finding, scores, or finalize operation for this design report section");
    }
    return updateDesignReport(reportPath, (report) => replaceReportSection(report.content, section, body), undefined, location);
}

/**
 * 新增一个问题或只合并该问题本次提交的字段
 * @param reportPath 准确主报告路径
 * @param id 本报告内的问题编号
 * @param input 新问题语义或待更新字段
 */
export function writeDesignReportFinding(reportPath: string, id: string, input: unknown): ReportSnapshot {
    validateFindingId(id);
    const patch = reportObject(input, [], [...Object.keys(FINDING_LABELS), ...Object.keys(FINDING_BODIES)]);
    return updateDesignReport(reportPath, (report) => {
        const existing = report.findings.find((finding) => finding.id === id);
        const finding = reportFinding({...existing, ...patch, id}, reportPath);
        const body = report.sections.Findings ?? "";
        const lines = body.split("\n");
        const heading = reportHeadings(body).find((item) => item.level === 3 && item.title === id);
        const rendered = renderReportFinding(finding);
        let updated: string;
        if (heading) {
            updated = [...lines.slice(0, heading.start), rendered.trimEnd(), "", ...lines.slice(heading.end)].join("\n");
        } else if (body) {
            updated = `${body}\n\n${rendered}`;
        } else {
            updated = rendered;
        }
        return replaceReportSection(report.content, "Findings", updated);
    });
}

/**
 * 更新一个阶段的评分并保留另一个阶段
 * @param reportPath 准确主报告路径
 * @param phase baseline 或 final
 * @param input 本阶段双评分、十类等级及理由
 */
export function writeDesignReportScores(reportPath: string, phase: string, input: unknown): ReportSnapshot {
    const data = reportObject(input, ["designScore", "aiSlopScore", "categoryGrades", "rationale"]);
    const grades = reportGrades({designScore: data.designScore, aiSlopScore: data.aiSlopScore, categoryGrades: data.categoryGrades});
    const rationale = reportBody(data.rationale, 3);
    if (phase !== "baseline" && phase !== "final") {
        throw new Error("design report score phase must be baseline or final");
    }
    return updateDesignReport(reportPath, (report) => {
        const previous = report.scores;
        if (phase === "baseline") {
            if (previous?.final) {
                throw new Error("design report baseline must be written before final scores");
            }
            return replaceReportSection(report.content, "Scores", renderReportScores({baseline: grades, final: null, rationale}));
        }
        if (!previous) {
            throw new Error("design report final scores require the actual baseline scores");
        }
        let baselineRationale = previous.rationale;
        if (previous.final) {
            const boundary = /^<!-- baseline-length: (\d+) -->/.exec(report.sections.Scores!);
            const end = boundary ? Number(boundary[1]) : baselineRationale.indexOf("\n\n");
            if (end < 0 || (!boundary && end !== baselineRationale.lastIndexOf("\n\n"))) {
                throw new Error("design report has no distinct baseline rationale boundary");
            }
            baselineRationale = baselineRationale.slice(0, end);
        }
        const body = renderReportScores({baseline: previous.baseline, final: grades, rationale: `${baselineRationale}\n\n${rationale}`});
        // 在评分表前记录分界，保留两段理由各自的 Markdown 段落
        return replaceReportSection(report.content, "Scores", `<!-- baseline-length: ${baselineRationale.length} -->\n${body}`);
    });
}

/**
 * 校验基线的六字段记录
 * @param meta 库内基线数据
 */
function parseBaseline(meta: string): ReportBaseline {
    const data = reportObject(JSON.parse(meta), ["date", "url", "designScore", "aiSlopScore", "categoryGrades", "findings"]);
    if (typeof data.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)
        || !Number.isFinite(Date.parse(data.date)) || new Date(data.date).toISOString().slice(0, 10) !== data.date
        || !Array.isArray(data.findings)) {
        throw new Error("invalid design baseline date or findings");
    }
    reportGrades({designScore: data.designScore, aiSlopScore: data.aiSlopScore, categoryGrades: data.categoryGrades});
    if (data.url !== redactUrl(reportText(data.url))) {
        throw new Error("design baseline URL must omit credentials");
    }
    const ids = new Set<string>();
    for (const item of data.findings) {
        const finding = reportObject(item, ["id", "title", "impact", "category"]);
        if (typeof finding.id !== "string" || !/^FINDING-\d{3}$/.test(finding.id) || ids.has(finding.id)
            || !["high", "medium", "polish"].includes(finding.impact as string)
            || typeof finding.category !== "string" || !Object.hasOwn(REPORT_CATEGORIES, finding.category)) {
            throw new Error("invalid or duplicate design baseline finding");
        }
        reportText(finding.title);
        ids.add(finding.id);
    }
    return data as unknown as ReportBaseline;
}

/**
 * 列出可供回归选择的基线位置和目标
 * @param root 状态根目录
 * @param slug 当前项目代号
 */
export function listDesignBaselines(root: string, slug: string) {
    const rows = readPlanning(root, slug, (db, project) => db.query<DesignRow, [string]>(`SELECT run_key, meta_json
        FROM parax_designs WHERE project_id = ? AND kind = 'baseline' ORDER BY run_key DESC`).all(project)) ?? [];
    return rows.map((row) => {
        const {date, url} = parseBaseline(row.meta_json);
        return {path: join(projectStateDir(root, slug), "designs", row.run_key!, "design-baseline.json"), date, url};
    });
}

/**
 * 按逻辑路径读取一份完整基线
 * @param path 基线的准确逻辑路径
 */
export function readDesignBaseline(path: string): ReportBaseline {
    const {root, slug, runKey} = designScope(dirname(path));
    if (path !== resolve(path) || basename(path) !== "design-baseline.json" || !/^design-audit-\d{8}$/.test(runKey)) {
        throw new Error("invalid design baseline path");
    }
    const row = readPlanning(root, slug, (db, project) => designRow(db, project, "baseline", runKey));
    if (!row) {
        throw new Error(`design baseline not found: ${path}`);
    }
    return parseBaseline(row.meta_json);
}

/**
 * 从初始审查实际报告保存基线评分和问题
 * @param reportPath 准确主报告路径
 */
export function writeDesignBaseline(reportPath: string): {path: string; baseline: ReportBaseline} {
    const location = reportLocation(reportPath);
    const {runKey} = location;
    return withDesignReport(reportPath, location, (db, project, user, report) => {
        if (report.scores === null || report.scores.final !== null) {
            throw new Error("design baseline must be written from Phase 6 before final scores");
        }
        const scope = reportFields(report.sections.Scope!, SCOPE_LABELS, ["pages", "references"]);
        const baseline: ReportBaseline = {
            date: new Date().toLocaleDateString("sv-SE"), url: scope.url as string, ...report.scores.baseline,
            findings: report.findings.map(({id, title, impact, category}) => ({id, title, impact, category})),
        };
        const path = join(dirname(reportPath), "design-baseline.json");
        const previous = designRow(db, project, "baseline", runKey);
        if (previous) {
            parseBaseline(previous.meta_json);
        }
        saveDesign(db, project, user, {kind: "baseline", runKey, meta: baseline, planKey: reportPlanKey(scope)});
        return {path, baseline};
    });
}

/**
 * 由实际处置形成相同的汇总和一行摘要
 * @param report 完整报告
 */
function designReportSummary(report: ReportSnapshot): {body: string; line: string} {
    const counts = {verified: 0, "best-effort": 0, reverted: 0, deferred: 0};
    for (const finding of report.findings) {
        if (finding.fixStatus === undefined || finding.fixResult === undefined) {
            throw new Error(`design report finding lacks an actual disposition: ${finding.id}`);
        }
        counts[finding.fixStatus]++;
        if (finding.fixStatus === "reverted") {
            counts.deferred++;
        }
    }
    const scores = report.scores;
    const design = scores ? `${scores.baseline.designScore} → ${scores.final?.designScore ?? "not assessed"}` : "not assessed";
    const slop = scores ? `${scores.baseline.aiSlopScore} → ${scores.final?.aiSlopScore ?? "not assessed"}` : "not assessed";
    const line = `${report.findings.length} findings; ${counts.verified} verified, `
        + `${counts["best-effort"]} best-effort, ${counts.reverted} reverted; `
        + `${counts.deferred} deferred; Design ${design}; AI Slop ${slop}`;
    const body = [
        `- Total findings: ${report.findings.length}`,
        "- Fixes applied:",
        `  - verified: ${counts.verified}`,
        `  - best-effort: ${counts["best-effort"]}`,
        `  - reverted: ${counts.reverted}`,
        `- Deferred findings: ${counts.deferred}`,
        `- Design score delta: ${design}`,
        `- AI slop score delta: ${slop}`,
    ].join("\n");
    return {body, line};
}

/**
 * 完成主报告后用同一摘要写项目索引
 * @param reportPath 准确主报告路径
 * @param user 系统登录名
 * @param branch 当前 Git 分支
 */
export function finalizeDesignReport(reportPath: string, user: string, branch: string): ReportSnapshot & {indexPath: string} {
    const date = new Date().toLocaleString("sv-SE", {hour12: false}).replaceAll("-", "").replaceAll(":", "").replace(" ", "-");
    const location = reportLocation(reportPath);
    const indexPath = join(
        projectStateDir(location.root, location.slug),
        `${slugify(user)}-${sanitizeBranch(branch)}-design-audit-${date}.md`,
    );
    const report = updateDesignReport(reportPath, (current, baseline) => {
        const scope = reportFields(current.sections.Scope!, SCOPE_LABELS, ["pages", "references"]);
        const required = ["First Impression", "Inferred Design System", "Scores", "Quick Wins"];
        if (scope.mode !== "Quick") {
            required.push("Interaction Flows", "Cross-Page Consistency");
        }
        if (scope.mode === "Regression") {
            required.push("Regression");
        }
        const missing = required.filter((section) => !current.sections[section]?.trim());
        if (missing.length > 0) {
            throw new Error(`design report lacks completed sections: ${missing.join(", ")}`);
        }
        const scores = current.scores!.baseline;
        if (!baseline || baseline.url !== scope.url || baseline.designScore !== scores.designScore
            || baseline.aiSlopScore !== scores.aiSlopScore
            || Object.keys(REPORT_CATEGORIES).some((key) => {
                const category = key as keyof typeof REPORT_CATEGORIES;
                return baseline.categoryGrades[category] !== scores.categoryGrades[category];
            })) {
            throw new Error("design report baseline does not match the persisted Phase 6 baseline");
        }
        const summary = designReportSummary(current);
        return replaceReportSection(replaceReportSection(current.content, "Summary", summary.body), "PR Summary", summary.line);
    }, {indexPath, branch}, location);
    return {...report, indexPath};
}
