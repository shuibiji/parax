/**
 * @fileoverview 定义上下文检查点的固定结构、磁盘事务和严格读取
 */

import {
    chmodSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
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

// 检查点文件名的固定结构
const CHECKPOINT_FILENAME = /^(\d{8})-(\d{6})-(\d{4})-([a-z0-9.-]{1,60})\.md$/;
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

// 可记录为来源的正式 Skill 名称
const ACTIVE_SKILLS = new Set([
    "autoplan",
    "bdd",
    "careful",
    "checklists",
    "codex",
    "design-consultation",
    "design-html",
    "design-review",
    "design-shotgun",
    "freeze",
    "implement",
    "learn",
    "plan",
    "plan-case-review",
    "plan-design-review",
    "plan-eng-review",
    "plan-review",
    "plan-tune",
    "qa",
    "qa-only",
    "review",
    "ship",
    "tdd",
    "unfreeze",
    "upgrade",
]);

/**
 * 上下文检查点的固定语义结构
 */
export interface ContextCheckpoint {
    branch: string;
    head: string;
    dirty: "yes" | "no";
    source_skill: string;
    title: string;
    summary: string;
    decisions_made: string;
    remaining_work: string;
    notes: string;
}

/**
 * 保存检查点所需的语义输入
 */
export interface ContextCheckpointInput {
    title: string;
    source_skill: string;
    summary: string;
    decisions_made: string;
    remaining_work: string;
    notes: string;
}

/**
 * 检查点列表使用的已验证元数据
 */
export interface ContextCheckpointSummary {
    path: string;
    filename: string;
    timestamp: string;
    sequence: number;
    title: string;
    branch: string;
    head: string;
    dirty: "yes" | "no";
    source_skill: string;
}

/**
 * 检查点写入结果
 */
export interface ContextCheckpointWriteResult {
    changed: boolean;
    path: string;
    checkpoint: ContextCheckpoint;
}

interface ParsedFilename {
    timestamp: string;
    sequence: number;
    titleSlug: string;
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
 * 拒绝对象中的未知字段
 * @param value 待检查对象
 * @param allowed 允许的字段
 * @param label 错误标签
 */
function assertExactFields(
    value: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new Error(`${label} contains unknown field: ${unknown[0]}`);
    }
    const missing = allowed.filter((key) => !Object.hasOwn(value, key));
    if (missing.length > 0) {
        throw new Error(`${label} is missing required field: ${missing[0]}`);
    }
}

/**
 * 校验不允许控制字符的单行文本
 * @param value 待检查值
 * @param label 字段名称
 * @param maxLength 最大字符数
 * @returns 校验后的文本
 */
function singleLine(value: unknown, label: string, maxLength: number): string {
    if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
        throw new Error(`Context checkpoint ${label} must be a non-empty string up to ${maxLength} characters`);
    }
    if (value.trim() !== value || /[\0\r\n]/.test(value)) {
        throw new Error(`Context checkpoint ${label} must be one canonical line`);
    }
    return value;
}

/**
 * 校验检查点的语义正文
 * @param value 待检查值
 * @param label 字段名称
 * @returns 校验后的正文
 */
function sectionBody(value: unknown, label: string): string {
    if (typeof value !== "string") {
        throw new Error(`Context checkpoint ${label} must be a string`);
    }
    if (
        value.length === 0
        || value.length > MAX_SECTION_LENGTH
        || value.trim() !== value
        || value.includes("\0")
        || value.includes("\r")
    ) {
        throw new Error(`Context checkpoint ${label} must contain canonical non-empty text`);
    }
    return value;
}

/**
 * 校验来源 Skill 名称
 * @param value 待检查值
 * @returns 校验后的来源 Skill
 */
function sourceSkill(value: unknown): string {
    const parsed = singleLine(value, "source_skill", 64);
    if (parsed === "context-save" || parsed === "context-restore") {
        throw new Error("Context checkpoint source_skill cannot be context-save or context-restore");
    }
    if (parsed !== "none" && !ACTIVE_SKILLS.has(parsed)) {
        throw new Error(`Context checkpoint source_skill is invalid: ${parsed}`);
    }
    return parsed;
}

