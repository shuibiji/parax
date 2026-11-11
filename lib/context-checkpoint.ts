/**
 * @fileoverview 管理上下文检查点的固定格式、保存、列表和读取
 */

import {randomInt} from "node:crypto";
import {
    chmodSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 检查点正文的固定节点顺序
export const CONTEXT_CHECKPOINT_SECTIONS = [
    "Summary",
    "Decisions Made",
    "Remaining Work",
    "Notes",
] as const;

// 检查点原子替换临时文件的固定后缀
const CHECKPOINT_TEMP_SUFFIX = /^.+\.md\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;
// 项目标识允许的字符
const PROJECT_SLUG = /^[A-Za-z0-9._-]+$/;
// 检查点允许的最大字节数
const MAX_CHECKPOINT_BYTES = 256 * 1024;
// 标题允许的最大字符数
const MAX_TITLE_LENGTH = 240;
// 语义节点允许的最大字符数
const MAX_SECTION_LENGTH = 64 * 1024;

/**
 * 保存检查点所需的内容和已采集状态
 */
export interface ContextCheckpointInput {
    title: string;
    branch: string;
    files_modified: string[];
    summary: string;
    decisions_made: string;
    remaining_work: string;
    notes: string;
    session_duration_s?: number;
}

/**
 * 上下文检查点的完整结构
 */
export interface ContextCheckpoint extends ContextCheckpointInput {
    status: "in-progress" | "completed";
    timestamp: string;
}

/**
 * 检查点列表使用的已验证元数据
 */
export interface ContextCheckpointSummary {
    path: string;
    filename: string;
    timestamp: string;
    title: string;
    branch: string;
    status: ContextCheckpoint["status"];
}

/**
 * 检查点写入结果
 */
export interface ContextCheckpointWriteResult {
    changed: boolean;
    path: string;
    checkpoint: ContextCheckpoint;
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
 * 校验对象的必填、可选和额外字段
 * @param value 待检查对象
 * @param allowed 允许的字段
 * @param label 错误标签
 * @param optional 可省略的字段
 */
function assertExactFields(
    value: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
    optional: readonly string[] = [],
): void {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key) && !optional.includes(key));
    if (unknown.length > 0) {
        throw new Error(`${label} contains unknown field: ${unknown[0]}`);
    }
    const missing = allowed.filter((key) => !Object.hasOwn(value, key));
    if (missing.length > 0) {
        throw new Error(`${label} is missing required field: ${missing[0]}`);
    }
}

/**
 * 校验标题和分支的单行文字并保留原文
 * @param value 待检查值
 * @param label 字段名称
 * @param maxLength 可选的字符数上限
 */
function singleLine(value: unknown, label: string, maxLength?: number): string {
    if (typeof value !== "string" || value.trim().length === 0 || /[\0\r\n]/.test(value)) {
        throw new Error(`Context checkpoint ${label} must be non-empty single-line text`);
    }
    if (maxLength !== undefined && value.length > maxLength) {
        throw new Error(`Context checkpoint ${label} exceeds ${maxLength} characters`);
    }
    return value;
}

/**
 * 校验正文内容及其 Markdown 结构
 * @param value 待检查值
 * @param label 字段名称
 */
function sectionBody(value: unknown, label: string): string {
    if (typeof value !== "string" || value.trim().length === 0 || value.length > MAX_SECTION_LENGTH
        || value.includes("\0") || value.includes("\r")) {
        throw new Error(`Context checkpoint ${label} must contain valid non-empty text`);
    }
    let hasFixedHeading = markdownHeadings(value).some((heading) => heading.level <= 3);
    if (!hasFixedHeading) {
        Bun.markdown.render(value, {
            /**
             * 检查 Markdown 标题是否占用固定层级
             * @param children 标题内容
             * @param metadata 标题信息
             */
            heading: (children, metadata) => {
                hasFixedHeading ||= metadata.level <= 3;
                return children;
            },
        });
    }
    if (hasFixedHeading) {
        throw new Error(`Context checkpoint ${label} contains an extra fixed-level heading`);
    }
    if (label === "notes" && value.endsWith("\n")) {
        throw new Error("Context checkpoint notes must leave exactly one final newline");
    }
    return value;
}

/**
 * 解析保存输入并保留采集时的分支和路径
 * @param value 待解析值
 */
