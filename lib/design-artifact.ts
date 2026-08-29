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

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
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

// 设计会话的固定字段
const SESSION_FIELDS = [
    "version",
    "runId",
    "slug",
    "screen",
    "branch",
    "plan",
    "kind",
    "input",
    "status",
    "revision",
    "variants",
    "createdAt",
    "updatedAt",
] as const;
// 设计输入的固定字段
const INPUT_FIELDS = ["type", "value"] as const;
// 设计变体的固定字段
const VARIANT_FIELDS = ["label", "path", "mimeType", "inspection"] as const;
// 视觉检查的固定字段
const INSPECTION_FIELDS = ["status", "issues"] as const;
// 设计审批的固定字段
const APPROVAL_FIELDS = [
    "version",
    "runId",
    "revision",
    "screen",
    "imagePath",
    "direction",
    "branch",
    "plan",
    "approvedAt",
    "kind",
    "input",
    "imageSha256",
    "viewport",
] as const;
// 审批视口的固定字段
const VIEWPORT_FIELDS = ["width", "height"] as const;
// 设计反馈的固定字段
const FEEDBACK_FIELDS = [
    "version",
    "runId",
    "revision",
    "action",
    "preferred",
    "ratings",
    "comments",
    "overall",
    "boardId",
    "publishedAt",
] as const;
// Remix 反馈增加的固定字段
const REMIX_FEEDBACK_FIELDS = [...FEEDBACK_FIELDS, "remix"] as const;
// 设计看板标识的固定结构
const BOARD_ID = /^b-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// 计划文件名的固定结构
const PLAN_BASENAME = /^.+-plan-\d{8}-\d{6}\.md$/;
// 设计运行目录的固定结构
const DESIGN_RUN_DIRECTORY =
    /^[a-z0-9]+(?:-[a-z0-9]+)*-\d{8}-\d{6}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
// 中断的会话原子写入临时文件
const SESSION_TEMP_FILE =
    /^session\.json\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/;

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

// 设计看板持久化的反馈记录
export interface StoredDesignFeedback extends DesignFeedback {
    version: 1;
    boardId: string;
    publishedAt: string;
}

// 设计审批写入所需的基础信息
export interface DesignApproval {
    runId: string;
    revision: number;
    screen: string;
    imagePath: string;
    direction: string;
    branch: string;
    plan: string | null;
    approvedAt: string;
}

// 已规范化审批记录的共同字段
interface StoredDesignApprovalBase extends DesignApproval {
    kind: DesignRunKind;
    input: DesignInputDescriptor;
}

// 包含图像摘要与视口的可验证审批记录
export type StoredDesignApproval = StoredDesignApprovalBase & {
    version: 3;
    imageSha256: string;
    viewport: {width: number; height: number};
};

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
 * 校验项目标识已采用唯一规范形式
 *
 * @param value 待校验的项目标识
 * @returns 规范的项目标识
 */