/**
 * 严格解析保存命令的语义输入
 * @param value 待解析值
 * @returns 闭合的保存输入
 */
export function parseContextCheckpointInput(value: unknown): ContextCheckpointInput {
    if (!isRecord(value)) {
        throw new Error("Context checkpoint input must be an object");
    }
    assertExactFields(value, [
        "title",
        "source_skill",
        "summary",
        "decisions_made",
        "remaining_work",
        "notes",
    ], "Context checkpoint input");
    return {
        title: singleLine(value.title, "title", MAX_TITLE_LENGTH),
        source_skill: sourceSkill(value.source_skill),
        summary: sectionBody(value.summary, "summary"),
        decisions_made: sectionBody(value.decisions_made, "decisions_made"),
        remaining_work: sectionBody(value.remaining_work, "remaining_work"),
        notes: sectionBody(value.notes, "notes"),
    };
}

/**
 * 检查字符串中的代码围栏是否闭合
 * @param text 待检查文本
 */
function assertClosedCodeFences(text: string): void {
    let fence: {marker: "`" | "~"; size: number} | null = null;
    for (const line of text.split("\n")) {
        const match = line.match(/^\s{0,3}(`{3,}|~{3,})/);
        if (!match) {
            continue;
        }
        const marker = match[1]![0] as "`" | "~";
        const size = match[1]!.length;
        if (fence === null) {
            fence = {marker, size};
        } else if (fence.marker === marker && size >= fence.size) {
            fence = null;
        }
    }
    if (fence !== null) {
        throw new Error("Context checkpoint contains an unclosed code fence");
    }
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
            } else if (fence.marker === marker && size >= fence.size) {
                fence = null;
            }
            continue;
        }
        if (fence !== null) {
            continue;
        }
        const heading = line.match(/^(#{1,6})\s+(.+?)\s*$/);
        if (heading) {
            headings.push({level: heading[1]!.length, title: heading[2]!, index});
        }
    }
    return headings;
}

/**
 * 校验文件名中的 UTC 日期时间
 * @param date 日期字段
 * @param time 时间字段
 */
function assertUtcDateTime(date: string, time: string): void {
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(4, 6));
    const day = Number(date.slice(6, 8));
    const hour = Number(time.slice(0, 2));
    const minute = Number(time.slice(2, 4));
    const second = Number(time.slice(4, 6));
    const instant = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (
        instant.getUTCFullYear() !== year
        || instant.getUTCMonth() + 1 !== month
        || instant.getUTCDate() !== day
        || instant.getUTCHours() !== hour
        || instant.getUTCMinutes() !== minute
        || instant.getUTCSeconds() !== second
    ) {
        throw new Error("Context checkpoint filename contains an invalid UTC timestamp");
    }
}

/**
 * 解析检查点文件名
 * @param path 文件路径或文件名
 * @returns 文件名元数据
 */
function parseCheckpointFilename(path: string): ParsedFilename {
    const match = basename(path).match(CHECKPOINT_FILENAME);
    if (!match) {
        throw new Error(`Invalid context checkpoint filename: ${basename(path)}`);
    }
    assertUtcDateTime(match[1]!, match[2]!);
    const sequence = Number(match[3]);
    if (sequence < 1 || sequence > 9999) {
        throw new Error("Context checkpoint sequence must be between 0001 and 9999");
    }
    return {
        timestamp: `${match[1]}-${match[2]}`,
        sequence,
        titleSlug: match[4]!,
    };
}

/**
 * 检查路径是否符合检查点文件名合同
 * @param path 待检查路径
 * @returns 是否为合法文件名
 */
export function isContextCheckpointFilename(path: string): boolean {
    try {
        parseCheckpointFilename(path);
        return true;
    } catch {
        return false;
    }
}

