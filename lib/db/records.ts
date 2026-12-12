/**
 * @fileoverview 提供审计、身份、项目、正式方案引用和全文索引的公共操作
 */
import type {Database} from "bun:sqlite";
import {readFileSync} from "node:fs";
import {hostname} from "node:os";
import {join} from "node:path";
import {assertProjectSlug} from "./connection";
import {withTransaction} from "./transaction";
import type {AuditFields, ProjectRow, SearchFtsRow, SyncStateRow} from "./types";

// 支持按主键查询的账号业务表
const ACCOUNT_TABLES = new Set(["parax_projects", "parax_users", "parax_machines", "parax_user_configs"]);
// 支持按主键查询的项目业务表，不含全文索引
const PROJECT_TABLES = new Set([
    "parax_plans", "parax_plan_restores", "parax_plan_directions", "parax_cases", "parax_phase_tasks",
    "parax_learnings", "parax_decisions", "parax_reviews", "parax_test_plans", "parax_test_evidence",
    "parax_designs", "parax_qa_runs", "parax_project_configs", "parax_checkpoints", "parax_assets",
]);

/**
 * 返回带毫秒的 UTC 时间
 */
export function utcNow(): string {
    return new Date().toISOString();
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
    return {
        id: newId(), created_by: actorId, created_at: now, updated_by: actorId, updated_at: now,
        deleted_by: null, deleted_at: null,
    };
}

/**
 * 生成更新操作涉及的审计字段
 * @param actorId 更新者标识
 * @param now 更新时间
 */
export function touchAuditFields(actorId: string, now: string): Pick<AuditFields, "updated_by" | "updated_at"> {
    return {updated_by: actorId, updated_at: now};
}

/**
 * 按主键查询业务表中尚未删除的行
 * @param db 所属数据库连接
 * @param table 业务表名
 * @param id 记录标识
 */
export function findActiveById<T>(db: Database, table: string, id: string): T | null {
    if (!ACCOUNT_TABLES.has(table) && !PROJECT_TABLES.has(table)) {
        throw new Error(`Invalid business table: ${table}`);
    }
    return db.query<T, [string]>(`SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NULL`).get(id);
}

/**
 * 读取设备登记所用的运行时版本
 */
function runtimeVersion(): string {
    try {
        return readFileSync(join(import.meta.dir, "../../VERSION"), "utf8").trim() || "unknown";
    } catch {
        return "unknown";
    }
}

/**
 * 复用本机身份，首次写入时一并登记用户、设备和两个身份键
 * @param accountDb 账号库写连接
 */
export function ensureLocalIdentity(accountDb: Database): {userId: string; machineId: string} {
    return withTransaction(accountDb, () => {
        const state = accountDb.query<SyncStateRow, [string]>("SELECT * FROM parax_sync_state WHERE state_key = ?");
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
        accountDb.run(`INSERT INTO parax_users (id, created_by, created_at, updated_by, updated_at, machine_id, username)
            VALUES (?1, ?1, ?2, ?1, ?2, ?3, ?4)`, [userId, now, machineId, process.env.USER || process.env.USERNAME || "local"]);
        accountDb.run(`INSERT INTO parax_machines (id, created_by, created_at, updated_by, updated_at,
            user_id, label, kind, hostname, os_type, arch, parax_version)
            VALUES (?1, ?2, ?3, ?2, ?3, ?2, ?4, 'local', ?4, ?5, ?6, ?7)`,
        [machineId, userId, now, host, process.platform, process.arch, version]);
        accountDb.run(`INSERT INTO parax_sync_state (state_key, updated_at, state_value)
            VALUES ('current_user_id', ?1, ?2), ('current_machine_id', ?1, ?3)`, [now, userId, machineId]);
        return {userId, machineId};
    });
}

/**
 * 将 Git 远端统一成小写主机名和保留大小写的仓库路径
 * @param raw 远端地址
 */
