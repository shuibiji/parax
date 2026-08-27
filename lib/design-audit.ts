/**
 * @fileoverview 管理设计审计证据、截图与最终报告
 */

import {randomUUID} from "node:crypto";
import {
    chmodSync,
    copyFileSync,
    existsSync,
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
import {writeFileAtomic} from "./file-transaction.ts";

// 设计审计所关联的计划与设计运行记录
export interface DesignAuditComparison {
    plan?: string;
    mockupRunId?: string;
    finalizedRunId?: string;
}

// 设计审计截图所属阶段
export type DesignAuditScreenshotPhase = "evidence" | "before" | "after";

// 已登记截图的尺寸、路径与时间信息
export interface DesignAuditScreenshot {
    phase: DesignAuditScreenshotPhase;
    width: number;
    height: number;
    path: string;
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
function normalizeCompared(value: DesignAuditComparison): DesignAuditComparison {
    const result: DesignAuditComparison = {};
    if (value.plan !== undefined) {
        const plan = value.plan.trim();
        if (!plan || basename(plan) !== plan) {
            throw new Error("compared Plan must be a basename");
        }
        result.plan = plan;
    }
    for (const key of ["mockupRunId", "finalizedRunId"] as const) {
        const item = value[key];
        if (item !== undefined) {
            if (!ID.test(item)) {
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
    writeFileAtomic(target, `${JSON.stringify(audit, null, 2)}\n`);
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
        || !exactKeys(value, [
            "version",
            "auditId",
            "slug",
            "targetUrl",
            "compared",
            "status",
            "screenshots",
            "reportPath",
            "summary",
            "createdAt",
            "updatedAt",
            "finalizedAt",
        ])
        || value.version !== 1
        || typeof value.auditId !== "string"
        || !ID.test(value.auditId)
        || value.auditId !== basename(auditDir)
        || typeof value.slug !== "string"
        || !ID.test(value.slug)
        || typeof value.targetUrl !== "string"
        || !isRecord(value.compared)
        || !["open", "finalized"].includes(value.status as string)
        || !Array.isArray(value.screenshots)
        || !validDate(value.createdAt)
        || !validDate(value.updatedAt)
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
    const viewports = new Set<string>();
    for (const item of value.screenshots) {
        const hasLegacyKeys = isRecord(item)
            && exactKeys(item, ["width", "height", "path", "addedAt"]);
        const hasPhaseKeys = isRecord(item)
            && exactKeys(item, ["phase", "width", "height", "path", "addedAt"]);
        const phase = isRecord(item) && typeof item.phase === "string" ? item.phase : "evidence";
        if (
            !isRecord(item)
            || (!hasLegacyKeys && !hasPhaseKeys)
            || !(["evidence", "before", "after"] as const).includes(
                phase as DesignAuditScreenshotPhase,
            )
            || !Number.isInteger(item.width)
            || (item.width as number) < 1
            || !Number.isInteger(item.height)
            || (item.height as number) < 1
            || (item.width as number) * (item.height as number) > MAX_SCREENSHOT_PIXELS
            || typeof item.path !== "string"
            || !validDate(item.addedAt)
        ) {
            return null;
        }
        const key = `${phase}:${item.width}x${item.height}`;
        if (
            viewports.has(key)
            || !existsSync(item.path)
            || !validPng(item.path, item.width as number, item.height as number)
        ) {
            return null;
        }
        try {
            if (!inside(realpathSync(auditDir), realpathSync(item.path))) {
                return null;
            }
        } catch {
            return null;
        }
        viewports.add(key);
        screenshots.push({
            phase: phase as DesignAuditScreenshotPhase,
            width: item.width as number,
            height: item.height as number,
            path: item.path,
            addedAt: item.addedAt as string,
        });
    }

    const status = value.status as DesignAuditState["status"];
    if (status === "open") {
        if (value.reportPath !== null || value.summary !== null || value.finalizedAt !== null) {
            return null;
        }
    } else {
        if (
            screenshots.length === 0
            || typeof value.reportPath !== "string"
            || typeof value.summary !== "string"
            || !value.summary.trim()
            || !validDate(value.finalizedAt)
        ) {
            return null;
        }
        try {
            if (
                !existsSync(value.reportPath)
                || !statSync(value.reportPath).isFile()
                || !inside(realpathSync(auditDir), realpathSync(value.reportPath))
            ) {
                return null;
            }
        } catch {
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
    const targetUrl = redactUrl(options.targetUrl);
    const compared = normalizeCompared(options.compared);
    if (existsSync(auditDir)) {
        try {
            const audit = readDesignAudit(auditDir);
            const same = audit.slug === options.slug
                && audit.targetUrl === targetUrl
                && audit.compared.plan === compared.plan
                && audit.compared.mockupRunId === compared.mockupRunId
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
        summary: null,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        finalizedAt: null,
    };
    writeState(auditDir, audit);
    return {auditDir, audit};
}

/**
 * 从审计目录读取并校验状态
 *
 * @param auditDir 审计目录
 * @returns 已校验的审计状态
 */
export function readDesignAudit(auditDir: string): DesignAuditState {
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(join(auditDir, "audit.json"), "utf8"));
    } catch (error) {
        throw new Error(`cannot read design audit in ${auditDir}: ${(error as Error).message}`);
    }
    const audit = parseAudit(parsed, auditDir);
    if (!audit) {
        throw new Error(`invalid design audit evidence in ${auditDir}`);
    }
    return audit;
}

/**
 * 登记审计截图并更新审计状态
 *
 * @param auditDir 审计目录
 * @param input 截图阶段、视口、路径与时间信息
 * @returns 是否发生变更以及更新后的审计状态
 */
export function addDesignAuditScreenshot(
    auditDir: string,
    input: {
        phase?: DesignAuditScreenshotPhase;
        width: number;
        height: number;
        path: string;
        addedAt?: string;
    },
): {changed: boolean; audit: DesignAuditState} {
    const audit = readDesignAudit(auditDir);
    if (
        !Number.isInteger(input.width)
        || !Number.isInteger(input.height)
        || input.width < 1
        || input.height < 1
        || input.width * input.height > MAX_SCREENSHOT_PIXELS
    ) {
        throw new Error("invalid design audit screenshot viewport");
    }
    if (!validPng(input.path, input.width, input.height)) {
        throw new Error("design audit screenshot must be a valid PNG matching the declared viewport");
    }
    try {
        if (!inside(realpathSync(auditDir), realpathSync(input.path))) {
            throw new Error("design audit screenshot must be inside the audit directory");
        }
    } catch (error) {
        throw new Error(
            `design audit screenshot must be inside the audit directory: ${(error as Error).message}`,
        );
    }
    const phase = input.phase ?? "evidence";
    if (!(["evidence", "before", "after"] as const).includes(phase)) {
        throw new Error("invalid design audit screenshot phase");
    }
    const existing = audit.screenshots.find((item) => (
        item.phase === phase
        && item.width === input.width
        && item.height === input.height
    ));
    if (existing) {
        if (resolve(existing.path) !== resolve(input.path)) {
            throw new Error("design audit phase and viewport already have different evidence");
        }
        return {changed: false, audit};
    }
    if (audit.status !== "open") {
        throw new Error("finalized design audit cannot accept screenshots");
    }
    const addedAt = input.addedAt ?? new Date().toISOString();
    if (!validDate(addedAt)) {
        throw new Error("invalid screenshot timestamp");
    }
    audit.screenshots.push({
        phase,
        width: input.width,
        height: input.height,
        path: input.path,
        addedAt,
    });
    audit.updatedAt = addedAt;
    writeState(auditDir, audit);
    return {changed: true, audit};
}

/**
 * 校验审计证据并原子写入最终报告
 *
 * @param auditDir 审计目录
 * @param options 暂存报告、摘要与完成时间
 * @returns 完成后的审计状态
 */
export function finalizeDesignAudit(
    auditDir: string,
    options: {
        stagedReportPath: string;
        summary: string;
        finalizedAt?: string;
    },
): DesignAuditState {
    const audit = readDesignAudit(auditDir);
    if (audit.status === "finalized") {
        return audit;
    }
    if (audit.screenshots.length === 0) {
        throw new Error("design audit requires at least one registered screenshot");
    }
    if (audit.compared.mockupRunId !== undefined) {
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
                (item) => item.runId === audit.compared.mockupRunId,
            )
        ) {
            throw new Error("design audit visual comparison evidence does not match the audit target");
        }
    }
    if (!existsSync(options.stagedReportPath) || !statSync(options.stagedReportPath).isFile()) {
        throw new Error("design audit report is missing");
    }
    const report = readFileSync(options.stagedReportPath, "utf8");
    if (!report.trim() || Buffer.byteLength(report) > 5 * 1024 * 1024) {
        throw new Error("design audit report is invalid");
    }
    const summary = options.summary.trim();
    if (!summary) {
        throw new Error("design audit summary is required");
    }
    const finalizedAt = options.finalizedAt ?? new Date().toISOString();
    if (!validDate(finalizedAt)) {
        throw new Error("invalid design audit finalization timestamp");
    }
    const reportPath = join(auditDir, "report.md");
    copyFileAtomic(options.stagedReportPath, reportPath);
    audit.status = "finalized";
    audit.reportPath = reportPath;
    audit.summary = summary;
    audit.finalizedAt = finalizedAt;
    audit.updatedAt = finalizedAt;
    writeState(auditDir, audit);
    return audit;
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
    const found: ListedDesignAudit[] = [];
    for (const name of new Bun.Glob("*/audit.json").scanSync({cwd: root})) {
        const auditDir = dirname(join(root, name));
        try {
            const audit = readDesignAudit(auditDir);
            if (audit.status === "finalized") {
                found.push({auditDir, audit});
            }
        } catch {
            // 忽略无效或不完整的审计目录
        }
    }
    return found.sort((left, right) => (
        left.audit.finalizedAt!.localeCompare(right.audit.finalizedAt!)
        || left.audit.auditId.localeCompare(right.audit.auditId)
    ));
}
