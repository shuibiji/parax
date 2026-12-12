/**
 * @fileoverview 读写设计看板反馈与批准记录，列出项目设计产物
 */
import {lstatSync, realpathSync, statSync} from "node:fs";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";

import type {Database} from "bun:sqlite";
import {type DesignRow, newId, refreshFts, softDeleteRow, utcNow} from "./db";
import {readPlanning, writePlanning} from "./plan-artifact.ts";
import {safeSlug} from "./project-settings.ts";
import {readImageMetadata} from "./image-metadata.ts";

// 设计批准的固定字段
const APPROVAL_FIELDS = ["approved_variant", "feedback", "date", "screen", "branch"] as const;
// 设计反馈的固定字段
const FEEDBACK_FIELDS = ["preferred", "ratings", "comments", "overall", "regenerated"] as const;
// 设计看板标识的固定结构
const BOARD_ID = /^b-\d{8}-\d{6}-[a-z0-9]+$/;

// 用户对当前设计看板提交的结构化反馈
type DesignFeedback = {
    ratings: Record<string, number>;
    comments: Record<string, string>;
    overall: string | null;
} & (
    | {preferred: DesignVariantLabel; regenerated: false}
    | {preferred: DesignVariantLabel | null; regenerated: true; regenerateAction: string}
);