/**
 * 渲染上下文检查点的固定 Markdown
 * @param checkpoint 已校验的语义结构
 * @returns 规范 Markdown
 */
export function renderContextCheckpoint(checkpoint: ContextCheckpoint): string {
    return [
        "---",
        `branch: ${checkpoint.branch}`,
        `head: ${checkpoint.head}`,
        `dirty: ${checkpoint.dirty}`,
        `source_skill: ${checkpoint.source_skill}`,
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
 * 解析固定顺序的 frontmatter
 * @param lines 文件行
 * @returns frontmatter 字段
 */
function parseFrontmatter(lines: string[]): Pick<ContextCheckpoint, "branch" | "head" | "dirty" | "source_skill"> {
    if (lines[0] !== "---" || lines[5] !== "---" || lines[6] !== "") {
        throw new Error("Context checkpoint frontmatter boundary is invalid");
    }
    const expected = ["branch", "head", "dirty", "source_skill"] as const;
    const values: Record<string, string> = {};
    for (const [index, key] of expected.entries()) {
        const line = lines[index + 1] ?? "";
        const prefix = `${key}: `;
        if (!line.startsWith(prefix)) {
            throw new Error(`Context checkpoint frontmatter must contain ${key} in fixed order`);
        }
        values[key] = line.slice(prefix.length);
    }
    const branch = singleLine(values.branch, "branch", 255);
    const head = singleLine(values.head, "head", 64);
    if (head !== "unknown" && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)) {
        throw new Error("Context checkpoint head must be unknown or a 40/64-character lowercase hash");
    }
    if (values.dirty !== "yes" && values.dirty !== "no") {
        throw new Error("Context checkpoint dirty must be yes or no");
    }
    return {
        branch,
        head,
        dirty: values.dirty,
        source_skill: sourceSkill(values.source_skill),
    };
}

/**
 * 解析固定 Markdown 并拒绝节点漂移
 * @param content 待解析内容
 * @param expectedPath 可选的正式文件路径
 * @returns 严格解析后的检查点
 */
export function parseContextCheckpoint(
    content: string,
    expectedPath?: string,
): ContextCheckpoint {
    if (Buffer.byteLength(content, "utf8") > MAX_CHECKPOINT_BYTES) {
        throw new Error("Context checkpoint exceeds the 256 KiB limit");
    }
    if (content.includes("\0")) {
        throw new Error("Context checkpoint contains NUL");
    }
    if (content.includes("\r")) {
        throw new Error("Context checkpoint must use LF line endings");
    }
    if (!content.endsWith("\n") || content.endsWith("\n\n")) {
        throw new Error("Context checkpoint must end with exactly one newline");
    }
    if (expectedPath !== undefined) {
        parseCheckpointFilename(expectedPath);
    }
    assertClosedCodeFences(content);

    const lines = content.split("\n");
    const frontmatter = parseFrontmatter(lines);
    const headings = markdownHeadings(content);
    if (headings.length !== 5) {
        throw new Error("Context checkpoint must contain exactly five fixed headings");
    }
    if (headings[0]!.level !== 2 || !headings[0]!.title.startsWith("Working on: ")) {
        throw new Error("Context checkpoint must start with the fixed Working on heading");
    }
    const expectedHeadings = CONTEXT_CHECKPOINT_SECTIONS.map((title) => ({level: 3, title}));
    for (const [index, expected] of expectedHeadings.entries()) {
        const actual = headings[index + 1];
        if (actual?.level !== expected.level || actual.title !== expected.title) {
            throw new Error(`Context checkpoint section ${index + 1} must be ${expected.title}`);
        }
    }

    const headingLines = headings.map((heading) => ({
        line: `${"#".repeat(heading.level)} ${heading.title}`,
        index: heading.index,
    }));
    if (
        headingLines.length !== 5
        || headingLines[0]!.line !== `## ${headings[0]!.title}`
        || headingLines[0]!.index !== 7
    ) {
        throw new Error("Context checkpoint headings are duplicated or misplaced");
    }
    const title = singleLine(headings[0]!.title.slice("Working on: ".length), "title", MAX_TITLE_LENGTH);
    const bodies = headingLines.slice(1).map(({index}, bodyIndex) => {
        const nextIndex = headingLines[bodyIndex + 2]?.index ?? lines.length - 1;
        if (lines[index + 1] !== "") {
            throw new Error(`Context checkpoint section ${CONTEXT_CHECKPOINT_SECTIONS[bodyIndex]} requires a blank line`);
        }
        return sectionBody(
            lines.slice(index + 2, nextIndex).join("\n").trimEnd(),
            CONTEXT_CHECKPOINT_SECTIONS[bodyIndex]!,
        );
    });
    const checkpoint: ContextCheckpoint = {
        ...frontmatter,
        title,
        summary: bodies[0]!,
        decisions_made: bodies[1]!,
        remaining_work: bodies[2]!,
        notes: bodies[3]!,
    };
    if (renderContextCheckpoint(checkpoint) !== content) {
        throw new Error("Context checkpoint bytes are not canonical");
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
    if (!isAbsolute(rawRoot) || resolve(rawRoot) !== rawRoot) {
        throw new Error("Context checkpoint state root must be an absolute canonical path");
    }
    return join(rawRoot, "projects", slug, "checkpoints");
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
        return new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`Context checkpoint is not valid UTF-8: ${path}`);
    }
}

