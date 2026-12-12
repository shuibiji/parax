/**
 * @fileoverview 管理上下文检查点的固定格式、保存、列表和读取
 */

import {randomInt} from "node:crypto";
import type {Database} from "bun:sqlite";
import {basename, dirname, isAbsolute, join, resolve, sep} from "node:path";
import {assertProjectSlug, newId, projectDbPath, refreshFts, withAccountDbReadOnly, withProjectDbReadOnly, type CheckpointRow} from "./db";
import {writePlanning} from "./plan-artifact";
import {paraxStateRoot} from "./project-settings";

// 检查点正文的固定节点顺序
const CONTEXT_CHECKPOINT_SECTIONS = [
    "Summary",
    "Decisions Made",
    "Remaining Work",
    "Notes",
] as const;

// 检查点允许的最大字节数
const MAX_CHECKPOINT_BYTES = 256 * 1024;
// 标题允许的最大字符数
const MAX_TITLE_LENGTH = 240;
// 语义节点允许的最大字符数
const MAX_SECTION_LENGTH = 64 * 1024;

/**
 * 保存检查点所需的内容和已采集状态
 */
interface ContextCheckpointInput {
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
interface ContextCheckpointSummary {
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
interface ContextCheckpointWriteResult {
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
    if (maxLength !== undefined && [...value].length > maxLength) {
        throw new Error(`Context checkpoint ${label} exceeds ${maxLength} characters`);
    }
    return value;
}

/**
 * 校验正文并去掉段末换行
 * @param value 待检查值
 * @param label 字段名称
 */
function sectionBody(value: unknown, label: string): string {
    if (typeof value !== "string" || value.trim().length === 0 || [...value].length > MAX_SECTION_LENGTH
        || value.includes("\0") || value.includes("\r")) {
        throw new Error(`Context checkpoint ${label} must contain valid non-empty text`);
    }
    return value.replace(/\n+$/, "");
}

/**
 * 解析保存输入并保留采集时的分支和路径
 * @param value 待解析值
 */
function parseContextCheckpointInput(value: unknown): ContextCheckpointInput {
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
        const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
        if (fenceMatch) {
            const marker = fenceMatch[1]![0] as "`" | "~";
            const size = fenceMatch[1]!.length;
            const rest = line.slice(fenceMatch[0].length);
            if (fence === null) {
                if (marker === "~" || !rest.includes("`")) {
                    fence = {marker, size};
                }
            } else if (fence.marker === marker && size >= fence.size && /^[ \t]*$/.test(rest)) {
                fence = null;
            }
            continue;
        }
        if (fence !== null) {
            continue;
        }
        const heading = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.+?))?[ \t]*$/s);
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
 * 解析固定 Markdown 并核对完整存档键
 * @param content 待解析内容
 * @param filename 数据库中的原始存档键
 */
function parseContextCheckpoint(content: string, filename: string): ContextCheckpoint {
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
        || headings[1]!.index < end + 4 || lines.slice(end + 3, headings[1]!.index).some((line) => line !== "")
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
    const base = `${checkpointTimestamp(timestamp)}-${titleSlug(checkpoint.title)}`;
    if (filename !== `${base}.md`
        && !(filename.startsWith(`${base}-`) && /^[a-z0-9]{4}\.md$/.test(filename.slice(base.length + 1)))) {
        throw new Error(`Context checkpoint filename does not match its timestamp and title: ${filename}`);
    }
    return checkpoint;
}

/**
 * 只读查询项目和当前用户，供私有存档和全文检索使用
 * @param root 状态根目录
 * @param slug 项目代号
 * @param read 项目查询
 */
export function readUserProject<T>(root: string, slug: string,
    read: (db: Database, projectId: string, userId: string | null) => T): T | null {
    assertProjectSlug(slug);
    const project = withAccountDbReadOnly(root, (db) => db.query<{id: string; userId: string | null}, [string]>(`
        SELECT id, (SELECT state_value FROM parax_sync_state WHERE state_key = 'current_user_id') AS userId
        FROM parax_projects WHERE slug = ? AND deleted_at IS NULL`).get(slug));
    return project && withProjectDbReadOnly(root, slug, (db) => read(db, project.id, project.userId));
}

// 解析存档所需的原始字段
type CheckpointContent = Pick<CheckpointRow, "checkpoint_key" | "content">;

/**
 * 在只读连接内按存档键倒序读取本人的存档
 * @param directory 存档引用中的项目库路径
 * @param key 精确存档键，传入空值时查询全部
 * @param read 按需读取查询结果的回调
 */