export function parseContextCheckpointInput(value: unknown): ContextCheckpointInput {
    if (!isRecord(value)) {
        throw new Error("Context checkpoint input must be an object");
    }
    assertExactFields(value, [
        "title", "branch", "files_modified", "summary", "decisions_made", "remaining_work", "notes",
    ], "Context checkpoint input", ["session_duration_s"]);
    const paths = value.files_modified;
    if (!Array.isArray(paths) || paths.some((path) => typeof path !== "string" || path.length === 0
        || path.includes("\0") || isAbsolute(path) || path.split("/").includes(".."))) {
        throw new Error("Context checkpoint files_modified must contain repository-relative paths without NUL");
    }
    const input: ContextCheckpointInput = {
        title: singleLine(value.title, "title", MAX_TITLE_LENGTH),
        branch: singleLine(value.branch, "branch"),
        files_modified: [...new Set(paths as string[])].sort(),
        summary: sectionBody(value.summary, "summary"),
        decisions_made: sectionBody(value.decisions_made, "decisions_made"),
        remaining_work: sectionBody(value.remaining_work, "remaining_work"),
        notes: sectionBody(value.notes, "notes"),
    };
    if (Object.hasOwn(value, "session_duration_s")) {
        if (!Number.isSafeInteger(value.session_duration_s) || (value.session_duration_s as number) < 0) {
            throw new Error("Context checkpoint session_duration_s must be a non-negative integer");
        }
        input.session_duration_s = value.session_duration_s as number;
    }
    return input;
}

/**
 * 收集代码围栏外的 Markdown 标题
 * @param text 待检查文本
 * @returns 标题级别和文本
 */