/**
 * 核对项目状态目录不是符号链接或其他文件类型
 * @param directory 检查点目录
 */
function assertProjectDirectory(directory: string): void {
    const projectDirectory = dirname(directory);
    let stat;
    try {
        stat = lstatSync(projectDirectory);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return;
        }
        throw error;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`Context checkpoint project directory is not a regular directory: ${projectDirectory}`);
    }
}

/**
 * 核对检查点目录不是符号链接或其他文件类型
 * @param directory 检查点目录
 * @returns 目录是否存在
 */
function assertCheckpointDirectory(directory: string): boolean {
    assertProjectDirectory(directory);
    let stat;
    try {
        stat = lstatSync(directory);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return false;
        }
        throw error;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`Context checkpoint directory is not a regular directory: ${directory}`);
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
        || !isContextCheckpointFilename(path)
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
 * 严格读取并排序当前项目的全部正式候选
 * @param directory 当前项目检查点目录
 * @returns 按文件名倒序排列的检查点摘要
 */
export function listContextCheckpoints(directory: string): ContextCheckpointSummary[] {
    if (!assertCheckpointDirectory(directory)) {
        return [];
    }
    const names = readdirSync(directory)
        .filter((name) => name.endsWith(".md"))
        .sort((left, right) => right.localeCompare(left));
    return names.map((filename) => {
        const path = join(directory, filename);
        try {
            const metadata = parseCheckpointFilename(path);
            const checkpoint = readContextCheckpoint(path, directory);
            return {
                path,
                filename,
                timestamp: metadata.timestamp,
                sequence: metadata.sequence,
                title: checkpoint.title,
                branch: checkpoint.branch,
                head: checkpoint.head,
                dirty: checkpoint.dirty,
                source_skill: checkpoint.source_skill,
            };
        } catch (error) {
            const message = (error as Error).message;
            throw new Error(message.includes(path) ? message : `${path}: ${message}`);
        }
    });
}

/**
 * 将标题转换为文件名片段
 * @param title 保存标题
 * @returns 最长六十字符的文件名片段
 */
function titleSlug(title: string): string {
    const slug = title
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9.]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^[-.]+|[-.]+$/g, "")
        .slice(0, 60)
        .replace(/[-.]+$/g, "");
    return slug || "context";
}

/**
 * 返回当前 UTC 文件名时间戳
 * @param env 环境变量
 * @returns 固定格式时间戳
 */
