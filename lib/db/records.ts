/**
 * @fileoverview 提供审计、身份、项目、正式方案引用和全文索引的公共操作
 */
import type {Database} from "bun:sqlite";
import {readFileSync} from "node:fs";
import {hostname} from "node:os";
import {isAbsolute, join} from "node:path";
import {normalizeGitRemote} from "../git-repo";
import {assertProjectSlug, withParaxDb, withParaxDbReadOnly} from "./connection";
import {withTransaction} from "./transaction";
import type {AuditFields, ProjectRow, SearchFtsRow} from "./types";

// 支持按主键查询的项目业务表，不含全文索引
const PROJECT_TABLES = new Set([
    "parax_plans", "parax_plan_restores", "parax_plan_directions", "parax_cases", "parax_phase_tasks",
    "parax_learnings", "parax_decisions", "parax_reviews", "parax_test_plans", "parax_test_evidence",
    "parax_designs", "parax_qa_runs", "parax_project_configs", "parax_context_checkpoints", "parax_assets",
]);

/**
 * 返回带毫秒的 UTC 时间
 */
export function utcNow(): string {
    return new Date().toISOString();
}

/**
 * 判断时间是否符合带毫秒的 UTC 标准格式
 * @param value 待检查的时间
 */
export function isCanonicalIsoTimestamp(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

/**
 * 分配记录标识
 */
export function newId(): string {
    return crypto.randomUUID();
}

/**
 * 生成新行的主键与审计字段
 * @param actorId 创建者标识
 * @param now 创建时间
 */
export function newAuditFields(actorId: string, now: string): AuditFields {
    return {id: newId(), created_by: actorId, created_at: now, updated_by: actorId, updated_at: now};
}

/**
 * 在指定项目内按主键查询业务记录
 * @param db 当前连接
 * @param table 项目业务表名
 * @param projectId 项目标识
 * @param id 记录标识
 */
export function findProjectRowById<T>(db: Database, table: string, projectId: string, id: string): T | null {
    if (!PROJECT_TABLES.has(table)) {
        throw new Error(`Invalid project table: ${table}`);
    }
    return db.query<T, [string, string]>(`SELECT * FROM ${table} WHERE project_id = ? AND id = ?`).get(projectId, id);
}

/**
 * 读取设备登记所用的运行时版本
 */
function runtimeVersion(): string {
    try {
        const manifest = JSON.parse(readFileSync(join(import.meta.dir, "../../package.json"), "utf8"));
        return manifest.version?.trim() || "unknown";
    } catch {
        return "unknown";
    }
}

/**
 * 复用本机身份，首次写入时一并登记用户、设备和两个身份键
 * @param db 写连接
 */
export function ensureLocalIdentity(db: Database): {userId: string; machineId: string} {
    return withTransaction(db, () => {
        const state = db.query<{state_value: string}, [string]>("SELECT state_value FROM parax_local_state WHERE state_key = ?");
        const user = state.get("current_user_id");
        const machine = state.get("current_machine_id");
        if (user && machine) {
            return {userId: user.state_value, machineId: machine.state_value};
        }
        const userId = newId();
        const machineId = newId();
        const now = utcNow();
        const host = hostname();
        const version = runtimeVersion();
        db.run(`INSERT INTO parax_users (id, created_by, created_at, updated_by, updated_at, username)
            VALUES (?1, ?1, ?2, ?1, ?2, ?3)`, [userId, now, process.env.USER || process.env.USERNAME || "local"]);
        db.run(`INSERT INTO parax_machines (id, created_by, created_at, updated_by, updated_at,
            user_id, label, kind, hostname, os_type, arch, parax_version)
            VALUES (?1, ?2, ?3, ?2, ?3, ?2, ?4, 'local', ?4, ?5, ?6, ?7)`,
        [machineId, userId, now, host, process.platform, process.arch, version]);
        db.run(`INSERT INTO parax_local_state (state_key, updated_at, state_value)
            VALUES ('current_user_id', ?1, ?2), ('current_machine_id', ?1, ?3)`, [now, userId, machineId]);
        return {userId, machineId};
    });
}

/**
 * 按代号查询项目
 * @param db 当前连接
 * @param slug 项目代号
 */
export function findProject(db: Database, slug: string): ProjectRow | null {
    return db.query<ProjectRow, [string]>(
        "SELECT * FROM parax_projects WHERE slug = ?",
    ).get(slug);
}

// 登记项目时省略的远端地址沿用已有记录
interface ProjectInput {
    slug: string;
    gitRemote?: string | null;
    mirrorRemotes?: readonly string[];
    localPath?: string | null;
}

/**
 * 在同一写事务内确认远端归属并登记或复用项目
 * @param db 写连接
 * @param input 项目代号、远端地址与本机主仓路径
 */
export function ensureProject(db: Database, input: ProjectInput): ProjectRow {
    const {slug} = input;
    assertProjectSlug(slug);
    if (input.localPath !== null && input.localPath !== undefined && !isAbsolute(input.localPath)) {
        throw new Error("Project local path must be absolute");
    }
    return withTransaction(db, () => {
        const existing = findProject(db, slug);
        const localPath = existing?.local_path ?? input.localPath ?? null;
        const remote = input.gitRemote === undefined ? existing?.git_remote ?? null : normalizeGitRemote(input.gitRemote ?? "") || null;
        const mirrors = input.mirrorRemotes?.map(normalizeGitRemote).filter(Boolean);
        const mirrorJson = mirrors ? JSON.stringify(mirrors) : existing?.mirror_remotes_json ?? "[]";
        if (existing && existing.local_path === localPath
            && existing.git_remote === remote && existing.mirror_remotes_json === mirrorJson) {
            return existing;
        }
        const addresses = [...new Set([remote, ...(mirrors ?? JSON.parse(mirrorJson))].filter(Boolean))];
        if (addresses.length) {
            const conflict = db.query<{address: string}, [string, string]>(`SELECT a.value AS address
                FROM json_each(?2) AS a WHERE EXISTS (
                    SELECT 1 FROM parax_projects p WHERE p.slug <> ?1
                        AND (p.git_remote = a.value OR a.value IN (SELECT value FROM json_each(p.mirror_remotes_json)))
                ) ORDER BY a.rowid LIMIT 1`).get(slug, JSON.stringify(addresses));
            if (conflict) {
                throw new Error(`Git remote belongs to another project: ${conflict.address}`);
            }
        }
        const {userId} = ensureLocalIdentity(db);
        const now = utcNow();
        if (existing) {
            db.run(`UPDATE parax_projects SET git_remote = ?, mirror_remotes_json = ?, local_path = ?,
                updated_by = ?, updated_at = ? WHERE id = ?`, [remote, mirrorJson, localPath, userId, now, existing.id]);
        } else {
            const projectId = newId();
            db.run(`INSERT INTO parax_projects (id, created_by, created_at, updated_by, updated_at,
                slug, name, description, git_remote, mirror_remotes_json, local_path)
                VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?4, '', ?5, ?6, ?7)`,
            [projectId, userId, now, slug, remote, mirrorJson, localPath]);
            db.run(`INSERT INTO parax_project_members (id, created_by, created_at, updated_by, updated_at, project_id, user_id)
                VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?2)`, [newId(), userId, now, projectId]);
        }
        return findProject(db, slug)!;
    });
}

/**
 * 在同一项目事务中写入记录和索引
 * @param root 状态根目录
 * @param slug 项目代号
 * @param write 使用当前身份和项目主键的写入操作
 * @param gitRemote 仅在新建项目时登记的远端地址
 */
export function withProjectWrite<T>(root: string, slug: string,
    write: (db: Database, projectId: string, userId: string) => T, gitRemote?: string): T {
    assertProjectSlug(slug);
    return withParaxDb(root, db => withTransaction(db, () => {
        const existing = findProject(db, slug);
        if (existing) {
            return write(db, existing.id, ensureLocalIdentity(db).userId);
        }
        const project = ensureProject(db, {slug, gitRemote});
        return write(db, project.id, project.created_by);
    }));
}

/**
 * 在同一只读快照中查询已登记项目的记录
 * @param root 状态根目录
 * @param slug 项目代号
 * @param read 项目查询
 */
export function withProjectRead<T>(root: string, slug: string,
    read: (db: Database, projectId: string, userId: string) => T): T | null {
    assertProjectSlug(slug);
    return withParaxDbReadOnly(root, db => db.transaction(() => {
        const project = db.query<{id: string; userId: string}, [string]>(`
            SELECT p.id, s.state_value AS userId FROM parax_projects p
            JOIN parax_local_state s ON s.state_key = 'current_user_id' WHERE p.slug = ?`).get(slug);
        return project && read(db, project.id, project.userId);
    })());
}

/**
 * 解析正式方案引用中的项目代号和方案编号
 * @param ref 正式方案引用
 */
export function parsePlanRef(ref: string): {slug: string; planKey: string} {
    const match = /^parax-plan:\/\/([\w.-]+)\/([\w.-]+)$/.exec(ref);
    if (!match || /^\.+$/.test(match[1]!) || /^\.+$/.test(match[2]!)) {
        throw new Error("Invalid ParaX plan reference");
    }
    return {slug: match[1]!, planKey: match[2]!};
}

/**
 * 生成可按路径段读取的正式方案引用
 * @param slug 项目代号
 * @param planKey 方案编号
 */
export function formatPlanRef(slug: string, planKey: string): string {
    const ref = `parax-plan://${slug}/${planKey}`;
    parsePlanRef(ref);
    return ref;
}

/**
 * 用正式方案的项目代号和编号生成独立用例引用
 * @param slug 项目代号
 * @param planKey 方案编号
 */
export function formatCaseRef(slug: string, planKey: string): string {
    return `parax-case://${slug}/${planKey}`;
}

/**
 * 撤下指定项目内一条来源记录的全文索引
 * @param db 写连接
 * @param projectId 项目标识
 * @param sourceTable 来源表名
 * @param sourceId 来源记录标识
 */
export function deleteFts(db: Database, projectId: string, sourceTable: string, sourceId: string): void {
    db.run("DELETE FROM parax_search_fts WHERE project_id = ? AND source_table = ? AND source_id = ?",
        [projectId, sourceTable, sourceId]);
}

/**
 * 在同一事务内替换项目记录的全文索引
 * @param db 写连接
 * @param row 全文索引行
 */
export function refreshFts(db: Database, row: SearchFtsRow): void {
    withTransaction(db, () => {
        deleteFts(db, row.project_id, row.source_table, row.source_id);
        db.run(`INSERT INTO parax_search_fts (project_id, source_table, source_id, title, content, tags)
            VALUES (?, ?, ?, ?, ?, ?)`, [row.project_id, row.source_table, row.source_id, row.title, row.content, row.tags]);
    });
}

/**
 * 按每行参数数目拆分超出 SQLite 上限的批次
 * @param db 当前事务使用的连接
 * @param sql 插入语句的固定部分
 * @param tuple 单行占位符
 * @param rows 待写入的各行参数
 */
export function insertRows(db: Database, sql: string, tuple: string,
    rows: (string | number | null)[][]): void {
    if (!rows.length) {
        return;
    }
    const batchSize = Math.floor(32766 / rows[0]!.length);
    for (let offset = 0; offset < rows.length; offset += batchSize) {
        const chunk = rows.slice(offset, offset + batchSize);
        db.run(`${sql} VALUES ${chunk.map(() => tuple).join(", ")}`, chunk.flat());
    }
}

// 读取、压缩统计和全文检索共用同一条有效决定条件
export const ACTIVE_DECISION = `d.action = 'decide' AND d.archived_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM parax_decisions r WHERE r.project_id = d.project_id AND r.supersedes_id = d.id)`;

// 搜索结果沿用项目内的五个公开字段
export type IndexedDocument = Omit<SearchFtsRow, "project_id">;

/**
 * 按关键词检索或按来源精确取出可导出的文档，私有存档只对本人可见
 * @param root 状态根目录
 * @param slug 项目代号
 * @param query 查询文本或来源表和主键
 */
export function indexedDocuments(root: string, slug: string, query: string | [string, string]): IndexedDocument[] {
    return withProjectRead(root, slug, (db, projectId, user) => {
        const search = typeof query === "string";
        const where = search ? "parax_search_fts MATCH ?" : "source_table = ? AND source_id = ?";
        return db.query<IndexedDocument, string[]>(`SELECT source_table, source_id, title, content, tags
            FROM parax_search_fts f WHERE f.project_id = ? AND ${where}
            AND CASE source_table
                WHEN 'parax_plans' THEN EXISTS (SELECT 1 FROM parax_plans WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_plan_directions' THEN EXISTS (SELECT 1 FROM parax_plan_directions
                    WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_decisions' THEN EXISTS (SELECT 1 FROM parax_decisions d
                    WHERE d.project_id = f.project_id AND d.id = f.source_id AND ${ACTIVE_DECISION})
                WHEN 'parax_learnings' THEN EXISTS (SELECT 1 FROM parax_learnings WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_cases' THEN EXISTS (SELECT 1 FROM parax_cases WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_qa_runs' THEN EXISTS (SELECT 1 FROM parax_qa_runs
                    WHERE project_id = f.project_id AND id = f.source_id AND report IS NOT NULL)
                WHEN 'parax_designs' THEN EXISTS (SELECT 1 FROM parax_designs
                    WHERE project_id = f.project_id AND id = f.source_id AND content <> '')
                WHEN 'parax_test_plans' THEN EXISTS (SELECT 1 FROM parax_test_plans
                    WHERE project_id = f.project_id AND id = f.source_id)
                WHEN 'parax_context_checkpoints' THEN EXISTS (SELECT 1 FROM parax_context_checkpoints
                    WHERE project_id = f.project_id AND id = f.source_id AND user_id = ?)
            END ORDER BY rank`)
            .all(projectId, ...(search ? [`"${query.replaceAll('"', '""')}"`] : query), user);
    }) ?? [];
}
