/**
 * @fileoverview 管理设计审计证据、截图与最终报告
 */

import {createHash, randomUUID} from "node:crypto";
import {
    chmodSync,
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
} from "node:fs";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";

import {
    MAX_SCREENSHOT_DIMENSION,
    MAX_SCREENSHOT_PIXELS,
    validateBrowserUrl,
} from "./browser-commands.ts";
import {readImageMetadata} from "./image-metadata.ts";
import {readVisualComparisonArtifact} from "./design-visual-comparison.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 设计审计所关联的计划、批准图片与成品记录
export interface DesignAuditComparison {
    plan?: string;
    mockupPath?: string;
    finalizedRunId?: string;
}

// 设计审计截图所属阶段
export type DesignAuditScreenshotPhase = "evidence" | "before" | "after";

// 已登记截图的尺寸、路径与时间信息
export interface DesignAuditScreenshot {
    id: string;
    phase: DesignAuditScreenshotPhase;
    width: number;
    height: number;
    path: string;
    sha256: string;
    addedAt: string;
}

// 设计审计的持久化状态
export interface DesignAuditState {
    version: 1;
    auditId: string;
    slug: string;
    targetUrl: string;
    compared: DesignAuditComparison;
    status: "open" | "finalized";
    screenshots: DesignAuditScreenshot[];
    reportPath: string | null;
    reportSha256: string | null;
    reportBytes: number | null;
    summary: string | null;
    createdAt: string;
    updatedAt: string;
    finalizedAt: string | null;
}

// 枚举结果中的审计目录与状态
export interface ListedDesignAudit {
    auditDir: string;
    audit: DesignAuditState;
}

// 审计标识符允许的格式
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// 计划文件名的固定结构
const PLAN_BASENAME = /^.+-plan-\d{8}-\d{6}\.md$/;
// 需要从 URL 中遮蔽的敏感查询键
const SENSITIVE_QUERY_KEY = /auth|code|credential|key|password|secret|session|signature|token/i;
// 审计状态的固定字段
const AUDIT_FIELDS = [
    "version",
    "auditId",
    "slug",
    "targetUrl",
    "compared",
    "status",
    "screenshots",
    "reportPath",
    "reportSha256",
    "reportBytes",
    "summary",
    "createdAt",
    "updatedAt",
    "finalizedAt",
] as const;
// 审计截图记录的固定字段
const SCREENSHOT_FIELDS = ["id", "phase", "width", "height", "path", "sha256", "addedAt"] as const;
// 审计原子写入临时文件的固定模式
const AUDIT_TEMP_FILE = /^(?:audit\.json|report\.md)\.\d+\.[0-9a-f-]{36}\.tmp$/;

// 尚未完成结构校验的审计 JSON
interface RawJsonArtifact {
    content: string;
    value: unknown;
}

/**
 * 序列化设计审计的规范 JSON 字节
 * @param value 待序列化的值
 * @returns 使用 LF 且仅含一个结尾换行的 JSON
 */
