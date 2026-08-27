/**
 * @fileoverview 管理设计运行、反馈、变体与审批产物
 */

import {randomUUID} from "node:crypto";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
} from "node:fs";
import {basename, dirname, join} from "node:path";

import {writeFileAtomic} from "./file-transaction.ts";
import {readImageMetadata} from "./image-metadata.ts";

// 设计运行可持久化的状态集合
export const DESIGN_RUN_STATUSES = [
    "created",
    "generating",
    "board_ready",
    "feedback_pending",
    "approved",
    "review_complete",
    "failed",
] as const;
// 单个设计运行状态
export type DesignRunStatus = (typeof DESIGN_RUN_STATUSES)[number];
// 视觉检查结果状态
export type VisualInspectionStatus = "pass" | "fail" | "unchecked";

// 设计运行支持的业务类型
export const DESIGN_RUN_KINDS = [
    "plan-review",
    "consultation",
    "shotgun",
    "html",
] as const;
// 单个设计运行业务类型
export type DesignRunKind = (typeof DESIGN_RUN_KINDS)[number];
// 设计运行支持的输入类型
export const DESIGN_INPUT_TYPES = [
    "plan",
    "approved-run",
    "image",
    "prototype",
    "description",
] as const;
// 单个设计运行输入类型
export type DesignInputType = (typeof DESIGN_INPUT_TYPES)[number];

// 设计运行输入的类型和值
export interface DesignInputDescriptor {
    type: DesignInputType;
    value: string;
}

// 单个设计变体的视觉检查结果
export interface VisualInspection {
    status: VisualInspectionStatus;
    issues: string;
}

// 已导入设计变体的文件与检查信息
export interface DesignVariant {
    label: string;
    path: string;
    mimeType: "image/png" | "image/jpeg" | "image/webp";
    inspection: VisualInspection;
}

// 设计运行的持久化会话状态
export interface DesignSession {
    version: 2;
    runId: string;
    slug: string;
    screen: string;
    branch: string;
    plan: string | null;
    kind: DesignRunKind;
    input: DesignInputDescriptor;
    status: DesignRunStatus;
    revision: number;
    variants: DesignVariant[];
    createdAt: string;
    updatedAt: string;
}

// 仅用于兼容读取的第一版设计会话
interface LegacyDesignSession extends Omit<DesignSession, "version" | "kind" | "input"> {
    version: 1;
    kind?: never;
    input?: never;
}

// 用户对当前设计看板提交的结构化反馈
export interface DesignFeedback {
    runId: string;
    revision: number;
    action: "submit" | "regenerate" | "remix";
    preferred: string | null;
    ratings: Record<string, number>;
    comments: Record<string, string>;
    overall: string | null;
    remix?: Record<string, string>;
}

// 设计审批写入所需的基础信息
export interface DesignApproval {
    version?: 2 | 3;
    runId: string;
    revision: number;
    screen: string;
    imagePath: string;
    direction: string;
    branch: string;
    plan?: string | null;
    kind?: DesignRunKind;
    input?: DesignInputDescriptor;
    approvedAt: string;
}

// 已规范化审批记录的共同字段
type StoredDesignApprovalBase = Omit<DesignApproval, "version" | "kind" | "input"> & {
    kind: DesignRunKind;
    input: DesignInputDescriptor;
};

// 不含图像校验信息的旧版审批记录
export type LegacyStoredDesignApproval = StoredDesignApprovalBase & {
    version: 2;
};

// 包含图像摘要与视口的可验证审批记录
export type VerifiableDesignApproval = StoredDesignApprovalBase & {
    version: 3;
    imageSha256: string;
    viewport: {width: number; height: number};
};

// 兼容旧版与可验证版本的持久化审批记录
export type StoredDesignApproval = LegacyStoredDesignApproval | VerifiableDesignApproval;

// 创建设计运行所需的上下文与可选覆盖项
export interface CreateDesignRunOptions {
    stateRoot: string;
    slug: string;
    screen: string;
    branch: string;
    plan?: string | null;
    kind?: DesignRunKind;
    input?: DesignInputDescriptor;
    runId?: string;
    now?: Date;
}

// 枚举结果中的设计运行目录与会话
export interface ListedDesignRun {
    runDir: string;
    session: DesignSession;
}