function withCheckpointRows<T>(directory: string, key: string | null, read: (rows: Iterable<CheckpointContent>) => T) {
    const root = dirname(dirname(dirname(directory)));
    const slug = basename(dirname(directory));
    return readUserProject(root, slug, (db, projectId, user) => {
        const query = db.query<CheckpointContent, [string, string | null, string | null]>(`
            SELECT checkpoint_key, content FROM parax_checkpoints
            WHERE project_id = ?1 AND created_by = ?2 AND deleted_at IS NULL AND (?3 IS NULL OR checkpoint_key = ?3)
            ORDER BY checkpoint_key DESC`);
        return read(query.iterate(projectId, user, key));
    });
}

/**
 * 按当前项目的精确引用读取本人存档
 * @param path 项目库路径和存档键组成的引用
 * @param directory 项目库路径
 */
export function readContextCheckpoint(
    path: string,
    directory: string,
): ContextCheckpoint {
    if (!isAbsolute(path) || resolve(path) !== path || dirname(path) !== directory) {
        throw new Error(`Context checkpoint path is outside the current project directory: ${path}`);
    }
    const row = withCheckpointRows(directory, basename(path), ([first]) => first);
    if (!row) {
        throw new Error(`Context checkpoint not found: ${path}`);
    }
    return parseContextCheckpoint(row.content, row.checkpoint_key);
}

/**
 * 按存档键倒序列出本人的有效存档，单列解析失败的记录
 * @param directory 项目库路径
 * @param latest 是否在找到第一条有效存档后停止
 */
export function listContextCheckpoints(directory: string, latest = false) {
    const checkpoints: ContextCheckpointSummary[] = [];
    const unreadable: Array<{filename: string; reason: string}> = [];
    const found = withCheckpointRows(directory, null, (rows) => {
        for (const {checkpoint_key: filename, content} of rows) {
            const path = `${directory}${sep}${filename}`;
            try {
                const checkpoint = parseContextCheckpoint(content, filename);
                checkpoints.push({
                    path, filename, timestamp: checkpoint.timestamp, title: checkpoint.title,
                    branch: checkpoint.branch, status: checkpoint.status,
                });
                if (latest) {
                    return {path, checkpoint};
                }
            } catch (error) {
                unreadable.push({filename, reason: `${path}: ${(error as Error).message}`});
            }
        }
    });
    return found ? {checkpoints, unreadable, latest: found} : {checkpoints, unreadable};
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
 * 发布新检查点并返回保存结果
 * @param slug 项目标识
 * @param input 保存输入
 * @param env 环境变量
 */
export function writeContextCheckpoint(
    slug: string,
    input: unknown,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ContextCheckpointWriteResult {
    const root = env.PARAX_STATE_ROOT ?? paraxStateRoot(env);
    const directory = projectDbPath(root, slug);
    const checkpoint: ContextCheckpoint = {
        ...parseContextCheckpointInput(input),
        status: "in-progress",
        timestamp: new Date().toISOString(),
    };
    for (const field of ["summary", "decisions_made", "remaining_work", "notes"] as const) {
        if (markdownHeadings(checkpoint[field]).some((heading) => heading.level <= 3)) {
            throw new Error(`Context checkpoint ${field} contains an extra fixed-level heading`);
        }
    }
    const content = renderContextCheckpoint(checkpoint);
    if (!content.isWellFormed()) {
        throw new Error("Context checkpoint text must be representable in UTF-8");
    }
    if (Buffer.byteLength(content, "utf8") > MAX_CHECKPOINT_BYTES) {
        throw new Error("Context checkpoint exceeds the 256 KiB limit");
    }
    return writePlanning(root, slug, (db, projectId, user, machine) => {
        const base = `${checkpointTimestamp(checkpoint.timestamp)}-${titleSlug(checkpoint.title)}`;
        const occupied = new Set(db.query<{checkpoint_key: string}, [string, string, string]>(`SELECT checkpoint_key
            FROM parax_checkpoints WHERE project_id = ? AND created_by = ? AND deleted_at IS NULL
            AND checkpoint_key GLOB ?`).all(projectId, user, `${base}*.md`).map((row) => row.checkpoint_key));
        let filename = `${base}.md`;
        while (occupied.has(filename)) {
            filename = `${base}-${randomInt(36 ** 4).toString(36).padStart(4, "0")}.md`;
        }
        const id = newId();
        db.run(`INSERT INTO parax_checkpoints (id, created_by, created_at, updated_by, updated_at, machine_id,
            project_id, checkpoint_key, branch, title, status, files_modified_json, session_duration_s, content)
            VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
        [id, user, checkpoint.timestamp, machine, projectId, filename, checkpoint.branch, checkpoint.title,
            checkpoint.status, JSON.stringify(checkpoint.files_modified), checkpoint.session_duration_s ?? null, content]);
        refreshFts(db, {source_table: "parax_checkpoints", source_id: id, title: checkpoint.title,
            content, tags: checkpoint.branch});
        return {changed: true, path: join(directory, filename), checkpoint};
    });
}
