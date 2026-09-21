/**
 * @fileoverview 管理 HTML 运行记录和设计看板的反馈与批准产物
 */

import {randomUUID} from "node:crypto";
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
} from "node:fs";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";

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

// HTML 运行使用的业务类型
export const DESIGN_RUN_KINDS = ["html"] as const;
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

// HTML 运行的来源与目录记录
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
// 设计批准的固定字段
const APPROVAL_FIELDS = ["approved_variant", "feedback", "date", "screen", "branch"] as const;
// 设计反馈的固定字段
const FEEDBACK_FIELDS = ["preferred", "ratings", "comments", "overall", "regenerated"] as const;
// 设计看板标识的固定结构
const BOARD_ID = /^b-\d{8}-\d{6}-[a-z0-9]+$/;
// 计划文件名的固定结构
const PLAN_BASENAME = /^.+-plan-\d{8}-\d{6}\.md$/;
// 设计运行目录的固定结构
const DESIGN_RUN_DIRECTORY =
    /^[a-z0-9]+(?:-[a-z0-9]+)*-\d{8}-\d{6}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
// 中断的会话原子写入临时文件
const SESSION_TEMP_FILE =
    /^session\.json\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/;

// 用户对当前设计看板提交的结构化反馈
export type DesignFeedback = {
    ratings: Record<string, number>;
    comments: Record<string, string>;
    overall: string | null;
} & (
    | {preferred: DesignVariantLabel; regenerated: false}
    | {preferred: DesignVariantLabel | null; regenerated: true; regenerateAction: string}
);

// 设计看板持久化的反馈记录
export type StoredDesignFeedback = DesignFeedback & {
    boardId: string;
    publishedAt: string;
};

// 当前设计方案的原标签
type DesignVariantLabel = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";

// 用户确认的设计批准输入
interface DesignApprovalInput {
    approved_variant: DesignVariantLabel;
    feedback: string;
    screen: string;
}

// 设计目录中保存的批准记录
export interface StoredDesignApproval extends DesignApprovalInput {
    date: string;
    branch: string;
}

// 创建设计运行所需的上下文与可选覆盖项
export interface CreateDesignRunOptions {
    stateRoot: string;
    slug: string;
    screen: string;
    branch: string;
    plan?: string | null;
    kind: DesignRunKind;
    input: DesignInputDescriptor;
    runId?: string;
    now?: Date;
}

// 枚举结果中的设计运行目录与会话
export interface ListedDesignRun {
    runDir: string;
    session: DesignSession;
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
    const kind = options.kind;
    if (!DESIGN_RUN_KINDS.includes(kind)) {
        throw new Error("invalid design run kind");
    }
    const input = normalizeInput(options.input);
    const plan = input.type === "plan" ? input.value : suppliedPlan;
    if (suppliedPlan && input.type === "plan" && suppliedPlan !== input.value) {
        throw new Error("design plan does not match the input descriptor");
    }
    return {kind, input, plan};
}

/**
 * 根据文件头识别受支持的图像格式
 *
 * @param bytes 图像文件字节
 * @returns 图像 MIME 类型
 */