// 带有已校验审批记录的设计运行
export interface ListedDesignApproval extends ListedDesignRun {
    approval: StoredDesignApproval;
}

/**
 * 将自由文本规范为安全的目录片段
 *
 * @param value 待规范化的文本
 * @param fallback 规范化后为空时使用的回退值
 * @returns 小写且仅含安全字符的目录片段
 */
function safeSegment(value: string, fallback: string): string {
    const cleaned = value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return cleaned || fallback;
}

/**
 * 规范并校验可选的计划文件名
 *
 * @param value 待校验的计划值
 * @returns 计划文件名，未提供时返回 null
 */
function planBasename(value: string | null | undefined): string | null {
    const trimmed = value?.trim() ?? "";
    if (trimmed === "") {
        return null;
    }
    if (basename(trimmed) !== trimmed) {
        throw new Error("design plan must be a basename");
    }
    return trimmed;
}

/**
 * 将日期转换为设计运行目录使用的时间戳
 *
 * @param date 待转换的日期
 * @returns 紧凑的 UTC 时间戳
 */
function timestamp(date: Date): string {
    return date.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

/**
 * 原子写入格式化的 JSON 文件
 *
 * @param path 目标文件路径
 * @param value 待序列化的值
 */
function writeJsonAtomic(path: string, value: unknown): void {
    writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * 生成忽略对象键顺序的 JSON 身份
 *
 * @param value 待规范化的 JSON 值
 * @returns 可稳定比较的 JSON 字符串
 */
function jsonIdentity(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(jsonIdentity).join(",")}]`;
    }
    if (isRecord(value)) {
        const entries = Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${jsonIdentity(value[key])}`);
        return `{${entries.join(",")}}`;
    }
    return JSON.stringify(value) ?? "null";
}

/**
 * 读取已有的 JSON 产物
 *
 * @param path 产物路径
 * @returns 已解析产物；文件不存在时返回 undefined
 */