function serializeJson(value: unknown): string {
    return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * 返回设计审计项目族的锁目标
 * @param auditDir 单个审计目录
 * @returns 位于项目目录中的锁目标
 */
function auditFamilyLockTarget(auditDir: string): string {
    return join(dirname(dirname(auditDir)), ".parax-design-audits");
}

/**
 * 串行执行设计审计项目族事务
 * @param auditDir 单个审计目录
 * @param label 事务操作名称
 * @param action 锁内执行的操作
 * @returns 操作结果
 */
function withAuditTransaction<T>(
    auditDir: string,
    label: string,
    action: () => T,
): T {
    return withFileLock(auditFamilyLockTarget(auditDir), label, action);
}

/**
 * 读取并校验设计审计状态的基础字节
 * @param auditDir 审计目录
 * @returns 原始字节和解析值
 */
function readAuditArtifact(auditDir: string): RawJsonArtifact {
    const path = join(auditDir, "audit.json");
    if (!existsSync(path)) {
        throw new Error(`design audit state is missing in ${auditDir}`);
    }
    const file = lstatSync(path);
    if (file.isSymbolicLink() || !file.isFile()) {
        throw new Error(`design audit state must be a regular file in ${auditDir}`);
    }
    const content = readFileSync(path, "utf8");
    if (
        content.includes("\0")
        || content.includes("\r")
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        throw new Error(`invalid design audit canonical bytes in ${path}`);
    }
    try {
        return {content, value: JSON.parse(content) as unknown};
    } catch (error) {
        throw new Error(`cannot parse design audit in ${auditDir}: ${(error as Error).message}`);
    }
}

/**
 * 读取规范的设计审计报告正文
 * @param path 报告文件路径
 * @param label 报告用途名称
 * @returns 已校验的报告字节
 */
function readCanonicalReport(path: string, label: string): Buffer {
    const file = lstatSync(path);
    if (file.isSymbolicLink() || !file.isFile()) {
        throw new Error(`${label} must be a regular file`);
    }
    const content = readFileSync(path);
    const text = content.toString("utf8");
    if (
        content.length < 1
        || content.length > 5 * 1024 * 1024
        || !Buffer.from(text, "utf8").equals(content)
        || text.includes("\0")
        || text.includes("\r")
        || !text.endsWith("\n")
        || text.endsWith("\n\n")
        || !text.trim()
    ) {
        throw new Error(`${label} must use canonical UTF-8 LF bytes and one final newline`);
    }
    return content;
}

/**
 * 清理设计审计中断后留下的原子临时文件
 * @param auditDir 审计目录
 */
function cleanupAuditTemps(auditDir: string): void {
    if (!existsSync(auditDir)) {
        return;
    }
    for (const name of readdirSync(auditDir)) {
        if (!AUDIT_TEMP_FILE.test(name)) {
            continue;
        }
        const path = join(auditDir, name);
        const file = lstatSync(path);
        if (file.isSymbolicLink() || !file.isFile()) {
            throw new Error(`invalid design audit temporary file ${path}`);
        }
        rmSync(path, {force: true});
    }
}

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
 * 校验值是否为规范的 ISO 时间字符串
 *
 * @param value 待检查的值
 * @returns 时间字符串是否有效且已规范化
 */
function validDate(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

/**
 * 判断记录是否恰好包含指定键集合
 *
 * @param value 待检查的记录
 * @param keys 允许且必须存在的键
 * @returns 记录键集合是否完全匹配
 */
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...keys].sort();
    return actual.length === expected.length
        && expected.every((key, index) => actual[index] === key);
}

/**
 * 判断子路径是否位于父目录内
 *
 * @param parent 父目录路径
 * @param child 待检查的子路径
 * @returns 子路径是否位于父目录内或与其相同
 */
function inside(parent: string, child: string): boolean {
    const relativePath = relative(parent, child);
    return relativePath === ""
        || (
            relativePath !== ".."
            && !relativePath.startsWith(`..${sep}`)
            && !isAbsolute(relativePath)
        );
}

/**
 * 遮蔽 URL 查询参数和片段中的敏感值
 *
 * @param value 待处理的浏览器 URL
 * @returns 已验证并遮蔽敏感值的 URL
 */
function redactUrl(value: string): string {
    const url = new URL(validateBrowserUrl(value));
    for (const key of [...url.searchParams.keys()]) {
        if (SENSITIVE_QUERY_KEY.test(key)) {
            url.searchParams.set(key, "[REDACTED]");
        }
    }
    const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
    let changed = false;
    for (const key of [...fragment.keys()]) {
        if (!SENSITIVE_QUERY_KEY.test(key)) {
            continue;
        }
        fragment.set(key, "[REDACTED]");
        changed = true;
    }
    if (changed) {
        url.hash = fragment.toString();
    }
    return url.href;
}

/**
 * 校验并规范化审计关联记录
 *
 * @param value 待规范化的关联记录
 * @returns 仅包含有效字段的关联记录
 */