// 设计看板持久化的反馈记录
type StoredDesignFeedback = DesignFeedback & {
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

// 按设计目录定位的批准记录
interface StoredDesignApproval extends DesignApprovalInput {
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
 * 从项目设计目录解析库位置和运行键
 * @param designDir 设计产物的绝对目录
 */
export function designScope(designDir: string) {
    const project = dirname(dirname(designDir));
    const runKey = basename(designDir);
    if (resolve(designDir) !== designDir || basename(dirname(designDir)) !== "designs"
        || basename(dirname(project)) !== "projects" || !/^[a-z0-9]+(?:-[a-z0-9]+)*-\d{8}$/.test(runKey)) {
        throw new Error("expected the exact project design directory");
    }
    return {root: dirname(dirname(project)), slug: safeSlug(basename(project)), runKey};
}

/**
 * 在当前连接读取对应的设计记录
 * @param db 项目库
 * @param projectId 项目主键
 * @param kind 设计类别
 * @param runKey 运行键，项目偏好留空
 * @param domain 审计域名
 */
export function designRow(db: Database, projectId: string, kind: DesignRow["kind"], runKey: string | null, domain: string | null = null) {
    return db.query<DesignRow, (string | null)[]>(`SELECT * FROM parax_designs WHERE project_id = ? AND kind = ?
        AND run_key IS ? AND domain IS ? AND deleted_at IS NULL`).get(projectId, kind, runKey, domain);
}

/**
 * 在同一事务按活行唯一键保存记录和所属图片
 * @param db 项目库
 * @param projectId 项目主键
 * @param userId 当前用户
 * @param machineId 本机标识
 * @param row 设计记录和本次引用的项目图片
 */
export function saveDesign(db: Database, projectId: string, userId: string, machineId: string, row: {
    kind: DesignRow["kind"]; runKey: string | null; meta?: object; boardId?: string; domain?: string;
    screen?: string; branch?: string; planKey?: string; content?: string; project?: string; images?: string[];
}) {
    const now = utcNow();
    const {id} = db.query<{id: string}, (string | null)[]>(`INSERT INTO parax_designs
        (id, created_by, created_at, updated_by, updated_at, machine_id, project_id, kind, run_key, board_id,
         domain, screen, branch, plan_id, content, meta_json)
        VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11,
            (SELECT id FROM parax_plans WHERE project_id = ?5 AND plan_key = ?12 AND deleted_at IS NULL), ?13, ?14)
        ON CONFLICT DO UPDATE SET updated_by = excluded.updated_by, updated_at = excluded.updated_at,
            machine_id = excluded.machine_id, board_id = excluded.board_id, branch = excluded.branch,
            screen = excluded.screen, plan_id = excluded.plan_id, content = excluded.content, meta_json = excluded.meta_json
        RETURNING id`).get(newId(), userId, now, machineId, projectId, row.kind, row.runKey, row.boardId ?? null,
        row.domain ?? null, row.screen ?? null, row.branch ?? null, row.planKey ?? null, row.content ?? "", JSON.stringify(row.meta ?? {}))!;
    if (row.content) {
        refreshFts(db, {source_table: "parax_designs", source_id: id, title: row.domain ?? row.runKey!, content: row.content, tags: row.kind});
    }
    if (row.images && row.project) {
        const project = row.project;
        const images = [...new Set(row.images)].filter((path) => path.startsWith(project + sep)).map((path) => ({
            id: newId(), path: relative(project, path).split(sep).join("/"), size: statSync(path).size,
        }));
        const data = JSON.stringify(images);
        db.run(`UPDATE parax_assets SET deleted_by = ?1, deleted_at = ?2, updated_by = ?1, updated_at = ?2
            WHERE owner_table = 'parax_designs' AND owner_id = ?3 AND deleted_at IS NULL
            AND rel_path NOT IN (SELECT value ->> 'path' FROM json_each(?4))`, [userId, now, id, data]);
        if (images.length) {
            db.run(`INSERT INTO parax_assets (id, created_by, created_at, updated_by, updated_at, machine_id,
                project_id, rel_path, mime_type, size_bytes, owner_table, owner_id)
                SELECT coalesce(a.id, j.value ->> 'id'), ?1, ?2, ?1, ?2, ?3, ?4, j.value ->> 'path', 'image/png',
                    j.value ->> 'size', 'parax_designs', ?5 FROM json_each(?6) j LEFT JOIN parax_assets a
                    ON a.owner_table = 'parax_designs' AND a.owner_id = ?5 AND a.rel_path = j.value ->> 'path' AND a.deleted_at IS NULL
                WHERE true ON CONFLICT(id) DO UPDATE SET size_bytes = excluded.size_bytes, updated_by = excluded.updated_by,
                    updated_at = excluded.updated_at, machine_id = excluded.machine_id`, [userId, now, machineId, projectId, id, data]);
        }
    }
}

/**
 * 保存当前看板的提交或重生成请求
 * @param designDir 当前看板的准确设计目录
 * @param feedback 已绑定看板的反馈
 */
export function writeDesignFeedback(designDir: string, feedback: StoredDesignFeedback): void {
    const stored = normalizeStoredDesignFeedback(feedback);
    const {root, slug, runKey} = designScope(designDir);
    writePlanning(root, slug, (db, project, user, machine) => saveDesign(db, project, user, machine, {
        kind: stored.regenerated ? "feedback-pending" : "feedback", runKey, boardId: stored.boardId, meta: stored,
    }));
}

/**
 * 按正式提交优先的顺序读取当前看板反馈
 * @param designDir 当前看板的准确设计目录
 * @param boardId 本次发布成功返回的看板编号
 */
export function readDesignFeedback(designDir: string, boardId: string): StoredDesignFeedback | null {
    const {root, slug, runKey} = designScope(designDir);
    if (!BOARD_ID.test(boardId)) {
        throw new Error("design feedback requires the current board ID");
    }
    const row = readPlanning(root, slug, (db, project) => db.query<DesignRow, string[]>(`SELECT * FROM parax_designs
        WHERE project_id = ? AND run_key = ? AND board_id = ? AND kind IN ('feedback', 'feedback-pending')
        AND deleted_at IS NULL ORDER BY kind LIMIT 1`).get(project, runKey, boardId));
    if (!row) {
        return null;
    }
    const value = normalizeStoredDesignFeedback(JSON.parse(row.meta_json));
    if (value.boardId !== boardId || value.regenerated !== (row.kind === "feedback-pending")) {
        throw new Error("design feedback does not match its board or action");
    }
    return value;
}

/**
 * 只撤下当前看板已处理的重生成请求
 * @param designDir 当前设计目录
 * @param boardId 本轮看板标识
 */
export function clearPendingFeedback(designDir: string, boardId: string): boolean {
    const {root, slug, runKey} = designScope(designDir);
    if (!BOARD_ID.test(boardId)) {
        throw new Error("design feedback requires the current board ID");
    }
    const matches = readPlanning(root, slug, (db, project) => designRow(db, project, "feedback-pending", runKey)?.board_id === boardId);
    if (!matches) {
        return false;
    }
    return writePlanning(root, slug, (db, project, user) => {
        const pending = designRow(db, project, "feedback-pending", runKey);
        if (pending?.board_id !== boardId) {
            return false;
        }
        softDeleteRow(db, "parax_designs", pending.id, user);
        return true;
    });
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
 * 校验批准记录和所选图片
 * @param designDir 准确设计目录
 * @param value 库内批准记录
 */
function parseApproval(designDir: string, value: unknown): StoredDesignApproval {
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
 * 读取指定目录的批准记录
 * @param designDir 批准记录所属的准确目录
 */
export function readDesignApproval(designDir: string): StoredDesignApproval {
    const {root, slug, runKey} = designScope(designDir);
    const row = readPlanning(root, slug, (db, project) => designRow(db, project, "approval", runKey));
    return parseApproval(designDir, row && JSON.parse(row.meta_json));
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
    const {root, slug, runKey} = designScope(designDir);
    const approval = {approved_variant: input.approved_variant, feedback: input.feedback, date: utcNow(), screen: input.screen, branch};
    writePlanning(root, slug, (db, project, user, machine) => saveDesign(db, project, user, machine, {
        kind: "approval", runKey, screen: input.screen, branch, meta: approval,
        project: dirname(dirname(designDir)), images: [join(designDir, `variant-${input.approved_variant}.png`)],
    }));
    return approval;
}

/**
 * 批量读取项目记录，按批准时间或成品修改时间倒序列出有效项
 * @param root 状态根目录
 * @param slug 项目标识
 * @param kind 产物类别
 * @param parse 校验候选记录并提供成品路径
 */
export function listDesignArtifacts<T extends object>(root: string, slug: string, kind: "approval" | "finalized",
    parse: (designDir: string, value: unknown) => {row: T; file?: string}): (T & {mtimeMs: number})[] {
    const records = readPlanning(root, slug, (db, project) => db.query<DesignRow, string[]>(`SELECT run_key, meta_json, updated_at
        FROM parax_designs WHERE project_id = ? AND kind = ? AND deleted_at IS NULL`).all(project, kind)) ?? [];
    const rows: {row: T; dir: string; mtimeMs: number}[] = [];
    let lastError: Error | undefined;
    for (const record of records) {
        const dir = join(root, "projects", slug, "designs", record.run_key!);
        try {
            const {row, file} = parse(dir, JSON.parse(record.meta_json));
            let mtimeMs = Date.parse(record.updated_at);
            if (file) {
                const stat = lstatSync(file);
                if (!stat.isFile() || stat.size === 0) {
                    throw new Error(`expected a nonempty regular file: ${file}`);
                }
                mtimeMs = stat.mtimeMs;
            }
            rows.push({row, dir, mtimeMs});
        } catch (error) {
            lastError = new Error(`${dir}: ${(error as Error).message}`);
            console.warn(lastError.message);
        }
    }
    if (lastError && rows.length === 0) {
        throw lastError;
    }
    return rows.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.dir < b.dir ? 1 : -1))
        .map(({row, mtimeMs}) => ({...row, mtimeMs}));
}

/**
 * 列出当前项目仍有可用图片的批准记录
 * @param root 状态根目录
 * @param slug 项目标识
 */
export function listDesignApprovals(root: string, slug: string) {
    return listDesignArtifacts(root, slug, "approval", (designDir, value) => ({row: {designDir, approval: parseApproval(designDir, value)}}));
}