function readStoredJson(path: string): unknown | undefined {
    if (!existsSync(path)) {
        return undefined;
    }
    try {
        return JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch {
        throw new Error(`invalid existing design artifact: ${basename(path)}`);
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
 * 校验并规范化设计运行输入
 *
 * @param input 待规范化的输入描述
 * @returns 去除多余空白后的有效输入描述
 */
function normalizeInput(input: DesignInputDescriptor): DesignInputDescriptor {
    if (!DESIGN_INPUT_TYPES.includes(input.type) || typeof input.value !== "string") {
        throw new Error("invalid design input descriptor");
    }
    const value = input.value.trim();
    if (!value || value.includes("\0") || Buffer.byteLength(value) > 32_768) {
        throw new Error("design input value is invalid");
    }
    if (input.type === "plan") {
        const plan = planBasename(value);
        if (!plan) {
            throw new Error("design plan input is required");
        }
        return {type: input.type, value: plan};
    }
    if (
        (input.type === "approved-run" || input.type === "prototype")
        && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)
    ) {
        throw new Error(`invalid ${input.type} design input`);
    }
    return {type: input.type, value};
}

/**
 * 联合规范化设计运行类型、输入与计划字段
 *
 * @param options 设计运行创建选项
 * @returns 相互一致的运行类型、输入与计划
 */
function normalizeKindAndInput(options: CreateDesignRunOptions): {
    kind: DesignRunKind;
    input: DesignInputDescriptor;
    plan: string | null;
} {
    const suppliedPlan = planBasename(options.plan);
    const kind = options.kind ?? (suppliedPlan ? "plan-review" : "consultation");
    if (!DESIGN_RUN_KINDS.includes(kind)) {
        throw new Error("invalid design run kind");
    }
    let defaultInput: DesignInputDescriptor;
    if (suppliedPlan) {
        defaultInput = {type: "plan", value: suppliedPlan};
    } else {
        defaultInput = {type: "description", value: options.screen};
    }
    const input = normalizeInput(options.input ?? defaultInput);
    if (kind === "plan-review" && input.type !== "plan") {
        throw new Error("plan-review requires a plan input");
    }
    const plan = input.type === "plan" ? input.value : suppliedPlan;
    if (suppliedPlan && input.type === "plan" && suppliedPlan !== input.value) {
        throw new Error("design plan does not match the input descriptor");
    }
    return {kind, input, plan};
}

/**
 * 校验值是否符合设计变体结构
 *
 * @param value 待检查的值
 * @returns 值是否为有效设计变体
 */
function validVariant(value: unknown): value is DesignVariant {
    if (!isRecord(value)) {
        return false;
    }
    const inspection = isRecord(value.inspection) ? value.inspection : null;
    return typeof value.label === "string"
        && typeof value.path === "string"
        && ["image/png", "image/jpeg", "image/webp"].includes(value.mimeType as string)
        && inspection !== null
        && ["pass", "fail", "unchecked"].includes(inspection.status as string)
        && typeof inspection.issues === "string";
}

/**
 * 校验不同会话版本共享的字段
 *
 * @param value 待检查的会话记录
 * @returns 共享字段是否有效
 */
function commonSession(value: Record<string, unknown>): boolean {
    return typeof value.runId === "string"
        && typeof value.slug === "string"
        && typeof value.screen === "string"
        && typeof value.branch === "string"
        && (value.plan === undefined || value.plan === null || typeof value.plan === "string")
        && DESIGN_RUN_STATUSES.includes(value.status as DesignRunStatus)
        && Number.isInteger(value.revision)
        && (value.revision as number) >= 0
        && Array.isArray(value.variants)
        && value.variants.every(validVariant)
        && validDate(value.createdAt)
        && validDate(value.updatedAt);
}

/**
 * 解析会话记录并将旧版结构升级为当前形状
 *
 * @param value 待解析的原始值
 * @returns 当前版本会话，校验失败时返回 null
 */
function parseSession(value: unknown): DesignSession | null {
    if (!isRecord(value) || !commonSession(value)) {
        return null;
    }
    const plan = planBasename(value.plan as string | null | undefined);
    if (value.version === 1) {
        return {
            ...(value as unknown as LegacyDesignSession),
            version: 2,
            plan,
            kind: plan ? "plan-review" : "consultation",
            input: plan
                ? {type: "plan", value: plan}
                : {type: "description", value: value.screen as string},
        };
    }
    if (
        value.version !== 2
        || !DESIGN_RUN_KINDS.includes(value.kind as DesignRunKind)
        || !isRecord(value.input)
    ) {
        return null;
    }
    let input: DesignInputDescriptor;
    try {
        input = normalizeInput(value.input as unknown as DesignInputDescriptor);
    } catch {
        return null;
    }
    if (value.kind === "plan-review" && input.type !== "plan") {
        return null;
    }
    if (input.type === "plan" && plan !== input.value) {
        return null;
    }
    return {...value as unknown as DesignSession, plan, input};
}

/**
 * 创建并持久化新的设计运行
 *
 * @param options 运行目录、项目、界面、分支与输入配置
 * @returns 新建的运行目录与初始会话
 */
export function createDesignRun(options: CreateDesignRunOptions): {
    runDir: string;
    session: DesignSession;
} {
    const now = options.now ?? new Date();
    const runId = safeSegment(options.runId ?? randomUUID(), "run");
    const screenKey = safeSegment(options.screen, "screen");
    const slug = safeSegment(options.slug, "unknown");
    const normalized = normalizeKindAndInput(options);
    if (options.runId !== undefined) {
        const matches = listDesignRuns(options.stateRoot, slug)
            .filter((item) => item.session.runId === runId);
        if (matches.length > 1) {
            throw new Error(`duplicate design run identity: ${runId}`);
        }
        if (matches.length === 1) {
            const existing = matches[0]!;
            const same = existing.session.slug === slug
                && existing.session.screen === options.screen
                && existing.session.branch === options.branch
                && existing.session.plan === normalized.plan
                && existing.session.kind === normalized.kind
                && existing.session.input.type === normalized.input.type
                && existing.session.input.value === normalized.input.value;
            if (same) {
                return existing;
            }
            throw new Error(`design run identity conflict: ${runId}`);
        }
    }
    let runDir = join(
        options.stateRoot,
        "projects",
        slug,
        "designs",
        `${screenKey}-${timestamp(now)}-${runId}`,
    );
    if (options.runId !== undefined) {
        const root = designsRoot(options.stateRoot, slug);
        if (existsSync(root)) {
            const partial = readdirSync(root, {withFileTypes: true})
                .filter(
                    (entry) => entry.isDirectory() && entry.name.endsWith(`-${runId}`),
                );
            if (partial.length > 1) {
                throw new Error(`duplicate design run identity: ${runId}`);
            }
            if (partial.length === 1) {
                runDir = join(root, partial[0]!.name);
                if (readdirSync(runDir).length !== 0) {
                    throw new Error(`invalid design session in ${runDir}`);
                }
            }
        }
    }
    if (existsSync(runDir) && readdirSync(runDir).length !== 0) {
        throw new Error(`design run identity conflict: ${runId}`);
    }
    mkdirSync(runDir, {recursive: true});
    const session: DesignSession = {
        version: 2,
        runId,
        slug,
        screen: options.screen,
        branch: options.branch,
        plan: normalized.plan,
        kind: normalized.kind,
        input: normalized.input,
        status: "created",
        revision: 0,
        variants: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
    };
    writeJsonAtomic(join(runDir, "session.json"), session);
    return {runDir, session};
}

/**
 * 从运行目录读取并校验设计会话
 *
 * @param runDir 设计运行目录
 * @returns 当前版本的设计会话
 */
export function readDesignSession(runDir: string): DesignSession {
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(join(runDir, "session.json"), "utf8"));
    } catch (error) {
        throw new Error(`cannot read design session in ${runDir}: ${(error as Error).message}`);
    }
    const session = parseSession(parsed);
    if (!session) {
        throw new Error(`invalid design session in ${runDir}`);
    }
    return session;
}