function checkpointTimestamp(env: Readonly<NodeJS.ProcessEnv>): string {
    const configured = env.PARAX_CONTEXT_TIMESTAMP;
    if (configured !== undefined) {
        if (!/^\d{8}-\d{6}$/.test(configured)) {
            throw new Error("PARAX_CONTEXT_TIMESTAMP must use YYYYMMDD-HHMMSS");
        }
        const [date, time] = configured.split("-");
        assertUtcDateTime(date!, time!);
        return configured;
    }
    const now = new Date().toISOString();
    return `${now.slice(0, 10).replaceAll("-", "")}-${now.slice(11, 19).replaceAll(":", "")}`;
}

/**
 * 读取当前 Git 元数据
 * @param cwd 仓库工作目录
 * @returns 分支、提交和脏状态
 */
function currentGitState(cwd: string): Pick<ContextCheckpoint, "branch" | "head" | "dirty"> {
    /**
     * 在仓库里运行 Git 命令，失败时返回空字符串
     * @param args Git 参数
     * @returns 去掉首尾空白的标准输出
     */
    const run = (args: string[]): string => {
        const result = Bun.spawnSync(["git", "-C", cwd, ...args], {
            stdout: "pipe",
            stderr: "pipe",
        });
        return result.exitCode === 0 ? result.stdout.toString().trim() : "";
    };
    const branch = run(["branch", "--show-current"]) || "unknown";
    const head = run(["rev-parse", "HEAD"]) || "unknown";
    const dirty = run(["status", "--porcelain"]) === "" ? "no" : "yes";
    return {
        branch: singleLine(branch, "branch", 255),
        head: head === "unknown" ? head : head.toLowerCase(),
        dirty,
    };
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
 * 创建或复用相同内容的上下文检查点
 * @param slug 项目标识
 * @param input 保存语义输入
 * @param cwd 当前仓库目录
 * @param env 环境变量
 * @returns 写入结果
 */
export function writeContextCheckpoint(
    slug: string,
    input: ContextCheckpointInput,
    cwd: string = process.cwd(),
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ContextCheckpointWriteResult {
    const directory = contextCheckpointDirectory(slug, env);
    const canonicalInput = parseContextCheckpointInput(input);
    const timestamp = checkpointTimestamp(env);
    const slugPart = titleSlug(canonicalInput.title);
    const checkpoint: ContextCheckpoint = {
        ...currentGitState(cwd),
        source_skill: canonicalInput.source_skill,
        title: canonicalInput.title,
        summary: canonicalInput.summary,
        decisions_made: canonicalInput.decisions_made,
        remaining_work: canonicalInput.remaining_work,
        notes: canonicalInput.notes,
    };
    const content = renderContextCheckpoint(checkpoint);
    parseContextCheckpoint(content);

    return withFileLock(join(directory, ".checkpoint-write"), "context checkpoint", () => {
        if (assertCheckpointDirectory(directory)) {
            chmodSync(directory, 0o700);
        } else {
            mkdirSync(directory, {recursive: true, mode: 0o700});
            chmodSync(directory, 0o700);
        }
        chmodSync(dirname(directory), 0o700);
        cleanupCheckpointTemps(directory);
        const existing = listContextCheckpoints(directory);
        for (const candidate of existing) {
            if (
                candidate.timestamp === timestamp
                && candidate.filename.endsWith(`-${slugPart}.md`)
                && renderContextCheckpoint(readContextCheckpoint(candidate.path, directory)) === content
            ) {
                return {changed: false, path: candidate.path, checkpoint};
            }
        }

        for (let sequence = 1; sequence <= 9999; sequence++) {
            const filename = `${timestamp}-${String(sequence).padStart(4, "0")}-${slugPart}.md`;
            const path = join(directory, filename);
            if (existing.some((candidate) => candidate.filename === filename)) {
                continue;
            }
            writeFileAtomic(path, content, 0o600);
            chmodSync(path, 0o600);
            const verified = readContextCheckpoint(path, directory);
            return {changed: true, path, checkpoint: verified};
        }
        throw new Error(`Context checkpoint sequence is exhausted for ${timestamp}`);
    });
}
