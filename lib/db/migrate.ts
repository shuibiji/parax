/**
 * @fileoverview 只读预检旧账号库和项目库，合并到临时单库后原子切换
 */
import {constants, Database} from "bun:sqlite";
import {chmodSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {paraxDbPath} from "./connection";
import {newId, utcNow} from "./records";
import {PARAX_DDL, PARAX_SCHEMA_VERSION} from "./schema";
import {withTransaction} from "./transaction";

// 旧项目库中需要搬运的业务表
const projectTables = [
    "parax_plans", "parax_plan_restores", "parax_plan_directions", "parax_cases", "parax_phase_tasks",
    "parax_learnings", "parax_decisions", "parax_reviews", "parax_test_plans", "parax_test_evidence",
    "parax_designs", "parax_qa_runs", "parax_project_configs", "parax_checkpoints", "parax_assets",
];

// 预检和搬运必须选中同一批决定，包括仍有引用的历史正文
const decisions = `r.deleted_at IS NULL OR (r.action = 'decide' AND (r.project_id, r.id) IN (
    SELECT project_id, supersedes_id FROM legacy.parax_decisions
    WHERE deleted_at IS NULL AND action IN ('supersede','redact') AND supersedes_id IS NOT NULL))`;

// 开启文件 URI 解析，让附加库的只读选项生效
const openFlags = constants.SQLITE_OPEN_URI | constants.SQLITE_OPEN_READWRITE | constants.SQLITE_OPEN_CREATE;

/**
 * 只读挂载旧库，有日志时读取已提交的页面，无日志时避免创建旁文件
 * @param db 预检或搬运连接
 * @param path 旧库文件路径
 * @param name 当前连接内的库名
 */
function attach(db: Database, path: string, name: "account" | "legacy"): void {
    const url = pathToFileURL(path);
    url.search = statSync(`${path}-wal`, {throwIfNoEntry: false}) ? "mode=ro" : "mode=ro&immutable=1";
    db.run(`ATTACH DATABASE ? AS ${name}`, [url.href]);
}

/**
 * 汇总待迁行的弃用字段、归属错误和跨库重键
 * @param account 账号库路径，缺失时列出受影响的项目
 * @param projects 项目代号与旧库路径
 */
function preflight(account: string | null, projects: Map<string, string>): asserts account is string {
    if (!account) {
        throw new Error(`Missing account.db for legacy project databases: ${[...projects.keys()].join(", ")}`);
    }
    using db = new Database(":memory:", openFlags);
    attach(db, account, "account");
    const issues: string[] = [];
    const current = db.query<{state_key: string; state_value: string}, []>(`SELECT state_key, state_value
        FROM account.parax_sync_state WHERE state_key IN ('current_user_id','current_machine_id')`).all();
    // 首次写入会同时新建两个身份键，旧身份也要成对迁入
    if (current.length || db.query("SELECT 1 FROM account.parax_projects WHERE deleted_at IS NULL").get()) {
        const user = current.find(row => row.state_key === "current_user_id")?.state_value;
        const machine = current.find(row => row.state_key === "current_machine_id")?.state_value;
        if (!user || !db.query("SELECT 1 FROM account.parax_users WHERE id = ? AND deleted_at IS NULL").get(user)) {
            issues.push(`parax_sync_state.current_user_id: missing active user ${user ?? ""}`);
        }
        if (!machine || !db.query(`SELECT 1 FROM account.parax_machines
            WHERE id = ? AND user_id = ? AND deleted_at IS NULL`).get(machine, user ?? null)) {
            issues.push(`parax_sync_state.current_machine_id: missing or unowned device ${machine ?? ""}`);
        }
    }
    for (const table of ["parax_machines", "parax_user_configs"]) {
        for (const row of db.query<{id: string; user_id: string}, []>(`SELECT id, user_id FROM account.${table} r
            WHERE deleted_at IS NULL AND NOT EXISTS (
                SELECT 1 FROM account.parax_users u WHERE u.id = r.user_id AND u.deleted_at IS NULL)`).iterate()) {
            issues.push(`${table}.user_id: ${row.id} references missing user ${row.user_id}`);
        }
    }
    const accountDefaults: [string, string, string][] = [
        ["parax_users", "email", ""], ["parax_machines", "agents_json", "[]"],
    ];
    for (const [table, column, expected] of accountDefaults) {
        for (const {id, value} of db.query<{id: string; value: string}, []>(`SELECT id, ${column} AS value
            FROM account.${table} WHERE deleted_at IS NULL AND ${column} IS NOT NULL`).iterate()) {
            if ((column === "agents_json" ? value.trim() : value) !== expected) {
                issues.push(`${table}.${column}: non-default value at ${id}`);
            }
        }
    }
    const seen = new Map<string, string>();
    /**
     * 记录单库唯一键首次出现的项目，冲突时列出双方
     * @param key 表列名和键值
     * @param slug 当前项目代号
     */
    function recordKey(key: string, slug: string): void {
        const prior = seen.get(key);
        if (prior) {
            issues.push(`${key} duplicated in ${prior} and ${slug}`);
        } else {
            seen.set(key, slug);
        }
    }
    const projectDefaults: [string, string, string][] = [
        ["parax_test_plans", "plan_id", ""], ["parax_assets", "remote_key", ""], ["parax_assets", "local_state", "present"],
    ];
    for (const [slug, path] of projects) {
        attach(db, path, "legacy");
        const project = db.query<{id: string}, [string]>(
            "SELECT id FROM account.parax_projects WHERE slug = ? AND deleted_at IS NULL",
        ).get(slug);
        for (const table of projectTables) {
            const where = table === "parax_decisions" ? decisions : "r.deleted_at IS NULL";
            for (const row of db.query<{id: string; project_id: string}, []>(
                `SELECT id, project_id FROM legacy.${table} r WHERE ${where}`,
            ).iterate()) {
                if (row.project_id !== project?.id) {
                    issues.push(`${slug}: ${table}.project_id: ${row.id} has no matching parax_projects row for ${row.project_id}`);
                }
                recordKey(`${table}.id: ${row.id}`, slug);
            }
        }
        for (const row of db.query<{run_id: string; task_order: string}, []>(`SELECT run_id, CAST(task_order AS TEXT) AS task_order
            FROM legacy.parax_phase_tasks WHERE deleted_at IS NULL`).iterate()) {
            recordKey(`parax_phase_tasks.run_id, task_order: ${row.run_id}, ${row.task_order}`, slug);
        }
        for (const [table, column, expected] of projectDefaults) {
            for (const {id} of db.query<{id: string}, [string]>(`SELECT id FROM legacy.${table}
                WHERE deleted_at IS NULL AND ${column} <> ?`).iterate(expected)) {
                issues.push(`${slug}: ${table}.${column}: non-default value at ${id}`);
            }
        }
        for (const {id, created_by} of db.query<{id: string; created_by: string}, []>(`SELECT id, created_by FROM legacy.parax_checkpoints r
            WHERE deleted_at IS NULL AND NOT EXISTS (
                SELECT 1 FROM account.parax_users u WHERE u.id = r.created_by AND u.deleted_at IS NULL)`).iterate()) {
            issues.push(`${slug}: parax_checkpoints.created_by: ${id} references missing user ${created_by}`);
        }
        // 正式方案及还原点互相引用，校验时同时限定项目和目标行的存活状态
        for (const [table, column, parent] of [
            ["parax_plans", "supersedes_id", "parax_plans"], ["parax_plans", "restore_point_id", "parax_plan_restores"],
            ["parax_qa_runs", "baseline_run_id", "parax_qa_runs"],
            ...["parax_plan_restores", "parax_cases", "parax_phase_tasks", "parax_reviews", "parax_designs", "parax_qa_runs"]
                .map(name => [name, "plan_id", "parax_plans"]),
        ]) {
            for (const row of db.query<{id: string; target: string}, []>(`SELECT id, ${column} AS target FROM legacy.${table} r
                WHERE deleted_at IS NULL AND ${column} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM legacy.${parent} p
                    WHERE p.id = r.${column} AND p.project_id = r.project_id AND p.deleted_at IS NULL)`).iterate()) {
                issues.push(`${slug}: ${table}.${column}: ${row.id} references missing ${parent} row ${row.target}`);
            }
        }
        db.run("DETACH DATABASE legacy");
    }
    if (issues.length) {
        throw new Error(`Legacy migration preflight failed:\n${issues.join("\n")}`);
    }
}

/**
 * 按目标列投影旧行，保留同一项目内的追加顺序
 * @param db 临时库连接
 * @param source 旧库别名
 * @param table 旧表名
 */
function copyTable(db: Database, source: "account" | "legacy", table: string): void {
    const target = table === "parax_checkpoints" ? "parax_context_checkpoints" : table;
    const columns = db.query<{name: string}, []>(`PRAGMA main.table_info(${target})`).all().map(({name}) => name);
    const fields = columns.map(name => {
        if (name === "local_path") {
            return "NULL";
        }
        return table === "parax_checkpoints" && name === "user_id" ? "r.created_by" : `r.${name}`;
    });
    const where = table === "parax_decisions" ? decisions : "r.deleted_at IS NULL";
    db.run(`INSERT INTO ${target} (${columns.join()}) SELECT ${fields.join()} FROM ${source}.${table} r WHERE ${where} ORDER BY r.rowid`);
}

/**
 * 迁移本机身份和偏好，按当前用户建立项目成员关系
 * @param db 已挂载账号库的临时库连接
 */
function copyAccount(db: Database): void {
    for (const table of ["parax_users", "parax_machines", "parax_projects"]) {
        copyTable(db, "account", table);
    }
    db.run(`INSERT INTO parax_local_state (state_key, state_value, updated_at) SELECT state_key, state_value, updated_at
        FROM account.parax_sync_state WHERE state_key IN ('current_user_id','current_machine_id')`);
    const switches = [
        "routing_declined", "branch_naming_default", "update_check", "api_recovery_enabled", "external_reviews", "skip_eng_review",
    ];
    const fields = ["id", "created_by", "created_at", "updated_by", "updated_at", "user_id"];
    for (const row of db.query<Record<string, string | number | null>, []>(`SELECT ${fields.join()}, ${switches.join()}, careful_patterns
        FROM account.parax_user_configs WHERE deleted_at IS NULL`).iterate()) {
        // 省略旧库未设置的列，让单库填入默认值
        const explicit = switches.filter(key => row[key] !== null);
        const columns = [...fields, ...explicit, "careful_patterns", "explicit_keys_json"];
        row.careful_patterns ??= "";
        row.explicit_keys_json = JSON.stringify(explicit);
        db.run(
            `INSERT INTO parax_user_configs (${columns.join()}) VALUES (${columns.map(() => "?").join()})`,
            columns.map(key => row[key]!),
        );
    }
    const now = utcNow();
    for (const {id, user} of db.query<{id: string; user: string}, []>(`SELECT id, state_value AS user FROM parax_projects
        CROSS JOIN parax_local_state WHERE state_key = 'current_user_id'`).iterate()) {
        db.run(`INSERT INTO parax_project_members (id, created_by, created_at, updated_by, updated_at, project_id, user_id)
            VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?2) ON CONFLICT(project_id, user_id) DO NOTHING`, [newId(), user, now, id]);
    }
}

/**
 * 从迁入的正文重建可检索文档，排除失效决定与同主题旧经验
 * @param db 临时库连接
 */
function rebuildSearch(db: Database): void {
    for (const {slug, project_id, plan_key} of db.query<{slug: string; project_id: string; plan_key: string}, []>(
        `SELECT slug, project_id, plan_key FROM parax_plans p JOIN parax_projects j ON j.id = p.project_id`,
    ).iterate()) {
        // 仅迁入正式方案时才需要还原正文
        const {planRow, storedSnapshot} = require("../plan-artifact") as typeof import("../plan-artifact");
        const row = planRow(db, project_id, plan_key);
        db.run("INSERT INTO parax_search_fts VALUES (?, 'parax_plans', ?, ?, ?, ?)",
            [project_id, row.id, row.title, storedSnapshot(slug, row).body, row.branch]);
    }
    db.run(`INSERT INTO parax_search_fts (project_id, source_table, source_id, title, content, tags)
        SELECT project_id, 'parax_context_checkpoints', id, title, content, branch FROM parax_context_checkpoints
        UNION ALL SELECT project_id, 'parax_plan_directions', id, feature_name, content, branch
            FROM parax_plan_directions WHERE status = 'active'
        UNION ALL SELECT c.project_id, 'parax_cases', c.id, p.title, c.content, p.plan_key FROM parax_cases c
            JOIN parax_plans p ON p.project_id = c.project_id AND p.id = c.plan_id
        UNION ALL SELECT project_id, 'parax_test_plans', id, 'Test Plan: ' || branch, content, source FROM parax_test_plans
        UNION ALL SELECT project_id, 'parax_designs', id, coalesce(domain, run_key, ''), content, kind
            FROM parax_designs WHERE content <> ''
        UNION ALL SELECT project_id, 'parax_qa_runs', id, 'QA Report: ' || id, report, owner FROM parax_qa_runs WHERE report IS NOT NULL
        UNION ALL SELECT project_id, 'parax_learnings', id, topic_key, insight,
            concat_ws(' ', category, skill_name, (SELECT group_concat(value, ' ') FROM json_each(files_json)))
            FROM (SELECT *, row_number() OVER (PARTITION BY project_id, category, topic_key
                ORDER BY created_at DESC, rowid DESC) AS position
                FROM parax_learnings) WHERE position = 1
        UNION ALL SELECT project_id, 'parax_decisions', id, decision, concat_ws(char(10,10), decision, rationale, alternatives),
            concat_ws(' ', scope, branch, issue_ref) FROM parax_decisions d WHERE action = 'decide' AND archived_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM parax_decisions e WHERE e.project_id = d.project_id
                AND e.supersedes_id = d.id AND e.action IN ('supersede','redact'))`);
}

/**
 * 逐库搬运并检查外键，关闭连接后交给调用方切换文件
 * @param tmp 临时单库路径
 * @param account 账号库路径
 * @param projects 项目代号与旧库路径
 */
function buildDatabase(tmp: string, account: string, projects: Map<string, string>): void {
    using db = new Database(tmp, openFlags);
    db.run("PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = ON");
    attach(db, account, "account");
    withTransaction(db, () => {
        db.run(PARAX_DDL);
        copyAccount(db);
    });
    db.run("DETACH DATABASE account");
    for (const path of projects.values()) {
        attach(db, path, "legacy");
        withTransaction(db, () => {
            for (const table of projectTables) {
                copyTable(db, "legacy", table);
            }
        });
        db.run("DETACH DATABASE legacy");
    }
    withTransaction(db, () => {
        rebuildSearch(db);
        const violations = db.query("PRAGMA foreign_key_check").all();
        if (violations.length) {
            throw new Error(`Legacy migration foreign key errors: ${JSON.stringify(violations)}`);
        }
        db.run(`PRAGMA user_version = ${PARAX_SCHEMA_VERSION}`);
    });
}

/**
 * 路径缺席或中间一段为普通文件时跳过，访问失败则保留原错
 * @param path 旧库文件路径
 */
function legacyFile(path: string): string | null {
    try {
        statSync(path);
        return path;
    } catch (error) {
        const {code} = error as NodeJS.ErrnoException;
        if (code === "ENOENT" || code === "ENOTDIR") {
            return null;
        }
        throw error;
    }
}

/**
 * 在正式库缺席时只读匹配旧账号库已登记的主仓和镜像
 * @param stateRoot 状态根目录
 * @param remote 规范化后的远端地址
 */
export function legacyProjectSlug(stateRoot: string, remote: string): string | undefined {
    const account = legacyFile(join(stateRoot, "account.db"));
    if (!account) {
        return undefined;
    }
    using db = new Database(":memory:", openFlags);
    attach(db, account, "account");
    return db.query<{slug: string}, [string]>(`SELECT slug FROM account.parax_projects WHERE deleted_at IS NULL
        AND (git_remote = ?1 OR ?1 IN (SELECT value FROM json_each(mirror_remotes_json)))`).get(remote)?.slug;
}

/**
 * 为纯读提示和首次写入收集同一批旧库
 * @param stateRoot 状态根目录
 */
export function legacyDatabases(stateRoot: string) {
    const account = legacyFile(join(stateRoot, "account.db"));
    const dir = join(stateRoot, "projects");
    const projects = new Map<string, string>();
    if (statSync(dir, {throwIfNoEntry: false})) {
        for (const slug of readdirSync(dir)) {
            const index = legacyFile(join(dir, slug, "index.db"));
            if (index) {
                projects.set(slug, index);
            }
        }
    }
    return account || projects.size ? {account, projects} : null;
}

/**
 * 在首次写入前独占迁移旧库，返回本次是否创建了正式库
 * @param stateRoot 状态根目录的绝对路径
 */
export function migrateLegacyDatabasesIfNeeded(stateRoot: string): boolean {
    const path = paraxDbPath(stateRoot);
    if (statSync(path, {throwIfNoEntry: false})) {
        return false;
    }
    const legacy = legacyDatabases(stateRoot);
    if (!legacy) {
        return false;
    }
    const {account, projects} = legacy;
    const lock = `${path}.migrate.lock`;
    const deadline = Date.now() + 5000;
    while (true) {
        try {
            mkdirSync(lock, {mode: 0o700});
            break;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                throw error;
            }
            if (Date.now() >= deadline) {
                throw new Error(`Timed out waiting for migration lock: ${lock}`);
            }
            Bun.sleepSync(10);
        }
    }
    const tmp = `${path}.tmp`;
    const files = [tmp, `${tmp}-journal`, `${tmp}-wal`, `${tmp}-shm`];
    try {
        if (statSync(path, {throwIfNoEntry: false})) {
            return false;
        }
        for (const file of files) {
            rmSync(file, {force: true});
        }
        preflight(account, projects);
        buildDatabase(tmp, account, projects);
        chmodSync(tmp, 0o600);
        renameSync(tmp, path);
        return true;
    } catch (error) {
        for (const file of files) {
            rmSync(file, {force: true});
        }
        throw error;
    } finally {
        rmdirSync(lock);
    }
}