function normalizeCompared(value: unknown): DesignAuditComparison {
    if (!isRecord(value)) {
        throw new Error("design audit comparison must be an object");
    }
    const allowed = new Set(["plan", "mockupPath", "finalizedRunId"]);
    if (Object.keys(value).some((key) => !allowed.has(key))) {
        throw new Error("design audit comparison has unknown fields");
    }
    const result: DesignAuditComparison = {};
    if (value.plan !== undefined) {
        if (
            typeof value.plan !== "string"
            || basename(value.plan) !== value.plan
            || !PLAN_BASENAME.test(value.plan)
        ) {
            throw new Error("compared Plan must be a canonical Plan basename");
        }
        result.plan = value.plan;
    }
    for (const key of ["mockupPath", "finalizedRunId"] as const) {
        const item = value[key];
        if (item !== undefined) {
            if (typeof item !== "string" || (key === "mockupPath" ? !isAbsolute(item) : !ID.test(item))) {
                throw new Error(`invalid compared ${key}`);
            }
            result[key] = item;
        }
    }
    return result;
}

/**
 * 以受限权限写入审计状态
 *
 * @param auditDir 审计目录
 * @param audit 待持久化的审计状态
 */
function writeState(auditDir: string, audit: DesignAuditState): void {
    mkdirSync(auditDir, {recursive: true, mode: 0o700});
    chmodSync(auditDir, 0o700);
    const target = join(auditDir, "audit.json");
    writeFileAtomic(target, serializeJson(audit));
    chmodSync(target, 0o600);
}

/**
 * 通过临时文件原子复制审计产物
 *
 * @param source 源文件路径
 * @param target 目标文件路径
 */
function copyFileAtomic(source: string, target: string): void {
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(target), {recursive: true, mode: 0o700});
        copyFileSync(source, temp);
        renameSync(temp, target);
        chmodSync(target, 0o600);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
}

/**
 * 校验 PNG 文件及其按上限缩放后的尺寸
 *
 * @param path PNG 文件路径
 * @param width 声明的视口宽度
 * @param height 声明的视口高度
 * @returns 文件格式与尺寸是否匹配
 */
function validPng(path: string, width: number, height: number): boolean {
    try {
        const metadata = readImageMetadata(path);
        if (metadata.mimeType !== "image/png") {
            return false;
        }
        const longest = Math.max(width, height);
        if (longest <= MAX_SCREENSHOT_DIMENSION) {
            return metadata.width === width && metadata.height === height;
        }
        const scale = MAX_SCREENSHOT_DIMENSION / longest;
        return metadata.width === Math.max(1, Math.round(width * scale))
            && metadata.height === Math.max(1, Math.round(height * scale));
    } catch {
        return false;
    }
}

/**
 * 解析并校验磁盘中的审计状态及其证据文件
 *
 * @param value 待解析的原始值
 * @param auditDir 审计目录
 * @returns 有效的审计状态，校验失败时返回 null
 */