/**
 * 更新设计运行状态与可选版本号
 *
 * @param runDir 设计运行目录
 * @param status 目标运行状态
 * @param patch 可选的版本号更新
 * @returns 更新后的设计会话
 */
export function transitionDesignRun(
    runDir: string,
    status: DesignRunStatus,
    patch: {revision?: number} = {},
): DesignSession {
    const session = readDesignSession(runDir);
    const revision = patch.revision ?? session.revision;
    if (!Number.isInteger(revision) || revision < 0) {
        throw new Error("design revision must be a non-negative integer");
    }
    if (session.status === status && session.revision === revision) {
        return session;
    }
    if (
        (session.status === "approved" || session.status === "review_complete")
        && revision <= session.revision
    ) {
        return session;
    }
    session.status = status;
    session.revision = revision;
    session.updatedAt = new Date().toISOString();
    writeJsonAtomic(join(runDir, "session.json"), session);
    return session;
}

/**
 * 根据文件头识别受支持的图像格式
 *
 * @param bytes 图像文件字节
 * @returns 图像 MIME 类型与扩展名
 */
function detectMedia(bytes: Buffer): {mimeType: DesignVariant["mimeType"]; extension: string} {
    if (
        bytes.length >= 8
        && bytes.subarray(0, 8).equals(
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        )
    ) {
        return {mimeType: "image/png", extension: "png"};
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return {mimeType: "image/jpeg", extension: "jpg"};
    }
    if (
        bytes.length >= 12
        && bytes.subarray(0, 4).toString("ascii") === "RIFF"
        && bytes.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return {mimeType: "image/webp", extension: "webp"};
    }
    throw new Error("unsupported or invalid image media bytes");
}

/**
 * 通过临时文件原子复制设计产物
 *
 * @param source 源文件路径
 * @param target 目标文件路径
 */
function copyFileAtomic(source: string, target: string): void {
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(target), {recursive: true});
        copyFileSync(source, temp);
        renameSync(temp, target);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
}

/**
 * 校验并导入生成图像，随后更新设计会话
 *
 * @param options 运行目录、变体标签、源文件与视觉检查结果
 * @returns 已写入运行目录的设计变体
 */