function markdownHeadings(text: string): Array<{level: number; title: string; index: number}> {
    const headings: Array<{level: number; title: string; index: number}> = [];
    let fence: {marker: "`" | "~"; size: number} | null = null;
    for (const [index, line] of text.split("\n").entries()) {
        const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
        if (fenceMatch) {
            const marker = fenceMatch[1]![0] as "`" | "~";
            const size = fenceMatch[1]!.length;
            if (fence === null) {
                fence = {marker, size};
            } else if (fence.marker === marker && size >= fence.size && line.slice(fenceMatch[0].length).trim() === "") {
                fence = null;
            }
            continue;
        }
        if (fence !== null) {
            continue;
        }
        const heading = line.match(/^ {0,3}(#{1,6})(?:\s+(.+?))?\s*$/);
        if (heading) {
            headings.push({level: heading[1]!.length, title: heading[2] ?? "", index});
        }
    }
    if (fence !== null) {
        throw new Error("Context checkpoint contains an unclosed code fence");
    }
    return headings;
}

/**
 * 渲染上下文检查点的固定 Markdown
 * @param checkpoint 已校验的语义结构
 * @returns 规范 Markdown
 */
export function renderContextCheckpoint(checkpoint: ContextCheckpoint): string {
    return [
        "---",
        `status: ${checkpoint.status}`,
        `branch: ${JSON.stringify(checkpoint.branch)}`,
        `timestamp: ${JSON.stringify(checkpoint.timestamp)}`,
        ...(checkpoint.session_duration_s === undefined ? [] : [`session_duration_s: ${checkpoint.session_duration_s}`]),
        ...(checkpoint.files_modified.length === 0 ? ["files_modified: []"] : [
            "files_modified:",
            ...checkpoint.files_modified.map((path) => `  - ${JSON.stringify(path)}`),
        ]),
        "---",
        "",
        `## Working on: ${checkpoint.title}`,
        "",
        "### Summary",
        "",
        checkpoint.summary,
        "",
        "### Decisions Made",
        "",
        checkpoint.decisions_made,
        "",
        "### Remaining Work",
        "",
        checkpoint.remaining_work,
        "",
        "### Notes",
        "",
        checkpoint.notes,
        "",
    ].join("\n");
}

/**
 * 解析固定元数据及正文起点
 * @param lines 文件各行
 */
function parseFrontmatter(lines: string[]): {fields: Record<string, unknown>; end: number} {
    const end = lines.indexOf("---", 1);
    if (lines[0] !== "---" || end < 0 || lines[end + 1] !== "") {
        throw new Error("Context checkpoint frontmatter boundary is invalid");
    }
    const fields: unknown = Bun.YAML.parse(lines.slice(1, end).join("\n"));
    if (!isRecord(fields)) {
        throw new Error("Context checkpoint frontmatter must be an object");
    }
    assertExactFields(fields, ["status", "branch", "timestamp", "files_modified"],
        "Context checkpoint frontmatter", ["session_duration_s"]);
    return {fields, end};
}

/**
 * 解析固定 Markdown 并核对正式文件名
 * @param content 待解析内容
 * @param expectedPath 可选的正式文件路径
 */
export function parseContextCheckpoint(content: string, expectedPath?: string): ContextCheckpoint {
    if (Buffer.byteLength(content, "utf8") > MAX_CHECKPOINT_BYTES) {
        throw new Error("Context checkpoint exceeds the 256 KiB limit");
    }
    if (content.includes("\0") || content.includes("\r")
        || !content.endsWith("\n") || content.endsWith("\n\n")) {
        throw new Error("Context checkpoint must use LF without NUL and exactly one final newline");
    }
    const lines = content.split("\n");
    const {fields, end} = parseFrontmatter(lines);
    if (fields.status !== "in-progress" && fields.status !== "completed") {
        throw new Error("Context checkpoint status must be in-progress or completed");
    }
    const timestamp = fields.timestamp;
    if (typeof timestamp !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(timestamp)
        || !Number.isFinite(Date.parse(timestamp))
        || new Date(timestamp).toISOString() !== timestamp.replace(/(?<!\.\d{3})Z$/, ".000Z")) {
        throw new Error("Context checkpoint timestamp must be a valid UTC ISO timestamp");
    }
    const headings = markdownHeadings(lines.slice(end + 2).join("\n"))
        .filter((heading) => heading.level <= 3)
        .map((heading) => ({...heading, index: heading.index + end + 2}));
    if (headings.length !== 5 || headings[0]!.index !== end + 2
        || !lines[end + 2]!.startsWith("## Working on: ")) {
        throw new Error("Context checkpoint must contain the five fixed headings");
    }
    const bodies = CONTEXT_CHECKPOINT_SECTIONS.map((title, index) => {
        const heading = headings[index + 1]!;
        if (heading.level !== 3 || heading.title !== title || lines[heading.index + 1] !== "") {
            throw new Error(`Context checkpoint section ${index + 1} must be ${title}`);
        }
        const next = headings[index + 2]?.index;
        if (next !== undefined && lines[next - 1] !== "") {
            throw new Error(`Context checkpoint section ${title} requires a trailing blank line`);
        }
        return lines.slice(heading.index + 2, next === undefined ? lines.length - 1 : next - 1).join("\n");
    });
    const checkpoint: ContextCheckpoint = {
        ...parseContextCheckpointInput({
            title: lines[end + 2]!.slice("## Working on: ".length),
            branch: fields.branch,
            files_modified: fields.files_modified,
            ...(Object.hasOwn(fields, "session_duration_s") ? {session_duration_s: fields.session_duration_s} : {}),
            summary: bodies[0], decisions_made: bodies[1], remaining_work: bodies[2], notes: bodies[3],
        }),
        status: fields.status,
        timestamp,
    };
    if (renderContextCheckpoint(checkpoint) !== content) {
        throw new Error("Context checkpoint bytes are not canonical");
    }
    if (expectedPath !== undefined) {
        const base = `${checkpointTimestamp(timestamp)}-${titleSlug(checkpoint.title)}`;
        const filename = basename(expectedPath);
        if (filename !== `${base}.md`
            && !(filename.startsWith(`${base}-`) && /^[a-z0-9]{4}\.md$/.test(filename.slice(base.length + 1)))) {
            throw new Error(`Context checkpoint filename does not match its timestamp and title: ${filename}`);
        }
    }
    return checkpoint;
}

/**
 * 返回项目检查点的固定目录
 * @param slug 项目标识
 * @param env 环境变量
 * @returns 检查点目录
 */
export function contextCheckpointDirectory(
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
    if (!PROJECT_SLUG.test(slug) || /^\.+$/.test(slug)) {
        throw new Error(`Invalid project slug: ${slug}`);
    }
    const rawRoot = env.PARAX_STATE_ROOT ?? join(env.HOME ?? homedir(), ".parax");
    if (!isAbsolute(rawRoot)) {
        throw new Error("Context checkpoint state root must be absolute");
    }
    return join(resolve(rawRoot), "projects", slug, "checkpoints");
}

/**
 * 严格解码 UTF-8 文件内容
 * @param path 文件路径
 * @returns 解码后的文本
 */
function readUtf8(path: string): string {
    const bytes = readFileSync(path);
    if (bytes.byteLength > MAX_CHECKPOINT_BYTES) {
        throw new Error(`Context checkpoint exceeds the 256 KiB limit: ${path}`);
    }
    try {
        return new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(bytes);
    } catch {
        throw new Error(`Context checkpoint is not valid UTF-8: ${path}`);
    }
}

/**
 * 确认项目和检查点目录可用，目录链接按其目标检查
 * @param directory 检查点目录
 */
function assertCheckpointDirectory(directory: string): boolean {
    for (const path of [dirname(directory), directory]) {
        let stat;
        try {
            stat = statSync(path);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                throw error;
            }
            try {
                stat = lstatSync(path);
            } catch (missing) {
                if ((missing as NodeJS.ErrnoException).code === "ENOENT") {
                    return false;
                }
                throw missing;
            }
            if (stat.isSymbolicLink()) {
                stat = statSync(path);
            }
        }
        if (!stat.isDirectory()) {
            throw new Error(`Context checkpoint path is not a directory: ${path}`);
        }
    }
    return true;
}

/**
 * 严格读取正式检查点文件
 * @param path 正式文件路径
 * @param directory 当前项目检查点目录
 * @returns 严格解析后的检查点
 */
export function readContextCheckpoint(
    path: string,
    directory: string,
): ContextCheckpoint {
    if (!assertCheckpointDirectory(directory)) {
        throw new Error(`Context checkpoint directory does not exist: ${directory}`);
    }
    if (
        !isAbsolute(path)
        || resolve(path) !== path
        || dirname(path) !== directory
    ) {
        throw new Error(`Context checkpoint path is outside the current project directory: ${path}`);
    }
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`Context checkpoint is not a regular file: ${path}`);
    }
    const content = readUtf8(path);
    try {
        return parseContextCheckpoint(content, path);
    } catch (error) {
        throw new Error(`${path}: ${(error as Error).message}`);
    }
}