function parseAudit(value: unknown, auditDir: string): DesignAuditState | null {
    if (
        !isRecord(value)
        || !exactKeys(value, AUDIT_FIELDS)
        || value.version !== 1
        || typeof value.auditId !== "string"
        || !ID.test(value.auditId)
        || value.auditId !== basename(auditDir)
        || typeof value.slug !== "string"
        || !ID.test(value.slug)
        || value.slug !== basename(dirname(dirname(auditDir)))
        || typeof value.targetUrl !== "string"
        || !isRecord(value.compared)
        || !["open", "finalized"].includes(value.status as string)
        || !Array.isArray(value.screenshots)
        || !validDate(value.createdAt)
        || !validDate(value.updatedAt)
        || value.updatedAt < value.createdAt
        || !(value.finalizedAt === null || validDate(value.finalizedAt))
    ) {
        return null;
    }
    let compared: DesignAuditComparison;
    try {
        compared = normalizeCompared(value.compared as DesignAuditComparison);
    } catch {
        return null;
    }
    let targetUrl: string;
    try {
        targetUrl = redactUrl(value.targetUrl);
    } catch {
        return null;
    }
    if (targetUrl !== value.targetUrl) {
        return null;
    }

    const screenshots: DesignAuditScreenshot[] = [];
    const screenshotIds = new Set<string>();
    let lastAddedAt = value.createdAt;
    for (const item of value.screenshots) {
        if (
            !isRecord(item)
            || !exactKeys(item, SCREENSHOT_FIELDS)
        ) {
            return null;
        }
        const phase = item.phase as DesignAuditScreenshotPhase;
        if (
            typeof item.id !== "string"
            || !ID.test(item.id)
            || !(["evidence", "before", "after"] as const).includes(phase)
            || !Number.isInteger(item.width)
            || (item.width as number) < 1
            || !Number.isInteger(item.height)
            || (item.height as number) < 1
            || (item.width as number) * (item.height as number) > MAX_SCREENSHOT_PIXELS
            || typeof item.path !== "string"
            || typeof item.sha256 !== "string"
            || !/^[a-f0-9]{64}$/.test(item.sha256)
            || !validDate(item.addedAt)
            || item.addedAt < lastAddedAt
        ) {
            return null;
        }
        const expectedPath = join(auditDir, "screenshots", `${item.id}.png`);
        if (
            screenshotIds.has(item.id)
            || resolve(item.path) !== resolve(expectedPath)
            || !existsSync(item.path)
            || lstatSync(item.path).isSymbolicLink()
            || !lstatSync(item.path).isFile()
            || !validPng(item.path, item.width as number, item.height as number)
        ) {
            return null;
        }
        try {
            const metadata = readImageMetadata(item.path);
            if (
                metadata.sha256 !== item.sha256
                || !inside(realpathSync(auditDir), realpathSync(item.path))
            ) {
                return null;
            }
        } catch {
            return null;
        }
        screenshotIds.add(item.id);
        screenshots.push({
            id: item.id,
            phase,
            width: item.width as number,
            height: item.height as number,
            path: item.path,
            sha256: item.sha256,
            addedAt: item.addedAt,
        });
        lastAddedAt = item.addedAt;
    }

    const status = value.status as DesignAuditState["status"];
    if (status === "open") {
        if (
            value.reportPath !== null
            || value.reportSha256 !== null
            || value.reportBytes !== null
            || value.summary !== null
            || value.finalizedAt !== null
        ) {
            return null;
        }
    } else {
        if (
            screenshots.length === 0
            || typeof value.reportPath !== "string"
            || resolve(value.reportPath) !== resolve(join(auditDir, "report.md"))
            || typeof value.reportSha256 !== "string"
            || !/^[a-f0-9]{64}$/.test(value.reportSha256)
            || !Number.isInteger(value.reportBytes)
            || (value.reportBytes as number) < 1
            || (value.reportBytes as number) > 5 * 1024 * 1024
            || typeof value.summary !== "string"
            || value.summary.trim() !== value.summary
            || value.summary.length === 0
            || !validDate(value.finalizedAt)
            || value.finalizedAt !== value.updatedAt
            || value.finalizedAt < lastAddedAt
        ) {
            return null;
        }
        try {
            if (
                !existsSync(value.reportPath)
                || lstatSync(value.reportPath).isSymbolicLink()
                || !lstatSync(value.reportPath).isFile()
                || !inside(realpathSync(auditDir), realpathSync(value.reportPath))
            ) {
                return null;
            }
            const report = readCanonicalReport(value.reportPath, "design audit report");
            if (
                report.length !== value.reportBytes
                || createHash("sha256").update(report).digest("hex") !== value.reportSha256
            ) {
                return null;
            }
        } catch (error) {
            if ((error as Error).message.includes("canonical")) {
                throw error;
            }
            return null;
        }
    }
    return {
        version: 1,
        auditId: value.auditId,
        slug: value.slug,
        targetUrl,
        compared,
        status,
        screenshots,
        reportPath: value.reportPath as string | null,
        reportSha256: value.reportSha256 as string | null,
        reportBytes: value.reportBytes as number | null,
        summary: value.summary as string | null,
        createdAt: value.createdAt,
        updatedAt: value.updatedAt,
        finalizedAt: value.finalizedAt as string | null,
    };
}

/**
 * 创建新的设计审计并写入初始状态
 *
 * @param options 状态目录、审计标识、目标 URL 与关联记录
 * @returns 审计目录及初始状态
 */