export function importGeneratedImage(options: {
    runDir: string;
    label: string;
    savedPath: string;
    inspection: VisualInspection;
}): DesignVariant {
    const source = options.savedPath;
    if (!existsSync(source) || !statSync(source).isFile()) {
        throw new Error(`generated image does not exist: ${source}`);
    }
    const sourceBytes = readFileSync(source);
    const media = detectMedia(sourceBytes);
    const label = options.label.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_-]*$/.test(label)) {
        throw new Error(`invalid variant label: ${options.label}`);
    }
    const validInspectionStatus = ["pass", "fail", "unchecked"].includes(
        options.inspection.status,
    );
    if (typeof options.inspection.issues !== "string" || !validInspectionStatus) {
        throw new Error(`invalid visual inspection status: ${options.inspection.status}`);
    }
    const target = join(options.runDir, `variant-${label}.${media.extension}`);
    const variant: DesignVariant = {
        label,
        path: target,
        mimeType: media.mimeType,
        inspection: {...options.inspection},
    };
    const session = readDesignSession(options.runDir);
    const existing = session.variants.find((item) => item.label === label);
    if (
        existing
        && jsonIdentity(existing) === jsonIdentity(variant)
        && existsSync(target)
        && statSync(target).isFile()
        && readFileSync(target).equals(sourceBytes)
    ) {
        return existing;
    }
    if (session.status === "approved" || session.status === "review_complete") {
        throw new Error(`approved design variant identity conflict: ${label}`);
    }
    copyFileAtomic(source, target);
    session.variants = [...session.variants.filter((item) => item.label !== label), variant];
    session.status = "generating";
    session.updatedAt = new Date().toISOString();
    writeJsonAtomic(join(options.runDir, "session.json"), session);
    return variant;
}

/**
 * 写入带版本身份的设计反馈
 *
 * @param runDir 设计运行目录
 * @param filename 反馈文件名
 * @param feedback 待保存反馈
 * @param status 写入后对应的会话状态
 */
function writeDesignFeedbackArtifact(
    runDir: string,
    filename: "feedback-pending.json" | "feedback.json",
    feedback: DesignFeedback,
    status: "feedback_pending" | "board_ready",
): void {
    if (!Number.isInteger(feedback.revision) || feedback.revision < 0) {
        throw new Error("design feedback revision must be a non-negative integer");
    }
    const sessionPath = join(runDir, "session.json");
    const session = existsSync(sessionPath) ? readDesignSession(runDir) : null;
    if (session && feedback.runId !== session.runId) {
        throw new Error("design feedback run does not match the session");
    }
    const path = join(runDir, filename);
    const existing = readStoredJson(path);
    if (existing !== undefined) {
        if (jsonIdentity(existing) === jsonIdentity(feedback)) {
            if (
                session
                && session.status !== "approved"
                && session.status !== "review_complete"
                && (
                    session.revision < feedback.revision
                    || (session.revision === feedback.revision && session.status !== status)
                )
            ) {
                transitionDesignRun(runDir, status, {revision: feedback.revision});
            }
            return;
        }
        const existingRevision = isRecord(existing) ? existing.revision : undefined;
        if (typeof existingRevision !== "number" || existingRevision >= feedback.revision) {
            throw new Error(`design feedback identity conflict: ${filename}`);
        }
    }
    if (session && (session.status === "approved" || session.status === "review_complete")) {
        throw new Error(`approved design feedback identity conflict: ${filename}`);
    }
    writeJsonAtomic(path, feedback);
    if (session) {
        transitionDesignRun(runDir, status, {revision: feedback.revision});
    }
}

/**
 * 写入待处理反馈并同步会话状态
 *
 * @param runDir 设计运行目录
 * @param feedback 待处理的反馈
 */
export function writeDesignFeedbackPending(runDir: string, feedback: DesignFeedback): void {
    writeDesignFeedbackArtifact(runDir, "feedback-pending.json", feedback, "feedback_pending");
}

/**
 * 写入正式反馈并同步会话状态
 *
 * @param runDir 设计运行目录
 * @param feedback 已提交的反馈
 */
export function writeDesignFeedback(runDir: string, feedback: DesignFeedback): void {
    writeDesignFeedbackArtifact(runDir, "feedback.json", feedback, "board_ready");
}

/**
 * 解析审批记录并验证其与会话及图像证据一致
 *
 * @param value 待解析的原始值
 * @param session 审批所属设计会话
 * @returns 有效的持久化审批，校验失败时返回 null
 */