export function normalizeGitRemote(raw: string): string {
    const remote = raw.trim().replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/, "");
    if (remote.includes("://")) {
        const url = new URL(remote);
        return url.host.toLowerCase() + url.pathname;
    }
    const scp = /^[^/@]+@([^/:]+):(.*)$/.exec(remote);
    if (scp) {
        return `${scp[1]!.toLowerCase()}/${scp[2]!.replace(/^\/+/, "")}`;
    }
    return remote.replace(/^(?:[^/@]+@)?([^/:]+(?::\d+)?)(?::\/*|\/)/, (_, host: string) => `${host.toLowerCase()}/`);
}

/**
 * 查询指定代号的未删项目
 * @param accountDb 账号库连接
 * @param slug 项目代号
 */
export function findProject(accountDb: Database, slug: string): ProjectRow | null {
    return accountDb.query<ProjectRow, [string]>(
        "SELECT * FROM parax_projects WHERE slug = ? AND deleted_at IS NULL",
    ).get(slug);
}

// 登记项目时省略的远端地址沿用已有记录
interface ProjectInput {
    slug: string;
    name?: string;
    description?: string;
    gitRemote?: string | null;
    mirrorRemotes?: readonly string[];
}

/**
 * 在同一写事务内确认远端归属并登记或复用项目
 * @param accountDb 账号库写连接
 * @param input 项目代号、名称、说明与远端地址
 */
export function ensureProject(accountDb: Database, input: ProjectInput): ProjectRow {
    const {slug} = input;
    assertProjectSlug(slug);
    return withTransaction(accountDb, () => {
        const existing = findProject(accountDb, slug);
        if (existing && input.gitRemote === undefined && input.mirrorRemotes === undefined) {
            return existing;
        }
        const remote = input.gitRemote === undefined ? existing?.git_remote ?? null : normalizeGitRemote(input.gitRemote ?? "") || null;
        const mirrors: string[] = input.mirrorRemotes?.map(normalizeGitRemote).filter(Boolean)
            ?? JSON.parse(existing?.mirror_remotes_json ?? "[]");
        const mirrorJson = JSON.stringify(mirrors);
        if (existing && existing.git_remote === remote && existing.mirror_remotes_json === mirrorJson) {
            return existing;
        }
        const addresses = [...new Set([remote, ...mirrors].filter(Boolean))];
        if (addresses.length) {
            const conflict = accountDb.query<{address: string}, [string, string]>(`SELECT a.value AS address
                FROM json_each(?2) AS a WHERE EXISTS (
                    SELECT 1 FROM parax_projects p WHERE p.deleted_at IS NULL AND p.slug <> ?1
                        AND (p.git_remote = a.value OR a.value IN (SELECT value FROM json_each(p.mirror_remotes_json)))
                ) ORDER BY a.rowid LIMIT 1`).get(slug, JSON.stringify(addresses));
            if (conflict) {
                throw new Error(`Git remote belongs to another project: ${conflict.address}`);
            }
        }
        const {userId, machineId} = ensureLocalIdentity(accountDb);
        const now = utcNow();
        if (existing) {
            accountDb.run(`UPDATE parax_projects SET git_remote = ?, mirror_remotes_json = ?,
                updated_by = ?, updated_at = ? WHERE id = ?`, [remote, mirrorJson, userId, now, existing.id]);
        } else {
            accountDb.run(`INSERT INTO parax_projects (id, created_by, created_at, updated_by, updated_at,
                machine_id, slug, name, description, git_remote, mirror_remotes_json)
                VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
            [newId(), userId, now, machineId, slug, input.name ?? slug, input.description ?? "", remote, mirrorJson]);
        }
        return findProject(accountDb, slug)!;
    });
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
 * 按来源表和记录标识撤下全文索引
 * @param projectDb 项目库写连接
 * @param entityType 来源表名
 * @param entityId 来源记录标识
 */
export function deleteFts(projectDb: Database, entityType: string, entityId: string): void {
    projectDb.run("DELETE FROM parax_search_fts WHERE source_table = ? AND source_id = ?", [entityType, entityId]);
}

/**
 * 在同一事务内替换来源记录的全文索引
 * @param projectDb 项目库写连接
 * @param row 全文索引行
 */
export function refreshFts(projectDb: Database, row: SearchFtsRow): void {
    withTransaction(projectDb, () => {
        deleteFts(projectDb, row.source_table, row.source_id);
        projectDb.run("INSERT INTO parax_search_fts (source_table, source_id, title, content, tags) VALUES (?, ?, ?, ?, ?)",
            [row.source_table, row.source_id, row.title, row.content, row.tags]);
    });
}

/**
 * 在标记项目记录已删除的同时撤下全文索引
 * @param projectDb 项目库写连接
 * @param table 项目业务表名
 * @param id 记录标识
 * @param actorId 删除者标识
 * @param entityType 索引来源表名，默认用业务表名
 */
export function softDeleteRow(projectDb: Database, table: string, id: string, actorId: string, entityType = table): void {
    if (!PROJECT_TABLES.has(table) || table === "parax_test_evidence") {
        throw new Error(`Invalid soft delete table: ${table}`);
    }
    withTransaction(projectDb, () => {
        const result = projectDb.run(`UPDATE ${table} SET updated_by = ?1, updated_at = ?2, deleted_by = ?1, deleted_at = ?2
            WHERE id = ?3 AND deleted_at IS NULL`, [actorId, utcNow(), id]);
        if (result.changes) {
            deleteFts(projectDb, entityType, id);
        }
    });
}
