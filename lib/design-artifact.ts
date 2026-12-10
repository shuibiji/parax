/**
 * @fileoverview 读写设计看板反馈与批准记录，列出项目设计产物
 */
import {lstatSync, readFileSync, readdirSync, realpathSync, statSync} from "node:fs";
import {basename, isAbsolute, join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
import {readImageMetadata} from "./image-metadata.ts";

// 设计批准的固定字段
const APPROVAL_FIELDS = ["approved_variant", "feedback", "date", "screen", "branch"] as const;
// 设计反馈的固定字段
const FEEDBACK_FIELDS = ["preferred", "ratings", "comments", "overall", "regenerated"] as const;
// 设计看板标识的固定结构
const BOARD_ID = /^b-\d{8}-\d{6}-[a-z0-9]+$/;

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
    for (const [label, rating] of Object.entries(value.ratings)) {
        if (!isDesignVariantLabel(label)) {
            throw new Error(`design feedback rating must reference an A-H label: ${label}`);
        }
        if (!Number.isInteger(rating) || (rating as number) < 0 || (rating as number) > 5) {
            throw new Error(`design feedback rating must be an integer from 0 to 5: ${label}`);
        }
    }
    for (const [label, comment] of Object.entries(value.comments)) {
        if (!isDesignVariantLabel(label) || typeof comment !== "string" || !comment.trim()) {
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
        && !isDesignVariantLabel((value.regenerateAction as string).slice("more_like_".length))) {
        throw new Error("design feedback more_like must reference an A-H label");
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
 * @param boardId 本轮看板编号
 */
function readStoredDesignFeedback(path: string, boardId: string): StoredDesignFeedback | null {
    let content: string;
    try {
        content = readFileSync(path, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    const input: unknown = JSON.parse(content);
    if (isRecord(input) && typeof input.boardId === "string" && BOARD_ID.test(input.boardId) && input.boardId !== boardId) {
        return null;
    }
    const value = normalizeStoredDesignFeedback(input);
    if (value.regenerated !== (basename(path) === "feedback-pending.json")) {
        throw new Error("design feedback action does not match its filename");
    }
    return value;
}

/**
 * 原子写入看板反馈
 * @param designDir 当前看板的准确设计目录
 * @param feedback 已绑定看板的反馈
 */
export function writeDesignFeedback(designDir: string, feedback: StoredDesignFeedback): void {
    const stored = normalizeStoredDesignFeedback(feedback);
    const path = join(designDir, stored.regenerated ? "feedback-pending.json" : "feedback.json");
    withFileLock(path, "design feedback write", () => {
        writeFileAtomic(path, `${JSON.stringify(stored, null, 2)}\n`);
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
        const feedback = readStoredDesignFeedback(path, boardId);
        if (feedback !== null) {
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
 * 严格读取指定目录的批准记录
 * @param designDir 批准记录所属的准确目录
 */
export function readDesignApproval(designDir: string): StoredDesignApproval {
    const path = join(designDir, "approved.json");
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(value) || !hasExactFields(value, APPROVAL_FIELDS)
        || !validDate(value.date) || typeof value.branch !== "string" || !value.branch.trim()) {
        throw new Error(`invalid design approval in ${designDir}`);
    }
    const input = parseApprovalInput({approved_variant: value.approved_variant, feedback: value.feedback, screen: value.screen});
    const approval = {approved_variant: input.approved_variant, feedback: input.feedback, date: value.date, screen: input.screen, branch: value.branch};
    validateApprovedImage(designDir, approval.approved_variant);
    return approval;
}

/**
 * 原子写入用户确认的设计批准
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
        const approval = {approved_variant: input.approved_variant, feedback: input.feedback, date: new Date().toISOString(), screen: input.screen, branch};
        writeFileAtomic(path, `${JSON.stringify(approval, null, 2)}\n`);
        return approval;
    });
}

/**
 * 按实际文件的修改时间列出项目内可用的设计产物
 * @param root 当前项目的设计目录
 * @param marker 标识候选目录的文件名
 * @param read 读取候选记录并指定排序文件
 */
export function listDesignArtifacts<T extends object>(root: string, marker: string, read: (dir: string) => {row: T; file: string}): (T & {mtimeMs: number})[] {
    const rows: {row: T; file: string; mtimeMs: number}[] = [];
    let lastError: Error | undefined;
    let entries;
    try {
        entries = readdirSync(root, {withFileTypes: true});
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return [];
        }
        throw error;
    }
    for (const entry of entries) {
        if (!entry.isDirectory() || !/^[a-z0-9]+(?:-[a-z0-9]+)*-\d{8}$/.test(entry.name)) {
            continue;
        }
        const dir = join(root, entry.name);
        try {
            if (!lstatSync(join(dir, marker), {throwIfNoEntry: false})) {
                continue;
            }
            const item = read(dir);
            const stat = lstatSync(item.file);
            if (!stat.isFile() || stat.size === 0) {
                throw new Error(`expected a nonempty regular file: ${item.file}`);
            }
            rows.push({...item, mtimeMs: stat.mtimeMs});
        } catch (error) {
            lastError = new Error(`${dir}: ${(error as Error).message}`);
            console.warn(lastError.message);
        }
    }
    if (lastError && rows.length === 0) {
        throw lastError;
    }
    return rows.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.file < b.file ? 1 : -1))
        .map(({row, mtimeMs}) => ({...row, mtimeMs}));
}