function detectMedia(bytes: Buffer): DesignVariant["mimeType"] {
    if (
        bytes.length >= 8
        && bytes.subarray(0, 8).equals(
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        )
    ) {
        return "image/png";
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return "image/jpeg";
    }
    if (
        bytes.length >= 12
        && bytes.subarray(0, 4).toString("ascii") === "RIFF"
        && bytes.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return "image/webp";
    }
    throw new Error("unsupported or invalid image media bytes");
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
        if (detectMedia(readFileSync(path)) !== value.mimeType) {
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
 * 校验当前设计方案的原标签
 * @param value 待校验的标签
 */
function isDesignVariantLabel(value: unknown): value is DesignVariantLabel {
    return typeof value === "string" && /^[A-H]$/.test(value);
}

/**
 * 校验看板提交或重新生成的反馈
 * @param value 用户提交的固定字段
 */
export function parseDesignFeedback(value: unknown): DesignFeedback {
    if (!isRecord(value) || typeof value.regenerated !== "boolean") {
        throw new Error("design feedback must specify regenerated as a boolean");
    }
    const fields = value.regenerated ? [...FEEDBACK_FIELDS, "regenerateAction"] : FEEDBACK_FIELDS;
    if (!hasExactFields(value, fields)) {
        throw new Error("design feedback fields do not match the fixed schema");
    }
    const preferred = value.preferred;
    if (!isDesignVariantLabel(preferred) && !(value.regenerated && preferred === null)) {
        throw new Error("design feedback must select an A-H label before submission");
    }
    if (!isRecord(value.ratings) || !isRecord(value.comments)) {
        throw new Error("design feedback requires ratings and comments objects");
    }
    const labels = Object.keys(value.ratings);
    if (labels.length < 1 || labels.length > 8 || !labels.every(isDesignVariantLabel)
        || (preferred !== null && !labels.includes(preferred))) {
        throw new Error("design feedback requires one to eight A-H ratings including the preferred label");
    }
    for (const [label, rating] of Object.entries(value.ratings)) {
        if (!Number.isInteger(rating) || (rating as number) < 0 || (rating as number) > 5) {
            throw new Error(`design feedback rating must be an integer from 0 to 5: ${label}`);
        }
    }
    for (const [label, comment] of Object.entries(value.comments)) {
        if (!Object.hasOwn(value.ratings, label) || typeof comment !== "string" || !comment.trim()) {
            throw new Error(`design feedback comment is invalid: ${label}`);
        }
    }
    if (value.overall !== null && (typeof value.overall !== "string" || !value.overall.trim())) {
        throw new Error("design feedback overall text is invalid");
    }
    if (value.regenerated && (typeof value.regenerateAction !== "string" || !value.regenerateAction.trim())) {
        throw new Error("design feedback regenerateAction is required");
    }
    if (value.regenerated && (value.regenerateAction as string).startsWith("more_like_")
        && !Object.hasOwn(value.ratings, (value.regenerateAction as string).slice("more_like_".length))) {
        throw new Error("design feedback more_like must reference a rated label");
    }
    return {
        preferred,
        ratings: value.ratings,
        comments: value.comments,
        overall: value.overall,
        regenerated: value.regenerated,
        ...(value.regenerated ? {regenerateAction: value.regenerateAction} : {}),
    } as DesignFeedback;
}

/**
 * 校验持久化反馈中的看板归属和发布时间
 * @param value 反馈产物内容
 */
function normalizeStoredDesignFeedback(value: unknown): StoredDesignFeedback {
    if (!isRecord(value) || typeof value.boardId !== "string" || !BOARD_ID.test(value.boardId) || !validDate(value.publishedAt)) {
        throw new Error("design feedback boardId or publishedAt is invalid");
    }
    const {boardId, publishedAt, ...input} = value;
    return {...parseDesignFeedback(input), boardId, publishedAt};
}

/**
 * 严格读取一个反馈文件
 * @param path 反馈文件路径
 */
function readStoredDesignFeedback(path: string): StoredDesignFeedback | null {
    let content: string;
    try {
        content = readFileSync(path, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    const value = normalizeStoredDesignFeedback(JSON.parse(content));
    requireCanonicalJson({content, value}, value, path, "design feedback");
    if (value.regenerated !== (basename(path) === "feedback-pending.json")) {
        throw new Error("design feedback action does not match its filename");
    }
    return value;
}

/**
 * 原子写入看板反馈并严格回读
 * @param designDir 当前看板的准确设计目录
 * @param feedback 已绑定看板的反馈
 */
export function writeDesignFeedback(designDir: string, feedback: StoredDesignFeedback): void {
    const stored = normalizeStoredDesignFeedback(feedback);
    const path = join(designDir, stored.regenerated ? "feedback-pending.json" : "feedback.json");
    withFileLock(path, "design feedback write", () => {
        writeJsonAtomic(path, stored);
        if (serializeJson(readStoredDesignFeedback(path)) !== serializeJson(stored)) {
            throw new Error("design feedback readback does not match the written value");
        }
    });
}

/**
 * 按正式提交优先的顺序读取当前看板反馈
 * @param designDir 当前看板的准确设计目录
 * @param boardId 本次发布成功返回的看板编号
 */
export function readDesignFeedback(designDir: string, boardId: string): StoredDesignFeedback | null {
    if (!isAbsolute(designDir) || !statSync(designDir).isDirectory()) {
        throw new Error("design feedback requires an existing absolute design directory");
    }
    if (!BOARD_ID.test(boardId)) {
        throw new Error("design feedback requires the current board ID");
    }
    for (const filename of ["feedback.json", "feedback-pending.json"]) {
        const path = join(designDir, filename);
        const feedback = withFileLock(path, "design feedback read", () => readStoredDesignFeedback(path));
        if (feedback?.boardId === boardId) {
            return feedback;
        }
    }
    return null;
}

/**
 * 校验用户确认的批准业务字段
 * @param value 待校验的输入
 */
function parseApprovalInput(value: unknown): DesignApprovalInput {
    if (!isRecord(value) || !hasExactFields(value, ["approved_variant", "feedback", "screen"])) {
        throw new Error("design approval input must contain exactly approved_variant, feedback and screen");
    }
    if (!isDesignVariantLabel(value.approved_variant)) {
        throw new Error("design approval must select an A-H label");
    }
    for (const field of ["feedback", "screen"] as const) {
        if (typeof value[field] !== "string" || !value[field].trim() || value[field].includes("\0")) {
            throw new Error(`design approval ${field} must be non-empty text`);
        }
    }
    return {approved_variant: value.approved_variant, feedback: value.feedback as string, screen: value.screen as string};
}

/**
 * 校验准确设计目录中的所选 PNG
 * @param designDir 批准记录所属的准确目录
 * @param variant 已确认的方案
 */
function validateApprovedImage(designDir: string, variant: DesignVariantLabel): void {
    if (!isAbsolute(designDir) || designDir !== resolve(designDir) || !statSync(designDir).isDirectory()) {
        throw new Error("design approval requires an existing absolute design directory");
    }
    const path = join(designDir, `variant-${variant}.png`);
    if (realpathSync(path) !== join(realpathSync(designDir), basename(path))
        || readImageMetadata(path).mimeType !== "image/png") {
        throw new Error("approved image must be the selected PNG in the exact design directory");
    }
}

/**
 * 在已持有文件锁时严格读取批准记录
 * @param designDir 批准记录所属的准确目录
 */
function readDesignApprovalUnlocked(designDir: string): StoredDesignApproval {
    const path = join(designDir, "approved.json");
    const artifact = readJsonArtifact(path, "design approval")!;
    const value = artifact.value;
    if (!isRecord(value) || !hasExactFields(value, APPROVAL_FIELDS)
        || !validDate(value.date) || typeof value.branch !== "string" || !value.branch.trim()) {
        throw new Error(`invalid design approval in ${designDir}`);
    }
    const input = parseApprovalInput({approved_variant: value.approved_variant, feedback: value.feedback, screen: value.screen});
    const approval = {approved_variant: input.approved_variant, feedback: input.feedback, date: value.date, screen: input.screen, branch: value.branch};
    validateApprovedImage(designDir, approval.approved_variant);
    requireCanonicalJson(artifact, approval, path, "design approval");
    return approval;
}

/**
 * 原子写入用户确认的设计批准并严格回读
 * @param designDir 所选图片所在的准确设计目录
 * @param value 受管输入文件中的业务字段
 * @param branch 当前仓库派生的分支
 */
export function writeDesignApproval(designDir: string, value: unknown, branch: string): StoredDesignApproval {
    const input = parseApprovalInput(value);
    validateApprovedImage(designDir, input.approved_variant);
    if (!branch.trim()) {
        throw new Error("design approval requires the current repository branch");
    }
    const path = join(designDir, "approved.json");
    return withFileLock(path, "design approval write", () => {
        if (existsSync(path)) {
            readDesignApprovalUnlocked(designDir);
        }
        const approval = {approved_variant: input.approved_variant, feedback: input.feedback, date: new Date().toISOString(), screen: input.screen, branch};
        writeJsonAtomic(path, approval);
        const verified = readDesignApprovalUnlocked(designDir);
        if (serializeJson(verified) !== serializeJson(approval)) {
            throw new Error("design approval readback does not match the written value");
        }
        return verified;
    });
}

/**
 * 严格读取准确目录中的批准记录
 * @param designDir 批准图片所在的准确设计目录
 */
export function readDesignApproval(designDir: string): StoredDesignApproval {
    if (!isAbsolute(designDir) || designDir !== resolve(designDir) || !statSync(designDir).isDirectory()) {
        throw new Error("design approval requires an existing absolute design directory");
    }
    return withFileLock(join(designDir, "approved.json"), "design approval read", () => readDesignApprovalUnlocked(designDir));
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