function parseApproval(value: unknown, session: DesignSession): StoredDesignApproval | null {
    if (!isRecord(value)) {
        return null;
    }
    const version = value.version === undefined ? 2 : value.version;
    const kind = value.kind === undefined ? session.kind : value.kind;
    const inputValue = value.input === undefined ? session.input : value.input;
    if (
        (version !== 2 && version !== 3)
        || !DESIGN_RUN_KINDS.includes(kind as DesignRunKind)
        || !isRecord(inputValue)
    ) {
        return null;
    }
    let input: DesignInputDescriptor;
    try {
        input = normalizeInput(inputValue as unknown as DesignInputDescriptor);
    } catch {
        return null;
    }
    const plan = planBasename(value.plan as string | null | undefined);
    if (
        value.runId !== session.runId
        || kind !== session.kind
        || JSON.stringify(input) !== JSON.stringify(session.input)
        || typeof value.revision !== "number"
        || !Number.isInteger(value.revision)
        || value.revision < 0
        || typeof value.screen !== "string"
        || typeof value.imagePath !== "string"
        || !value.imagePath
        || typeof value.direction !== "string"
        || !value.direction.trim()
        || typeof value.branch !== "string"
        || !validDate(value.approvedAt)
        || (session.plan !== null && plan !== session.plan)
    ) {
        return null;
    }
    const common: StoredDesignApprovalBase = {
        runId: value.runId,
        revision: value.revision,
        screen: value.screen,
        imagePath: value.imagePath,
        direction: value.direction,
        branch: value.branch,
        plan: plan ?? session.plan,
        kind: kind as DesignRunKind,
        input,
        approvedAt: value.approvedAt,
    };
    if (version === 2) {
        return {...common, version: 2};
    }
    if (
        typeof value.imageSha256 !== "string"
        || !/^[a-f0-9]{64}$/.test(value.imageSha256)
        || !isRecord(value.viewport)
        || !Number.isInteger(value.viewport.width)
        || (value.viewport.width as number) < 1
        || !Number.isInteger(value.viewport.height)
        || (value.viewport.height as number) < 1
    ) {
        return null;
    }
    try {
        const metadata = readImageMetadata(value.imagePath);
        if (
            metadata.sha256 !== value.imageSha256
            || metadata.width !== value.viewport.width
            || metadata.height !== value.viewport.height
        ) {
            return null;
        }
    } catch {
        return null;
    }
    return {
        ...common,
        version: 3,
        imageSha256: value.imageSha256,
        viewport: {
            width: value.viewport.width as number,
            height: value.viewport.height as number,
        },
    };
}

/**
 * 生成忽略记录时间的设计审批身份
 *
 * @param approval 已校验审批记录
 * @returns 审批业务字段的稳定身份
 */
function approvalIdentity(approval: StoredDesignApproval): string {
    const value = {...approval} as Record<string, unknown>;
    delete value.approvedAt;
    return jsonIdentity(value);
}

/**
 * 判断审批记录是否包含可验证的图像证据
 *
 * @param approval 待检查的持久化审批
 * @returns 审批是否为可验证版本
 */
export function isVerifiableDesignApproval(
    approval: StoredDesignApproval,
): approval is VerifiableDesignApproval {
    return approval.version === 3;
}

/**
 * 校验通过的变体并写入可验证设计审批
 *
 * @param runDir 设计运行目录
 * @param approval 待写入的审批信息
 */