function createDesignAuditUnlocked(options: {
    stateRoot: string;
    slug: string;
    auditId: string;
    targetUrl: string;
    compared: DesignAuditComparison;
    now?: Date;
}): {auditDir: string; audit: DesignAuditState} {
    if (!ID.test(options.slug)) {
        throw new Error("invalid design audit project slug");
    }
    if (!ID.test(options.auditId)) {
        throw new Error("invalid design audit ID");
    }
    const auditDir = join(
        options.stateRoot,
        "projects",
        options.slug,
        "design-audits",
        options.auditId,
    );
    const targetUrl = redactUrl(options.targetUrl);
    const compared = normalizeCompared(options.compared);
    if (existsSync(auditDir)) {
        cleanupAuditTemps(auditDir);
        try {
            const audit = readDesignAuditUnlocked(auditDir);
            const same = audit.slug === options.slug
                && audit.targetUrl === targetUrl
                && audit.compared.plan === compared.plan
                && audit.compared.mockupPath === compared.mockupPath
                && audit.compared.finalizedRunId === compared.finalizedRunId;
            if (same) {
                return {auditDir, audit};
            }
            throw new Error(`design audit identity conflict: ${options.auditId}`);
        } catch (error) {
            if (readdirSync(auditDir).length !== 0) {
                throw error;
            }
        }
    }
    const now = options.now ?? new Date();
    const audit: DesignAuditState = {
        version: 1,
        auditId: options.auditId,
        slug: options.slug,
        targetUrl,
        compared,
        status: "open",
        screenshots: [],
        reportPath: null,
        reportSha256: null,
        reportBytes: null,
        summary: null,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        finalizedAt: null,
    };
    writeState(auditDir, audit);
    return {auditDir, audit};
}

/**
 * 创建新的设计审计并写入初始状态
 * @param options 状态目录、审计标识、目标 URL 与关联记录
 * @returns 审计目录及严格读回的初始状态
 */
export function createDesignAudit(options: {
    stateRoot: string;
    slug: string;
    auditId: string;
    targetUrl: string;
    compared: DesignAuditComparison;
    now?: Date;
}): {auditDir: string; audit: DesignAuditState} {
    if (!ID.test(options.slug)) {
        throw new Error("invalid design audit project slug");
    }
    if (!ID.test(options.auditId)) {
        throw new Error("invalid design audit ID");
    }
    const auditDir = join(
        options.stateRoot,
        "projects",
        options.slug,
        "design-audits",
        options.auditId,
    );
    return withAuditTransaction(
        auditDir,
        "design audit create",
        () => {
            const created = createDesignAuditUnlocked(options);
            return {
                auditDir: created.auditDir,
                audit: readDesignAuditUnlocked(created.auditDir),
            };
        },
    );
}

/**
 * 从审计目录读取并校验状态
 *
 * @param auditDir 审计目录
 * @returns 已校验的审计状态
 */
function readDesignAuditUnlocked(auditDir: string): DesignAuditState {
    const temp = readdirSync(auditDir).find((name) => AUDIT_TEMP_FILE.test(name));
    if (temp) {
        throw new Error(`interrupted design audit transaction in ${auditDir}: ${temp}`);
    }
    const artifact = readAuditArtifact(auditDir);
    const audit = parseAudit(artifact.value, auditDir);
    if (!audit) {
        throw new Error(`invalid design audit evidence in ${auditDir}`);
    }
    if (artifact.content !== serializeJson(audit)) {
        throw new Error(`invalid design audit canonical structure in ${auditDir}`);
    }
    return audit;
}

/**
 * 从审计目录读取并校验状态
 * @param auditDir 审计目录
 * @returns 已校验的审计状态
 */
export function readDesignAudit(auditDir: string): DesignAuditState {
    return withAuditTransaction(
        auditDir,
        "design audit read",
        () => readDesignAuditUnlocked(auditDir),
    );
}

/**
 * 登记审计截图并更新审计状态
 *
 * @param auditDir 审计目录
 * @param input 截图阶段、视口、路径与时间信息
 * @returns 是否发生变更以及更新后的审计状态
 */