function canonicalSlug(value: string): string {
    if (
        value.length === 0
        || value.length > 128
        || safeSegment(value, "") !== value
    ) {
        throw new Error("design slug must be a canonical project slug");
    }
    return value;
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
    if (basename(trimmed) !== trimmed || !PLAN_BASENAME.test(trimmed)) {
        throw new Error("design plan must be a canonical Plan basename");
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
 * 序列化规范的设计 JSON 字节
 *
 * @param value 待序列化的值
 * @returns 使用 LF 且仅含一个结尾换行的 JSON
 */
function serializeJson(value: unknown): string {
    return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * 原子写入格式化的 JSON 文件
 *
 * @param path 目标文件路径
 * @param value 待序列化的值
 */
function writeJsonAtomic(path: string, value: unknown): void {
    writeFileAtomic(path, serializeJson(value));
}

// 尚未完成结构校验的 JSON 产物
interface RawJsonArtifact {
    content: string;
    value: unknown;
}

/**
 * 读取并校验 JSON 产物的基础字节格式
 *
 * @param path 产物路径
 * @param label 错误信息中的产物名称
 * @param optional 文件是否允许不存在
 * @returns 原始内容和解析值；可选文件不存在时返回 null
 */
function readJsonArtifact(
    path: string,
    label: string,
    optional = false,
): RawJsonArtifact | null {
    if (!existsSync(path)) {
        if (optional) {
            return null;
        }
        throw new Error(`cannot read ${label} in ${dirname(path)}: file is missing`);
    }
    const content = readFileSync(path, "utf8");
    if (
        content.includes("\0")
        || content.includes("\r")
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        throw new Error(`invalid ${label} canonical bytes in ${path}`);
    }
    try {
        return {content, value: JSON.parse(content) as unknown};
    } catch (error) {
        throw new Error(`cannot parse ${label} in ${path}: ${(error as Error).message}`);
    }
}

/**
 * 校验已解析 JSON 与规范序列化字节一致
 *
 * @param artifact 原始 JSON 产物
 * @param value 已规范化的持久化值
 * @param path 产物路径
 * @param label 错误信息中的产物名称
 */
function requireCanonicalJson(
    artifact: RawJsonArtifact,
    value: unknown,
    path: string,
    label: string,
): void {
    if (artifact.content !== serializeJson(value)) {
        throw new Error(`invalid ${label} canonical structure in ${path}`);
    }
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
 * 判断值是否为普通记录对象
 *
 * @param value 待检查的值
 * @returns 值是否为非数组对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 校验记录只包含指定字段且不缺字段
 *
 * @param value 待检查的记录
 * @param fields 固定字段列表
 * @returns 字段集合是否完全一致
 */
function hasExactFields(
    value: Record<string, unknown>,
    fields: readonly string[],
): boolean {
    const expected = new Set(fields);
    const actual = Object.keys(value);
    return actual.length === fields.length && actual.every((field) => expected.has(field));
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
 * 解析并校验设计变体结构与媒体文件
 *
 * @param value 待检查的值
 * @param runDir 变体所属设计运行目录
 * @returns 规范的设计变体，校验失败时返回 null
 */
function parseVariant(value: unknown, runDir: string): DesignVariant | null {
    if (!isRecord(value) || !hasExactFields(value, VARIANT_FIELDS)) {
        return null;
    }
    const inspection = isRecord(value.inspection) ? value.inspection : null;
    if (
        inspection === null
        || !hasExactFields(inspection, INSPECTION_FIELDS)
        || !["pass", "fail", "unchecked"].includes(inspection.status as string)
        || typeof inspection.issues !== "string"
    ) {
        return null;
    }
    if (typeof value.label !== "string" || !/^[A-Z][A-Z0-9_-]*$/.test(value.label)) {
        return null;
    }
    const extension = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/webp": "webp",
    }[value.mimeType as string];
    const path = join(runDir, `variant-${value.label}.${extension}`);
    if (extension === undefined || value.path !== path) {
        return null;
    }
    try {
        if (!statSync(path).isFile()) {
            return null;
        }
        if (detectMedia(readFileSync(path)).mimeType !== value.mimeType) {
            return null;
        }
    } catch {
        return null;
    }
    return {
        label: value.label,
        path,
        mimeType: value.mimeType as DesignVariant["mimeType"],
        inspection: {
            status: inspection.status as VisualInspectionStatus,
            issues: inspection.issues,
        },
    };
}

/**
 * 校验设计会话的共同字段和目录身份
 *
 * @param value 待检查的会话记录
 * @param runDir 会话所属设计运行目录
 * @returns 共同字段和目录身份是否有效
 */
function commonSession(value: Record<string, unknown>, runDir: string): boolean {
    if (!hasExactFields(value, SESSION_FIELDS)) {
        return false;
    }
    if (
        typeof value.runId !== "string"
        || value.runId.length > 128
        || safeSegment(value.runId, "run") !== value.runId
        || typeof value.slug !== "string"
        || value.slug.length > 128
        || safeSegment(value.slug, "unknown") !== value.slug
        || typeof value.screen !== "string"
        || value.screen.trim() !== value.screen
        || value.screen.length === 0
        || typeof value.branch !== "string"
        || value.branch.trim() !== value.branch
        || value.branch.length === 0
        || (value.plan !== null && typeof value.plan !== "string")
        || !DESIGN_RUN_STATUSES.includes(value.status as DesignRunStatus)
        || !Number.isInteger(value.revision)
        || (value.revision as number) < 0
        || !Array.isArray(value.variants)
        || !value.variants.every((variant) => parseVariant(variant, runDir) !== null)
        || !validDate(value.createdAt)
        || !validDate(value.updatedAt)
        || value.updatedAt < value.createdAt
    ) {
        return false;
    }
    const labels = value.variants.map((variant) => (variant as DesignVariant).label);
    if (new Set(labels).size !== labels.length) {
        return false;
    }
    const expectedDirectory = `${safeSegment(value.screen, "screen")}-${timestamp(
        new Date(value.createdAt),
    )}-${value.runId}`;
    return basename(dirname(dirname(runDir))) === value.slug
        && basename(runDir) === expectedDirectory;
}

/**
 * 解析并校验当前设计会话结构
 *
 * @param value 待解析的原始值
 * @param runDir 会话所属设计运行目录
 * @returns 当前版本会话，校验失败时返回 null
 */
function parseSession(value: unknown, runDir: string): DesignSession | null {
    if (
        !isRecord(value)
        || value.version !== 2
        || !commonSession(value, runDir)
        || !DESIGN_RUN_KINDS.includes(value.kind as DesignRunKind)
        || !isRecord(value.input)
        || !hasExactFields(value.input, INPUT_FIELDS)
    ) {
        return null;
    }
    let plan: string | null;
    let input: DesignInputDescriptor;
    try {
        plan = planBasename(value.plan as string | null);
        input = normalizeInput(value.input as unknown as DesignInputDescriptor);
    } catch {
        return null;
    }
    if (
        plan !== value.plan
        || input.type !== value.input.type
        || input.value !== value.input.value
        || (value.kind === "plan-review" && input.type !== "plan")
        || (input.type === "plan" && plan !== input.value)
    ) {
        return null;
    }
    const variants = (value.variants as unknown[])
        .map((variant) => parseVariant(variant, runDir));
    if (variants.some((variant) => variant === null)) {
        return null;
    }
    return {
        version: 2,
        runId: value.runId as string,
        slug: value.slug as string,
        screen: value.screen as string,
        branch: value.branch as string,
        plan,
        kind: value.kind as DesignRunKind,
        input,
        status: value.status as DesignRunStatus,
        revision: value.revision as number,
        variants: variants as DesignVariant[],
        createdAt: value.createdAt as string,
        updatedAt: value.updatedAt as string,
    };
}

/**
 * 生成项目设计运行族的事务锁路径
 *
 * @param stateRoot 状态根目录
 * @param slug 规范项目标识
 * @returns 设计运行族锁目标
 */
function designFamilyLockPath(stateRoot: string, slug: string): string {
    return join(stateRoot, "projects", canonicalSlug(slug), ".parax-design-runs");
}

/**
 * 从设计运行目录生成所属项目的事务锁路径
 *
 * @param runDir 设计运行目录
 * @returns 设计运行族锁目标
 */
function runFamilyLockPath(runDir: string): string {
    if (basename(dirname(runDir)) !== "designs") {
        throw new Error(`invalid design session directory: ${runDir}`);
    }
    return join(dirname(dirname(runDir)), ".parax-design-runs");
}

/**
 * 在设计运行族锁内执行跨产物事务
 *
 * @param runDir 设计运行目录
 * @param label 超时错误标签
 * @param action 锁内执行的操作
 * @returns 操作返回值
 */
export function withDesignRunTransaction<T>(
    runDir: string,
    label: string,
    action: () => T,
): T {
    return withFileLock(runFamilyLockPath(runDir), label, action);
}

/**
 * 生成不早于现有更新时间的下一时间
 *
 * @param previous 当前更新时间
 * @returns 单调递增的 ISO 时间
 */
function nextUpdatedAt(previous: string): string {
    return new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
}

/**
 * 在已持有族锁时读取并严格校验设计会话
 *
 * @param runDir 设计运行目录
 * @returns 当前版本的设计会话
 */
function readDesignSessionUnlocked(runDir: string): DesignSession {
    const path = join(runDir, "session.json");
    const artifact = readJsonArtifact(path, "design session");
    const session = parseSession(artifact!.value, runDir);
    if (!session) {
        throw new Error(`invalid design session in ${runDir}`);
    }
    requireCanonicalJson(artifact!, session, path, "design session");
    return session;
}

/**
 * 判断中断目录是否只含会话原子写入临时文件
 *
 * @param runDir 待检查的设计运行目录
 * @returns 目录是否可由相同显式身份恢复
 */
function recoverableRunDirectory(runDir: string): boolean {
    return readdirSync(runDir).every((name) => SESSION_TEMP_FILE.test(name));
}

/**
 * 清理相同显式身份留下的会话临时文件
 *
 * @param runDir 待恢复的设计运行目录
 */
function clearSessionTemps(runDir: string): void {
    for (const name of readdirSync(runDir)) {
        rmSync(join(runDir, name), {force: true});
    }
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
    if (!validDate(now.toISOString())) {
        throw new Error("design run timestamp is invalid");
    }
    const screen = options.screen.trim();
    const branch = options.branch.trim();
    if (screen.length === 0) {
        throw new Error("design screen is required");
    }
    if (branch.length === 0) {
        throw new Error("design branch is required");
    }
    const slug = canonicalSlug(options.slug);
    let runId: string;
    if (options.runId === undefined) {
        runId = randomUUID();
    } else {
        runId = options.runId;
        if (
            runId.length === 0
            || runId.length > 128
            || safeSegment(runId, "") !== runId
        ) {
            throw new Error("design run ID must be canonical");
        }
    }
    const screenKey = safeSegment(screen, "screen");
    const normalized = normalizeKindAndInput({...options, slug, screen, branch});
    const root = designsRoot(options.stateRoot, slug);
    const runDir = join(root, `${screenKey}-${timestamp(now)}-${runId}`);

    return withFileLock(
        designFamilyLockPath(options.stateRoot, slug),
        "design run family create",
        () => {
            let resumable = false;
            if (options.runId !== undefined && existsSync(root)) {
                const partial = readdirSync(root, {withFileTypes: true})
                    .filter((entry) =>
                        entry.isDirectory()
                        && DESIGN_RUN_DIRECTORY.test(entry.name)
                        && entry.name.endsWith(`-${runId}`));
                if (partial.length > 1) {
                    throw new Error(`duplicate design run identity: ${runId}`);
                }
                if (partial.length === 1) {
                    const candidate = join(root, partial[0]!.name);
                    const recoverable = recoverableRunDirectory(candidate);
                    if (candidate !== runDir && recoverable) {
                        throw new Error(`design run identity conflict: ${runId}`);
                    }
                    resumable = candidate === runDir && recoverable;
                }
            }

            const runs = listDesignRunsUnlocked(
                options.stateRoot,
                slug,
                resumable ? runDir : undefined,
            );
            if (options.runId !== undefined) {
                const matches = runs.filter((item) => item.session.runId === runId);
                if (matches.length > 1) {
                    throw new Error(`duplicate design run identity: ${runId}`);
                }
                if (matches.length === 1) {
                    const existing = matches[0]!;
                    const same = existing.session.slug === slug
                        && existing.session.screen === screen
                        && existing.session.branch === branch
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

            if (resumable) {
                clearSessionTemps(runDir);
            }

            const session: DesignSession = {
                version: 2,
                runId,
                slug,
                screen,
                branch,
                plan: normalized.plan,
                kind: normalized.kind,
                input: normalized.input,
                status: "created",
                revision: 0,
                variants: [],
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
            };
            if (existsSync(runDir)) {
                writeJsonAtomic(join(runDir, "session.json"), session);
                return {runDir, session};
            }

            mkdirSync(root, {recursive: true});
            const staging = join(
                root,
                `.${basename(runDir)}.${process.pid}.${randomUUID()}.tmp`,
            );
            try {
                mkdirSync(staging);
                writeJsonAtomic(join(staging, "session.json"), session);
                renameSync(staging, runDir);
            } catch (error) {
                rmSync(staging, {recursive: true, force: true});
                throw error;
            }
            return {runDir, session};
        },
    );
}

/**
 * 从运行目录读取并校验设计会话
 *
 * @param runDir 设计运行目录
 * @returns 当前版本的设计会话
 */
export function readDesignSession(runDir: string): DesignSession {
    return withFileLock(
        runFamilyLockPath(runDir),
        "design session read",
        () => readDesignSessionUnlocked(runDir),
    );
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
    return withFileLock(
        runFamilyLockPath(runDir),
        "design session transition",
        () => {
            if (!DESIGN_RUN_STATUSES.includes(status)) {
                throw new Error("invalid design run status");
            }
            const session = readDesignSessionUnlocked(runDir);
            const revision = patch.revision ?? session.revision;
            if (!Number.isInteger(revision) || revision < 0) {
                throw new Error("design revision must be a non-negative integer");
            }
            if (revision < session.revision) {
                throw new Error("design revision cannot move backwards");
            }
            if (session.status === status && session.revision === revision) {
                return session;
            }
            if (session.status === "approved" || session.status === "review_complete") {
                if (revision <= session.revision) {
                    return session;
                }
                throw new Error("completed design session cannot advance revision");
            }
            session.status = status;
            session.revision = revision;
            session.updatedAt = nextUpdatedAt(session.updatedAt);
            writeJsonAtomic(join(runDir, "session.json"), session);
            return session;
        },
    );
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
        inspection: {
            status: options.inspection.status,
            issues: options.inspection.issues,
        },
    };

    return withFileLock(
        runFamilyLockPath(options.runDir),
        "design variant import",
        () => {
            const session = readDesignSessionUnlocked(options.runDir);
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
            session.variants = [
                ...session.variants.filter((item) => item.label !== label),
                variant,
            ].sort((left, right) => left.label.localeCompare(right.label));
            session.status = "generating";
            session.updatedAt = nextUpdatedAt(session.updatedAt);
            writeJsonAtomic(join(options.runDir, "session.json"), session);
            return variant;
        },
    );
}

/**
 * 校验并规范化待持久化的设计反馈
 *
 * @param value 待校验的反馈记录
 * @param session 反馈所属设计会话
 * @param filename 反馈产物文件名
 * @param allowOlderRevision 是否允许幂等重放旧修订
 * @returns 固定结构的反馈记录
 */
function normalizeStoredDesignFeedback(
    value: unknown,
    session: DesignSession,
    filename: "feedback-pending.json" | "feedback.json",
    allowOlderRevision = false,
): StoredDesignFeedback {
    if (!isRecord(value)) {
        throw new Error("design feedback must be an object");
    }
    const action = value.action;
    const fields = action === "remix" ? REMIX_FEEDBACK_FIELDS : FEEDBACK_FIELDS;
    if (!hasExactFields(value, fields)) {
        throw new Error("design feedback fields do not match the fixed schema");
    }
    if (
        value.version !== 1
        || value.runId !== session.runId
        || !Number.isInteger(value.revision)
        || (!allowOlderRevision && (value.revision as number) < Math.max(1, session.revision))
        || !["submit", "regenerate", "remix"].includes(action as string)
        || (filename === "feedback.json" && action !== "submit")
        || (filename === "feedback-pending.json" && action === "submit")
        || typeof value.boardId !== "string"
        || !BOARD_ID.test(value.boardId)
        || !validDate(value.publishedAt)
        || value.publishedAt < session.createdAt
    ) {
        throw new Error("design feedback identity or lifecycle is invalid");
    }
    const labels = new Set(session.variants.map((variant) => variant.label));
    if (
        value.preferred !== null
        && (typeof value.preferred !== "string" || !labels.has(value.preferred))
    ) {
        throw new Error("design feedback preferred variant is invalid");
    }
    if (!isRecord(value.ratings) || !isRecord(value.comments)) {
        throw new Error("design feedback ratings and comments must be objects");
    }
    const ratings: Record<string, number> = {};
    for (const [label, rating] of Object.entries(value.ratings).sort(([left], [right]) =>
        left.localeCompare(right))) {
        if (
            !labels.has(label)
            || typeof rating !== "number"
            || !Number.isInteger(rating)
            || rating < 0
            || rating > 5
        ) {
            throw new Error(`design feedback rating is invalid: ${label}`);
        }
        ratings[label] = rating;
    }
    const comments: Record<string, string> = {};
    for (const [label, comment] of Object.entries(value.comments).sort(([left], [right]) =>
        left.localeCompare(right))) {
        if (!labels.has(label) || typeof comment !== "string" || comment.length > 20_000) {
            throw new Error(`design feedback comment is invalid: ${label}`);
        }
        comments[label] = comment;
    }
    if (
        value.overall !== null
        && (typeof value.overall !== "string" || value.overall.length > 20_000)
    ) {
        throw new Error("design feedback overall text is invalid");
    }
    let remix: Record<string, string> | undefined;
    if (action === "remix") {
        if (!isRecord(value.remix) || Object.keys(value.remix).length === 0) {
            throw new Error("design remix feedback is required");
        }
        remix = {};
        for (const [field, source] of Object.entries(value.remix).sort(([left], [right]) =>
            left.localeCompare(right))) {
            if (
                !/^[a-z][a-z0-9_-]{0,31}$/i.test(field)
                || typeof source !== "string"
                || source.length > 200
            ) {
                throw new Error(`design remix feedback is invalid: ${field}`);
            }
            remix[field] = source;
        }
    }
    return {
        version: 1,
        runId: value.runId as string,
        revision: value.revision as number,
        action: action as StoredDesignFeedback["action"],
        preferred: value.preferred as string | null,
        ratings,
        comments,
        overall: value.overall as string | null,
        boardId: value.boardId as string,
        publishedAt: value.publishedAt as string,
        ...(remix === undefined ? {} : {remix}),
    };
}

/**
 * 读取并严格校验已有设计反馈
 *
 * @param path 反馈产物路径
 * @param session 反馈所属设计会话
 * @param filename 反馈产物文件名
 * @returns 已校验反馈；文件不存在时返回 null
 */
function readStoredDesignFeedback(
    path: string,
    session: DesignSession,
    filename: "feedback-pending.json" | "feedback.json",
): StoredDesignFeedback | null {
    const artifact = readJsonArtifact(path, "design feedback", true);
    if (!artifact) {
        return null;
    }
    const feedback = normalizeStoredDesignFeedback(
        artifact.value,
        session,
        filename,
        true,
    );
    requireCanonicalJson(artifact, feedback, path, "design feedback");
    return feedback;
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
    feedback: StoredDesignFeedback,
    status: "feedback_pending" | "board_ready",
): void {
    withFileLock(
        runFamilyLockPath(runDir),
        "design feedback write",
        () => {
            const session = readDesignSessionUnlocked(runDir);
            const path = join(runDir, filename);
            const existing = readStoredDesignFeedback(path, session, filename);
            const exactRetry = existing !== null
                && jsonIdentity(existing) === jsonIdentity(feedback);
            const stored = normalizeStoredDesignFeedback(
                feedback,
                session,
                filename,
                exactRetry,
            );
            if (existing !== null) {
                if (exactRetry) {
                    if (
                        session.status !== "approved"
                        && session.status !== "review_complete"
                        && (
                            session.revision < stored.revision
                            || (session.revision === stored.revision && session.status !== status)
                        )
                    ) {
                        transitionDesignRun(runDir, status, {revision: stored.revision});
                    }
                    return;
                }
                if (existing.revision >= stored.revision) {
                    throw new Error(`design feedback identity conflict: ${filename}`);
                }
            }
            if (session.status === "approved" || session.status === "review_complete") {
                throw new Error(`approved design feedback identity conflict: ${filename}`);
            }
            writeJsonAtomic(path, stored);
            transitionDesignRun(runDir, status, {revision: stored.revision});
        },
    );
}

/**
 * 写入待处理反馈并同步会话状态
 *
 * @param runDir 设计运行目录
 * @param feedback 待处理的反馈
 */
export function writeDesignFeedbackPending(
    runDir: string,
    feedback: StoredDesignFeedback,
): void {
    writeDesignFeedbackArtifact(runDir, "feedback-pending.json", feedback, "feedback_pending");
}

/**
 * 写入正式反馈并同步会话状态
 *
 * @param runDir 设计运行目录
 * @param feedback 已提交的反馈
 */
export function writeDesignFeedback(runDir: string, feedback: StoredDesignFeedback): void {
    writeDesignFeedbackArtifact(runDir, "feedback.json", feedback, "board_ready");
}

/**
 * 读取可选的待处理设计反馈
 *
 * @param runDir 设计运行目录
 * @returns 已校验反馈；尚无待处理反馈时返回 null
 */
export function readDesignFeedbackPending(runDir: string): StoredDesignFeedback | null {
    return withFileLock(
        runFamilyLockPath(runDir),
        "design pending feedback read",
        () => {
            const session = readDesignSessionUnlocked(runDir);
            return readStoredDesignFeedback(
                join(runDir, "feedback-pending.json"),
                session,
                "feedback-pending.json",
            );
        },
    );
}

/**
 * 读取可选的已提交设计反馈
 *
 * @param runDir 设计运行目录
 * @returns 已校验反馈；尚无提交反馈时返回 null
 */
export function readDesignFeedback(runDir: string): StoredDesignFeedback | null {
    return withFileLock(
        runFamilyLockPath(runDir),
        "design submitted feedback read",
        () => {
            const session = readDesignSessionUnlocked(runDir);
            return readStoredDesignFeedback(
                join(runDir, "feedback.json"),
                session,
                "feedback.json",
            );
        },
    );
}

/**
 * 解析审批记录并验证其与会话及图像证据一致
 *
 * @param value 待解析的原始值
 * @param session 审批所属设计会话
 * @returns 有效的持久化审批，校验失败时返回 null
 */
function parseApproval(value: unknown, session: DesignSession): StoredDesignApproval | null {
    if (
        !isRecord(value)
        || !hasExactFields(value, APPROVAL_FIELDS)
        || value.version !== 3
        || !DESIGN_RUN_KINDS.includes(value.kind as DesignRunKind)
        || !isRecord(value.input)
        || !hasExactFields(value.input, INPUT_FIELDS)
        || !isRecord(value.viewport)
        || !hasExactFields(value.viewport, VIEWPORT_FIELDS)
    ) {
        return null;
    }
    let input: DesignInputDescriptor;
    let plan: string | null;
    try {
        input = normalizeInput(value.input as unknown as DesignInputDescriptor);
        plan = planBasename(value.plan as string | null);
    } catch {
        return null;
    }
    const approvedVariant = session.variants.find((variant) => variant.path === value.imagePath);
    if (
        typeof value.runId !== "string"
        || typeof value.revision !== "number"
        || typeof value.screen !== "string"
        || typeof value.branch !== "string"
        || typeof value.kind !== "string"
        || value.runId !== session.runId
        || value.revision !== session.revision
        || (value.revision as number) < 1
        || value.screen !== session.screen
        || value.branch !== session.branch
        || plan !== value.plan
        || plan !== session.plan
        || value.kind !== session.kind
        || input.type !== value.input.type
        || input.value !== value.input.value
        || input.type !== session.input.type
        || input.value !== session.input.value
        || typeof value.imagePath !== "string"
        || approvedVariant?.inspection.status !== "pass"
        || typeof value.direction !== "string"
        || value.direction.trim() !== value.direction
        || value.direction.length === 0
        || typeof value.approvedAt !== "string"
        || !validDate(value.approvedAt)
        || value.approvedAt < session.createdAt
        || typeof value.imageSha256 !== "string"
        || !/^[a-f0-9]{64}$/.test(value.imageSha256)
        || typeof value.viewport.width !== "number"
        || !Number.isInteger(value.viewport.width)
        || value.viewport.width < 1
        || typeof value.viewport.height !== "number"
        || !Number.isInteger(value.viewport.height)
        || value.viewport.height < 1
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
        version: 3,
        runId: value.runId,
        revision: value.revision,
        screen: value.screen,
        imagePath: value.imagePath,
        direction: value.direction,
        branch: value.branch,
        plan,
        approvedAt: value.approvedAt,
        kind: value.kind,
        input,
        imageSha256: value.imageSha256,
        viewport: {
            width: value.viewport.width,
            height: value.viewport.height,
        },
    } as StoredDesignApproval;
}

/**
 * 在已持有族锁时读取并严格校验设计审批
 *
 * @param runDir 设计运行目录
 * @param session 审批所属设计会话
 * @param optional 审批文件是否允许不存在
 * @returns 已校验审批；可选文件不存在时返回 null
 */
function readDesignApprovalUnlocked(
    runDir: string,
    session: DesignSession,
    optional = false,
): StoredDesignApproval | null {
    const path = join(runDir, "approved.json");
    const artifact = readJsonArtifact(path, "design approval", optional);
    if (!artifact) {
        return null;
    }
    const approval = parseApproval(artifact.value, session);
    if (!approval) {
        throw new Error(`invalid design approval in ${runDir}`);
    }
    requireCanonicalJson(artifact, approval, path, "design approval");
    return approval;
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
): boolean {
    return approval.version === 3;
}

/**
 * 校验通过的变体并写入可验证设计审批
 *
 * @param runDir 设计运行目录
 * @param approval 待写入的审批信息
 */
export function writeDesignApproval(runDir: string, approval: DesignApproval): void {
    withFileLock(
        runFamilyLockPath(runDir),
        "design approval write",
        () => writeDesignApprovalUnlocked(runDir, approval),
    );
}

/**
 * 在已持有族锁时发布设计审批并同步会话
 *
 * @param runDir 设计运行目录
 * @param approval 待写入的审批信息
 */
function writeDesignApprovalUnlocked(runDir: string, approval: DesignApproval): void {
    if (basename(approval.imagePath).length === 0) {
        throw new Error("approved image path is required");
    }
    const session = readDesignSessionUnlocked(runDir);
    if (approval.runId !== session.runId) {
        throw new Error("approved design run does not match the session");
    }
    if (approval.screen !== session.screen) {
        throw new Error("approved design screen does not match the session");
    }
    if (approval.branch !== session.branch) {
        throw new Error("approved design branch does not match the session");
    }
    if (approval.revision !== session.revision || approval.revision < 1) {
        throw new Error("approved design revision does not match the session");
    }
    if (
        session.status !== "board_ready"
        && session.status !== "approved"
        && session.status !== "review_complete"
    ) {
        throw new Error("approved design session is not ready for approval");
    }
    const approvalPlan = planBasename(approval.plan);
    if (approvalPlan !== session.plan) {
        throw new Error("approved design plan does not match the run session");
    }
    const direction = approval.direction.trim();
    if (direction.length === 0 || direction !== approval.direction) {
        throw new Error("approved design direction must be non-empty canonical text");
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
    const metadata = readImageMetadata(approvedVariant.path);
    const stored: StoredDesignApproval = {
        version: 3,
        runId: approval.runId,
        revision: approval.revision,
        screen: approval.screen,
        imagePath: approval.imagePath,
        direction,
        branch: approval.branch,
        plan: approvalPlan,
        approvedAt: approval.approvedAt,
        kind: session.kind,
        input: session.input,
        imageSha256: metadata.sha256,
        viewport: {width: metadata.width, height: metadata.height},
    };
    if (!parseApproval(stored, session)) {
        throw new Error("invalid design approval");
    }

    const approvalPath = join(runDir, "approved.json");
    const existing = readDesignApprovalUnlocked(runDir, session, true);
    if (existing !== null) {
        if (approvalIdentity(existing) !== approvalIdentity(stored)) {
            throw new Error("design approval identity conflict");
        }
        if (session.status !== "approved" && session.status !== "review_complete") {
            transitionDesignRun(runDir, "approved", {revision: approval.revision});
        }
        return;
    }
    if (session.status === "approved" || session.status === "review_complete") {
        throw new Error("design approval identity conflict: approval artifact is missing");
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
    return withFileLock(
        runFamilyLockPath(runDir),
        "design approval read",
        () => {
            const session = readDesignSessionUnlocked(runDir);
            return readDesignApprovalUnlocked(runDir, session)!;
        },
    );
}

/**
 * 读取可选的设计审批
 *
 * @param runDir 设计运行目录
 * @returns 已校验审批；尚无审批时返回 null
 */
export function readOptionalDesignApproval(runDir: string): StoredDesignApproval | null {
    return withFileLock(
        runFamilyLockPath(runDir),
        "optional design approval read",
        () => {
            const session = readDesignSessionUnlocked(runDir);
            return readDesignApprovalUnlocked(runDir, session, true);
        },
    );
}

/**
 * 生成项目的设计运行根目录
 *
 * @param stateRoot 状态根目录
 * @param slug 项目标识
 * @returns 设计运行根目录
 */
function designsRoot(stateRoot: string, slug: string): string {
    return join(stateRoot, "projects", canonicalSlug(slug), "designs");
}

/**
 * 在已持有族锁时列出并严格校验设计运行
 *
 * @param stateRoot 状态根目录
 * @param slug 规范项目标识
 * @param resumableDir 允许由相同显式身份恢复的中断目录
 * @returns 按创建时间与运行标识排序的设计运行
 */
function listDesignRunsUnlocked(
    stateRoot: string,
    slug: string,
    resumableDir?: string,
): ListedDesignRun[] {
    const root = designsRoot(stateRoot, slug);
    if (!existsSync(root)) {
        return [];
    }
    const found: ListedDesignRun[] = [];
    const runIds = new Set<string>();
    for (const entry of readdirSync(root, {withFileTypes: true})) {
        if (!entry.isDirectory() || !DESIGN_RUN_DIRECTORY.test(entry.name)) {
            continue;
        }
        const runDir = join(root, entry.name);
        if (runDir === resumableDir && recoverableRunDirectory(runDir)) {
            continue;
        }
        const session = readDesignSessionUnlocked(runDir);
        if (runIds.has(session.runId)) {
            throw new Error(`duplicate design run identity: ${session.runId}`);
        }
        runIds.add(session.runId);
        found.push({runDir, session});
    }
    return found.sort((left, right) =>
        left.session.createdAt.localeCompare(right.session.createdAt)
        || left.session.runId.localeCompare(right.session.runId));
}

/**
 * 列出项目中所有有效的设计运行
 *
 * @param stateRoot 状态根目录
 * @param slug 项目标识
 * @returns 按创建时间与运行标识排序的设计运行
 */
export function listDesignRuns(stateRoot: string, slug: string): ListedDesignRun[] {
    const canonical = canonicalSlug(slug);
    return withFileLock(
        designFamilyLockPath(stateRoot, canonical),
        "design run family read",
        () => listDesignRunsUnlocked(stateRoot, canonical),
    );
}

/**
 * 列出项目中所有带有效审批的设计运行
 *
 * @param stateRoot 状态根目录
 * @param slug 项目标识
 * @returns 带有审批记录的设计运行
 */
export function listDesignApprovals(stateRoot: string, slug: string): ListedDesignApproval[] {
    const canonical = canonicalSlug(slug);
    return withFileLock(
        designFamilyLockPath(stateRoot, canonical),
        "design approval family read",
        () => {
            const found: ListedDesignApproval[] = [];
            for (const run of listDesignRunsUnlocked(stateRoot, canonical)) {
                const approval = readDesignApprovalUnlocked(run.runDir, run.session, true);
                if (approval !== null) {
                    found.push({...run, approval});
                }
            }
            return found;
        },
    );
}