export function writeDesignApproval(runDir: string, approval: DesignApproval): void {
    if (basename(approval.imagePath).length === 0) {
        throw new Error("approved image path is required");
    }
    const session = readDesignSession(runDir);
    if (approval.runId !== session.runId) {
        throw new Error("approved design run does not match the session");
    }
    const approvedVariant = session.variants.find((variant) => variant.path === approval.imagePath);
    if (
        !approvedVariant
        || approvedVariant.inspection.status !== "pass"
        || !existsSync(approvedVariant.path)
        || !statSync(approvedVariant.path).isFile()
    ) {
        throw new Error("approved image must be a passing imported variant from the design run");
    }
    const approvalPlan = planBasename(approval.plan);
    if (session.plan !== null && approvalPlan !== null && session.plan !== approvalPlan) {
        throw new Error("approved design plan does not match the run session");
    }
    const effectivePlan = approvalPlan ?? session.plan;
    const approvalSession = effectivePlan === session.plan ? session : {...session, plan: effectivePlan};
    const metadata = readImageMetadata(approvedVariant.path);
    const stored: VerifiableDesignApproval = {
        ...approval,
        version: 3,
        plan: effectivePlan,
        kind: session.kind,
        input: session.input,
        imageSha256: metadata.sha256,
        viewport: {width: metadata.width, height: metadata.height},
    };
    if (!parseApproval(stored, approvalSession)) {
        throw new Error("invalid design approval");
    }

    const approvalPath = join(runDir, "approved.json");
    const existingRaw = readStoredJson(approvalPath);
    if (existingRaw !== undefined) {
        const existing = parseApproval(existingRaw, approvalSession);
        if (!existing) {
            throw new Error("design approval identity conflict: invalid existing approval");
        }
        if (approvalIdentity(existing) !== approvalIdentity(stored)) {
            throw new Error("design approval identity conflict");
        }
        if (session.plan !== effectivePlan) {
            session.plan = effectivePlan;
            session.updatedAt = new Date().toISOString();
            writeJsonAtomic(join(runDir, "session.json"), session);
        }
        if (session.status !== "approved" && session.status !== "review_complete") {
            transitionDesignRun(runDir, "approved", {revision: approval.revision});
        }
        return;
    }
    if (session.status === "approved" || session.status === "review_complete") {
        throw new Error("design approval identity conflict: approval artifact is missing");
    }
    if (session.plan !== effectivePlan) {
        session.plan = effectivePlan;
        session.updatedAt = new Date().toISOString();
        writeJsonAtomic(join(runDir, "session.json"), session);
    }
    writeJsonAtomic(approvalPath, stored);
    transitionDesignRun(runDir, "approved", {revision: approval.revision});
}

/**
 * 从运行目录读取并校验设计审批
 *
 * @param runDir 设计运行目录
 * @returns 已校验的持久化审批
 */
export function readDesignApproval(runDir: string): StoredDesignApproval {
    const session = readDesignSession(runDir);
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(join(runDir, "approved.json"), "utf8"));
    } catch (error) {
        throw new Error(`cannot read design approval in ${runDir}: ${(error as Error).message}`);
    }
    const approval = parseApproval(parsed, session);
    if (!approval) {
        throw new Error(`invalid design approval in ${runDir}`);
    }
    return approval;
}

/**
 * 生成项目的设计运行根目录
 *
 * @param stateRoot 状态根目录
 * @param slug 项目标识
 * @returns 设计运行根目录
 */
function designsRoot(stateRoot: string, slug: string): string {
    return join(stateRoot, "projects", safeSegment(slug, "unknown"), "designs");
}

/**
 * 列出项目中所有有效的设计运行
 *
 * @param stateRoot 状态根目录
 * @param slug 项目标识
 * @returns 按创建时间与运行标识排序的设计运行
 */
export function listDesignRuns(stateRoot: string, slug: string): ListedDesignRun[] {
    const root = designsRoot(stateRoot, slug);
    if (!existsSync(root)) {
        return [];
    }
    const found: ListedDesignRun[] = [];
    for (const entry of readdirSync(root, {withFileTypes: true})) {
        if (!entry.isDirectory()) {
            continue;
        }
        const runDir = join(root, entry.name);
        try {
            const session = readDesignSession(runDir);
            if (session.slug === safeSegment(slug, "unknown")) {
                found.push({runDir, session});
            }
        } catch {
            // 忽略无效或不完整的设计运行目录
        }
    }
    return found.sort((left, right) =>
        left.session.createdAt.localeCompare(right.session.createdAt)
        || left.session.runId.localeCompare(right.session.runId));
}

/**
 * 列出项目中所有带有效审批的设计运行
 *
 * @param stateRoot 状态根目录
 * @param slug 项目标识
 * @returns 带有审批记录的设计运行
 */
export function listDesignApprovals(stateRoot: string, slug: string): ListedDesignApproval[] {
    const found: ListedDesignApproval[] = [];
    for (const run of listDesignRuns(stateRoot, slug)) {
        try {
            found.push({...run, approval: readDesignApproval(run.runDir)});
        } catch {
            // 忽略缺少有效审批的设计运行
        }
    }
    return found;
}