function addDesignAuditScreenshotUnlocked(
    auditDir: string,
    input: {
        id: string;
        phase?: DesignAuditScreenshotPhase;
        width: number;
        height: number;
        path: string;
        addedAt?: string;
    },
): {changed: boolean; audit: DesignAuditState} {
    cleanupAuditTemps(auditDir);
    const audit = readDesignAuditUnlocked(auditDir);
    const phase = input.phase ?? "evidence";
    if (!ID.test(input.id)) {
        throw new Error("invalid design audit screenshot ID");
    }
    if (!(["evidence", "before", "after"] as const).includes(phase)) {
        throw new Error("invalid design audit screenshot phase");
    }
    if (
        !Number.isInteger(input.width)
        || !Number.isInteger(input.height)
        || input.width < 1
        || input.height < 1
        || input.width * input.height > MAX_SCREENSHOT_PIXELS
    ) {
        throw new Error("invalid design audit screenshot viewport");
    }
    const expectedPath = join(auditDir, "screenshots", `${input.id}.png`);
    if (resolve(input.path) !== resolve(expectedPath)) {
        throw new Error("design audit screenshot filename does not match its phase and viewport");
    }
    if (
        !existsSync(input.path)
        || lstatSync(input.path).isSymbolicLink()
        || !lstatSync(input.path).isFile()
        || !validPng(input.path, input.width, input.height)
    ) {
        throw new Error("design audit screenshot must be a valid PNG matching the declared viewport");
    }
    let sha256: string;
    try {
        if (!inside(realpathSync(auditDir), realpathSync(input.path))) {
            throw new Error("design audit screenshot must be inside the audit directory");
        }
        sha256 = readImageMetadata(input.path).sha256;
    } catch (error) {
        throw new Error(
            `design audit screenshot must be inside the audit directory: ${(error as Error).message}`,
        );
    }
    const existing = audit.screenshots.find((item) => item.id === input.id);
    if (existing) {
        if (
            existing.phase !== phase
            || existing.width !== input.width
            || existing.height !== input.height
            || resolve(existing.path) !== resolve(input.path)
        ) {
            throw new Error("design audit screenshot ID already has different evidence");
        }
        return {changed: false, audit};
    }
    if (audit.status !== "open") {
        throw new Error("finalized design audit cannot accept screenshots");
    }
    const addedAt = input.addedAt ?? new Date().toISOString();
    if (!validDate(addedAt) || addedAt < audit.updatedAt) {
        throw new Error("invalid screenshot timestamp");
    }
    audit.screenshots.push({
        id: input.id,
        phase,
        width: input.width,
        height: input.height,
        path: input.path,
        sha256,
        addedAt,
    });
    audit.updatedAt = addedAt;
    writeState(auditDir, audit);
    return {changed: true, audit};
}

/**
 * 登记审计截图并更新审计状态
 * @param auditDir 审计目录
 * @param input 截图阶段、视口、路径与时间信息
 * @returns 是否发生变更以及严格读回的审计状态
 */
export function addDesignAuditScreenshot(
    auditDir: string,
    input: {
        id: string;
        phase?: DesignAuditScreenshotPhase;
        width: number;
        height: number;
        path: string;
        addedAt?: string;
    },
): {changed: boolean; audit: DesignAuditState} {
    return withAuditTransaction(
        auditDir,
        "design audit screenshot write",
        () => {
            const result = addDesignAuditScreenshotUnlocked(auditDir, input);
            return {
                changed: result.changed,
                audit: readDesignAuditUnlocked(auditDir),
            };
        },
    );
}

/**
 * 校验审计证据并原子写入最终报告
 *
 * @param auditDir 审计目录
 * @param options 暂存报告、摘要与完成时间
 * @returns 完成后的审计状态
 */