/**
 * 按文件名倒序列出可读检查点，并单列读不了的文件
 * @param directory 当前项目检查点目录
 */
export function listContextCheckpoints(directory: string): {
    checkpoints: ContextCheckpointSummary[];
    unreadable: Array<{filename: string; reason: string}>;
} {
    const checkpoints: ContextCheckpointSummary[] = [];
    const unreadable: Array<{filename: string; reason: string}> = [];
    if (!assertCheckpointDirectory(directory)) {
        return {checkpoints, unreadable};
    }
    const names = readdirSync(directory).filter((name) => name.endsWith(".md")).sort().reverse();
    for (const filename of names) {
        const path = join(directory, filename);
        try {
            const checkpoint = readContextCheckpoint(path, directory);
            checkpoints.push({
                path, filename, timestamp: checkpoint.timestamp, title: checkpoint.title,
                branch: checkpoint.branch, status: checkpoint.status,
            });
        } catch (error) {
            unreadable.push({filename, reason: (error as Error).message});
        }
    }
    return {checkpoints, unreadable};
}

/**
 * 将标题转换为文件名片段
 * @param title 保存标题
 * @returns 最长六十字符的文件名片段
 */
function titleSlug(title: string): string {
    return title.toLowerCase().replace(/[ \t]+/g, "-").replace(/[^a-z0-9.-]/g, "").slice(0, 60) || "untitled";
}

/**
 * 将保存时间转换为 UTC 文件名时间
 * @param timestamp 保存时间
 */
function checkpointTimestamp(timestamp: string): string {
    return `${timestamp.slice(0, 10).replaceAll("-", "")}-${timestamp.slice(11, 19).replaceAll(":", "")}`;
}

/**
 * 清理中断后留下的已知原子临时文件
 * @param directory 检查点目录
 */
function cleanupCheckpointTemps(directory: string): void {
    for (const name of readdirSync(directory)) {
        if (CHECKPOINT_TEMP_SUFFIX.test(name)) {
            rmSync(join(directory, name), {force: true});
        }
    }
}

/**
 * 新建检查点并通过正式读取接口确认内容
 * @param slug 项目标识
 * @param input 保存输入
 * @param env 环境变量
 */
export function writeContextCheckpoint(
    slug: string,
    input: unknown,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ContextCheckpointWriteResult {
    const directory = contextCheckpointDirectory(slug, env);
    const checkpoint: ContextCheckpoint = {
        ...parseContextCheckpointInput(input),
        status: "in-progress",
        timestamp: new Date().toISOString(),
    };
    const content = renderContextCheckpoint(checkpoint);
    if (Buffer.byteLength(content, "utf8") > MAX_CHECKPOINT_BYTES) {
        throw new Error("Context checkpoint exceeds the 256 KiB limit");
    }
    if (!assertCheckpointDirectory(directory)) {
        mkdirSync(directory, {recursive: true, mode: 0o700});
    }
    chmodSync(dirname(directory), 0o700);
    chmodSync(directory, 0o700);
    return withFileLock(join(directory, ".checkpoint-write"), "context checkpoint", () => {
        cleanupCheckpointTemps(directory);
        const occupied = new Set(readdirSync(directory));
        const base = `${checkpointTimestamp(checkpoint.timestamp)}-${titleSlug(checkpoint.title)}`;
        let filename = `${base}.md`;
        while (occupied.has(filename)) {
            filename = `${base}-${randomInt(36 ** 4).toString(36).padStart(4, "0")}.md`;
        }
        const path = join(directory, filename);
        writeFileAtomic(path, content, 0o600);
        chmodSync(path, 0o600);
        return {changed: true, path, checkpoint: readContextCheckpoint(path, directory)};
    });
}