function finalizeDesignAuditUnlocked(
    auditDir: string,
    options: {
        stagedReportPath: string;
        summary: string;
        finalizedAt?: string;
    },
): DesignAuditState {
    cleanupAuditTemps(auditDir);
    const audit = readDesignAuditUnlocked(auditDir);
    if (audit.screenshots.length === 0) {
        throw new Error("design audit requires at least one registered screenshot");
    }
    if (audit.compared.mockupPath !== undefined) {
        let visual: ReturnType<typeof readVisualComparisonArtifact>;
        try {
            visual = readVisualComparisonArtifact(auditDir);
        } catch (error) {
            throw new Error(
                `design audit requires visual comparison evidence: ${(error as Error).message}`,
            );
        }
        if (
            visual.owner.type !== "design-review"
            || visual.owner.id !== audit.auditId
            || visual.status !== "finalized"
            || !visual.requirements.some(
                (item) => item.sourcePath === audit.compared.mockupPath,
            )
        ) {
            throw new Error("design audit visual comparison evidence does not match the audit target");
        }
    }
    if (!existsSync(options.stagedReportPath)) {
        throw new Error("design audit report is missing");
    }
    const stagedReport = readCanonicalReport(
        options.stagedReportPath,
        "staged design audit report",
    );
    const summary = options.summary.trim();
    if (!summary || summary.includes("\0") || Buffer.byteLength(summary) > 20_000) {
        throw new Error("design audit summary is required and must fit the size limit");
    }
    if (audit.status === "finalized") {
        if (
            audit.summary !== summary
            || audit.reportPath === null
            || !readCanonicalReport(audit.reportPath, "design audit report").equals(stagedReport)
            || (
                options.finalizedAt !== undefined
                && options.finalizedAt !== audit.finalizedAt
            )
        ) {
            throw new Error("design audit finalization identity conflict");
        }
        return audit;
    }
    const finalizedAt = options.finalizedAt ?? new Date().toISOString();
    if (!validDate(finalizedAt) || finalizedAt < audit.updatedAt) {
        throw new Error("invalid design audit finalization timestamp");
    }
    const reportPath = join(auditDir, "report.md");
    if (existsSync(reportPath)) {
        const report = lstatSync(reportPath);
        if (
            report.isSymbolicLink()
            || !report.isFile()
            || !readCanonicalReport(reportPath, "design audit report").equals(stagedReport)
        ) {
            throw new Error("design audit report identity conflict");
        }
    } else {
        copyFileAtomic(options.stagedReportPath, reportPath);
    }
    const reportBytes = readCanonicalReport(reportPath, "design audit report");
    audit.status = "finalized";
    audit.reportPath = reportPath;
    audit.reportSha256 = createHash("sha256").update(reportBytes).digest("hex");
    audit.reportBytes = reportBytes.length;
    audit.summary = summary;
    audit.finalizedAt = finalizedAt;
    audit.updatedAt = finalizedAt;
    writeState(auditDir, audit);
    return audit;
}

/**
 * 校验审计证据并原子写入最终报告
 * @param auditDir 审计目录
 * @param options 暂存报告、摘要与完成时间
 * @returns 严格读回的完成状态
 */
export function finalizeDesignAudit(
    auditDir: string,
    options: {
        stagedReportPath: string;
        summary: string;
        finalizedAt?: string;
    },
): DesignAuditState {
    return withAuditTransaction(
        auditDir,
        "design audit finalize",
        () => {
            finalizeDesignAuditUnlocked(auditDir, options);
            return readDesignAuditUnlocked(auditDir);
        },
    );
}

/**
 * 列出项目中所有有效且已完成的设计审计
 *
 * @param stateRoot 状态根目录
 * @param slug 项目标识
 * @returns 按完成时间与审计标识排序的审计记录
 */
export function listFinalizedDesignAudits(
    stateRoot: string,
    slug: string,
): ListedDesignAudit[] {
    if (!ID.test(slug)) {
        throw new Error("invalid design audit project slug");
    }
    const root = join(stateRoot, "projects", slug, "design-audits");
    if (!existsSync(root)) {
        return [];
    }
    return withAuditTransaction(
        join(root, "audit-family"),
        "design audit family read",
        () => {
            const found: ListedDesignAudit[] = [];
            for (const entry of readdirSync(root, {withFileTypes: true})) {
                if (!ID.test(entry.name)) {
                    continue;
                }
                const auditDir = join(root, entry.name);
                if (!entry.isDirectory()) {
                    throw new Error(`design audit candidate is not a directory: ${auditDir}`);
                }
                if (!existsSync(join(auditDir, "audit.json"))) {
                    throw new Error(`incomplete design audit in ${auditDir}`);
                }
                const audit = readDesignAuditUnlocked(auditDir);
                if (audit.status === "finalized") {
                    found.push({auditDir, audit});
                }
            }
            return found.sort((left, right) => (
                left.audit.finalizedAt!.localeCompare(right.audit.finalizedAt!)
                || left.audit.auditId.localeCompare(right.audit.auditId)
            ));
        },
    );
}
