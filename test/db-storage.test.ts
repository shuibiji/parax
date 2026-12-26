/**
 * @fileoverview 用隔离的 SQLite 文件验证单库初始化、读写隔离与公共操作
 */
import {Database, type SQLQueryBindings, type Statement} from "bun:sqlite";
import {afterEach, beforeEach, expect, spyOn, test} from "bun:test";
import {chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, posix, win32} from "node:path";
import {
    deleteFts, ensureLocalIdentity, ensureProject, findProject, findProjectRowById, formatPlanRef,
    newAuditFields, newId, paraxDbPath, parsePlanRef, projectStateDir, refreshFts,
    utcNow, withParaxDb, withParaxDbReadOnly, withTransaction, withProjectRead, withProjectWrite, type QaRunRow,
} from "../lib/db";
import {normalizeGitRemote} from "../lib/git-repo.ts";
import {mockupPaths, parsePlan, planRow, storePlan} from "../lib/services/plan.ts";
import {planBody, projectRows, reviewDetails, seedCase, seedPlan, seedReviews} from "./helpers/artifact-handoff.ts";

let sandbox: string;
let root: string;

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "db-storage-"));
    root = join(sandbox, "state #1");
});

afterEach(() => {
    rmSync(sandbox, {recursive: true});
});

/**
 * 检查连接设置和实际业务表列数，排除 SQLite 内部表
 * @param db 已初始化的写连接
 */
function schema(db: Database): Record<string, number> {
    expect(db.query("PRAGMA integrity_check").get()).toEqual({integrity_check: "ok"});
    expect(db.query("PRAGMA user_version").get()).toEqual({user_version: 1});
    expect(db.query("PRAGMA busy_timeout").get()).toEqual({timeout: 10000});
    expect(db.query("PRAGMA journal_mode").get()).toEqual({journal_mode: "wal"});
    expect(db.query("PRAGMA foreign_keys").get()).toEqual({foreign_keys: 1});
    expect(db.query("PRAGMA synchronous").get()).toEqual({synchronous: 1});
    expect(db.query(`SELECT f."table", count(*) FROM pragma_table_list t, pragma_foreign_key_list(t.name) f
        WHERE t.schema = 'main' AND f.seq = 0 GROUP BY f."table" ORDER BY f."table"`).values()).toEqual([
        ["parax_agent_models", 2], ["parax_agents", 2], ["parax_jobs", 1], ["parax_projects", 17], ["parax_users", 4],
    ]);
    expect(db.query("SELECT name FROM pragma_table_info('parax_search_fts') ORDER BY cid").values().flat())
        .toEqual(["project_id", "source_table", "source_id", "title", "content", "tags"]);
    expect(db.query(`SELECT type, "notnull", dflt_value FROM pragma_table_info('parax_test_evidence') WHERE name = 'cwd'`).get())
        .toEqual({type: "TEXT", notnull: 1, dflt_value: "'.'"});
    expect(db.query("SELECT name FROM pragma_index_info('idx_evidence_branch_label') ORDER BY seqno").values().flat())
        .toEqual(["project_id", "branch", "cwd", "label"]);
    const tables = db.query<{name: string; columns: number}, []>(`SELECT t.name,
        (SELECT count(*) FROM pragma_table_info(t.name)) AS columns FROM pragma_table_list t
        WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite_%'`).all();
    return Object.fromEntries(tables.map(({name, columns}) => [name, columns]));
}

test("first write creates the 27 v1 tables with 359 columns, 26 foreign keys and private files", () => {
    expect(paraxDbPath(root)).toBe(join(root, "parax.db"));
    expect(projectStateDir(root, "demo")).toBe(join(root, "projects", "demo"));
    const tables = withParaxDb(root, schema);
    expect(tables).toEqual({
        parax_projects: 11, parax_project_members: 7, parax_users: 6, parax_machines: 12, parax_user_configs: 16, parax_local_state: 3,
        parax_agents: 11, parax_agent_models: 11, parax_agent_model_efforts: 8,
        parax_plans: 35, parax_plan_restores: 11, parax_plan_directions: 14, parax_cases: 8, parax_phase_tasks: 21,
        parax_learnings: 14, parax_decisions: 19, parax_reviews: 14, parax_test_plans: 11, parax_test_evidence: 16,
        parax_designs: 15, parax_qa_runs: 18, parax_project_configs: 12, parax_context_checkpoints: 14, parax_assets: 11,
        parax_search_fts: 6, parax_jobs: 20, parax_job_runs: 15,
    });
    expect(Object.values(tables).reduce((sum, n) => sum + n, 0)).toBe(359);
    expect(readdirSync(root)).toEqual(["parax.db"]);
    if (process.platform !== "win32") {
        expect(statSync(root).mode & 0o777).toBe(0o700);
        expect(statSync(paraxDbPath(root)).mode & 0o777).toBe(0o600);
    }
});

test("all path and connection entries reject relative roots before touching disk", () => {
    const relative = "relative";
    for (const run of [
        () => paraxDbPath(relative), () => projectStateDir(relative, "demo"),
        () => withParaxDb(relative, schema), () => withParaxDbReadOnly(relative, schema),
    ]) {
        expect(run).toThrow(/^ParaX state root must be absolute$/);
    }
    expect(() => projectStateDir(root, "../other")).toThrow("Invalid project slug");
});

test("cold reads return null only for missing files and leave the directory untouched", () => {
    expect(withParaxDbReadOnly(root, schema)).toBeNull();
    expect(withProjectRead(root, "demo", () => true)).toBeNull();
    expect(readdirSync(sandbox)).toEqual([]);
    writeFileSync(root, "not a directory");
    expect(() => withParaxDbReadOnly(root, schema)).toThrow(/ENOTDIR/);
});

test("both connections reject an unknown version without changing existing tables", () => {
    mkdirSync(root);
    using db = new Database(paraxDbPath(root));
    db.run("PRAGMA user_version = -1; CREATE TABLE original (value TEXT)");
    for (const open of [withParaxDb, withParaxDbReadOnly]) {
        expect(() => open(root, () => true)).toThrow("Unsupported ParaX database version -1");
    }
    expect(db.query("PRAGMA user_version").get()).toEqual({user_version: -1});
    expect(db.query("SELECT name FROM sqlite_schema").values()).toEqual([["original"]]);
});

test("a failed initial commit rolls back the schema and keeps version zero unreadable", () => {
    const run = Database.prototype.run;
    const hook = spyOn(Database.prototype, "run").mockImplementation(function (this: Database, sql, ...args) {
        if (sql === "COMMIT") {
            throw new Error("commit failed");
        }
        return run.call(this, sql, ...args);
    });
    try {
        expect(() => withParaxDb(root, () => true)).toThrow("commit failed");
    } finally {
        hook.mockRestore();
    }
    using db = new Database(paraxDbPath(root));
    expect(db.query("PRAGMA user_version").get()).toEqual({user_version: 0});
    expect(db.query("SELECT name FROM sqlite_schema").all()).toEqual([]);
    expect(() => withParaxDbReadOnly(root, () => true)).toThrow("Unsupported ParaX database version 0");
});

test("both connections reject a newer database before invoking the callback", () => {
    withParaxDb(root, db => db.run("PRAGMA user_version = 2"));
    for (const open of [withParaxDb, withParaxDbReadOnly]) {
        expect(() => open(root, () => {
            throw new Error("unexpected callback");
        })).toThrow("ParaX database version 2 exceeds supported version 1");
    }
});

test("initialization respects a newer version committed just before the write lock", () => {
    withParaxDb(root, writer => {
        writer.run("PRAGMA user_version = 0");
        const run = Database.prototype.run;
        const hook = spyOn(Database.prototype, "run").mockImplementation(function (this: Database, sql, ...args) {
            if (sql === "BEGIN IMMEDIATE") {
                writer.run("PRAGMA user_version = 2");
            }
            return run.call(this, sql, ...args);
        });
        try {
            expect(() => withParaxDb(root, () => true)).toThrow("ParaX database version 2 exceeds supported version 1");
            expect(writer.query("PRAGMA user_version").get()).toEqual({user_version: 2});
        } finally {
            hook.mockRestore();
        }
    });
});

test("a reader opened before the first WAL page sees later commits in a writable directory", () => {
    withParaxDb(root, db => ensureProject(db, {slug: "first"}));
    expect(readdirSync(root)).toEqual(["parax.db"]);
    const observed = withParaxDbReadOnly(root, reader => {
        expect(reader.query("PRAGMA journal_mode").get()).toEqual({journal_mode: "wal"});
        expect(() => reader.run("DELETE FROM parax_projects")).toThrow(/readonly/);
        const project = withParaxDb(root, writer => ensureProject(writer, {slug: "second"}));
        return findProject(reader, "second")?.id === project.id;
    });
    expect(observed).toBe(true);
});

test("a 0555 directory without a WAL allows read-only queries without sidecars", () => {
    const project = withParaxDb(root, db => ensureProject(db, {slug: "demo"}));
    expect(readdirSync(root)).toEqual(["parax.db"]);
    chmodSync(root, 0o555);
    try {
        expect(withParaxDbReadOnly(root, db => {
            expect(db.query("PRAGMA busy_timeout").get()).toEqual({timeout: 10000});
            expect(db.query("PRAGMA foreign_keys").get()).toEqual({foreign_keys: 1});
            expect(() => db.run("DELETE FROM parax_projects")).toThrow(/readonly/);
            return findProject(db, "demo");
        })).toEqual(project);
        expect(readdirSync(root)).toEqual(["parax.db"]);
    } finally {
        chmodSync(root, 0o700);
    }
});

test("a second connection reads committed WAL pages and ignores uncommitted writes", () => {
    withParaxDb(root, writer => {
        writer.run("PRAGMA wal_autocheckpoint = 0");
        ensureProject(writer, {slug: "first"});
        expect(statSync(`${paraxDbPath(root)}-wal`).size).toBeGreaterThan(0);
        const observed = withParaxDbReadOnly(root, reader => {
            expect(reader.query("PRAGMA busy_timeout").get()).toEqual({timeout: 10000});
            expect(reader.query("PRAGMA foreign_keys").get()).toEqual({foreign_keys: 1});
            const first = findProject(reader, "first")?.slug;
            const pending = withTransaction(writer, () => {
                ensureProject(writer, {slug: "second"});
                return findProject(reader, "second");
            });
            return {first, pending, committed: findProject(reader, "second")?.slug};
        });
        expect(observed).toEqual({first: "first", pending: null, committed: "second"});
    });
});

test("five processes race the first write and retain all five projects and one identity", async () => {
    const code = `
        import {withParaxDb, ensureProject} from "./lib/db";
        console.log("ready");
        await Bun.stdin.text();
        withParaxDb(process.env.DB_ROOT, db => ensureProject(db, {slug: process.env.DB_SLUG}));
    `;
    const slugs = ["one", "two", "three", "four", "five"];
    const children = slugs.map(slug => Bun.spawn([process.execPath, "-e", code], {
        cwd: join(import.meta.dir, ".."),
        env: {...process.env, DB_ROOT: root, DB_SLUG: slug},
        stdin: "pipe", stdout: "pipe", stderr: "inherit",
    }));
    await Promise.all(children.map(child => child.stdout.getReader().read()));
    for (const child of children) {
        child.stdin.end();
    }
    expect(await Promise.all(children.map(child => child.exited))).toEqual([0, 0, 0, 0, 0]);
    const saved = withParaxDbReadOnly(root, db => ({
        users: db.query("SELECT count(*) FROM parax_users").values(),
        machines: db.query("SELECT count(*) FROM parax_machines").values(),
        projects: db.query("SELECT slug FROM parax_projects ORDER BY slug").values().flat(),
    }));
    expect(saved).toEqual({users: [[1]], machines: [[1]], projects: slugs.sort()});
});

test("callbacks close their connections on return and error without replaying v1 DDL", () => {
    let connection: Database;
    withParaxDb(root, db => {
        connection = db;
        db.run("DROP INDEX idx_projects_git_remote");
    });
    expect(() => connection.query("SELECT 1")).toThrow(/closed/i);
    expect(withParaxDb(root, db => db.query("SELECT name FROM sqlite_schema WHERE name = 'idx_projects_git_remote'").get())).toBeNull();
    expect(() => withParaxDbReadOnly(root, db => {
        connection = db;
        throw new Error("query failed");
    })).toThrow("query failed");
    expect(() => connection.query("SELECT 1")).toThrow(/closed/i);
});

test("nested commits and caught savepoint errors leave the outer transaction usable", () => {
    withParaxDb(root, db => {
        db.run("CREATE TEMP TABLE events(value TEXT)");
        expect(withTransaction(db, () => {
            db.run("INSERT INTO events VALUES ('outer')");
            expect(() => withTransaction(db, () => {
                db.run("INSERT INTO events VALUES ('discard')");
                throw new Error("inner failure");
            })).toThrow("inner failure");
            return withTransaction(db, () => db.run("INSERT INTO events VALUES ('inner')").changes);
        })).toBe(1);
        expect(db.query("SELECT * FROM events").values()).toEqual([["outer"], ["inner"]]);
        expect(() => withTransaction(db, () => {
            db.run("DELETE FROM events");
            withTransaction(db, () => {
                throw new Error("uncaught failure");
            });
        })).toThrow("uncaught failure");
        expect(db.query("SELECT * FROM events").values()).toEqual([["outer"], ["inner"]]);
        expect(db.inTransaction).toBe(false);
    });
});

test("audit fields preserve creation data and local identity survives reopening", () => {
    const now = utcNow();
    expect(now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
    expect(newId()).toMatch(uuid);
    const fields = newAuditFields("alice", now);
    expect(fields).toEqual({id: expect.stringMatching(uuid), created_by: "alice", created_at: now,
        updated_by: "alice", updated_at: now});
    const identity = withParaxDb(root, ensureLocalIdentity);
    expect(identity.userId).toMatch(uuid);
    expect(identity.machineId).toMatch(uuid);
    withParaxDb(root, db => {
        expect(ensureLocalIdentity(db)).toEqual(identity);
        expect(db.query("SELECT state_key, state_value FROM parax_local_state ORDER BY state_key").values()).toEqual([
            ["current_machine_id", identity.machineId], ["current_user_id", identity.userId],
        ]);
        expect(db.query("SELECT id FROM parax_users").values()).toEqual([[identity.userId]]);
        expect(db.query("SELECT id, user_id FROM parax_machines").values()).toEqual([[identity.machineId, identity.userId]]);
    });
});

test("local identity uses the runtime package version and falls back when the package is missing", () => {
    cpSync(join(import.meta.dir, "../lib/db"), join(sandbox, "lib/db"), {recursive: true});
    cpSync(join(import.meta.dir, "../lib/git-repo.ts"), join(sandbox, "lib/git-repo.ts"));
    const code = `
        import {ensureLocalIdentity, withParaxDb} from "./lib/db";
        withParaxDb(process.env.DB_ROOT, ensureLocalIdentity);
    `;
    /**
     * 验证缺少 USER 时登记的用户名和版本
     * @param username 备用环境变量 USERNAME 的值
     * @param version 预期设备版本
     */
    function checkIdentity(username: string, version: string) {
        const state = join(root, username || "local");
        const child = Bun.spawnSync([process.execPath, "-e", code], {
            cwd: sandbox, env: {...process.env, DB_ROOT: state, USER: "", USERNAME: username}, stderr: "inherit",
        });
        expect(child.exitCode).toBe(0);
        expect(withParaxDbReadOnly(state, db => db.query(`SELECT username, parax_version FROM parax_users u
            JOIN parax_machines m ON m.user_id = u.id`).values())).toEqual([[username || "local", version]]);
    }
    checkIdentity("", "unknown");
    writeFileSync(join(sandbox, "package.json"), JSON.stringify({version: "2.3.4"}));
    checkIdentity("alice", "2.3.4");
});

test("project registration rejects invalid slugs before claiming a remote", () => {
    withParaxDb(root, db => {
        const gitRemote = "https://example.org/Acme/App.git";
        for (const slug of ["../other", "a/b", "", "..", "a b"]) {
            expect(() => ensureProject(db, {slug, gitRemote})).toThrow("Invalid project slug");
        }
        expect(db.query("SELECT slug FROM parax_projects").values()).toEqual([]);
        expect(ensureProject(db, {slug: "app", gitRemote}).git_remote).toBe("example.org/Acme/App");
    });
});

test("a normalized SSH remote keeps its port and cannot be claimed by another project", () => {
    const gitRemote = "ssh://git@example.org:2222/Acme/App.git";
    const normalized = normalizeGitRemote(gitRemote);
    expect(normalized).toBe("example.org:2222/Acme/App");
    expect(normalizeGitRemote(normalized)).toBe(normalized);
    withParaxDb(root, db => {
        ensureProject(db, {slug: "app", gitRemote});
        expect(() => ensureProject(db, {slug: "other", gitRemote: normalized})).toThrow(/another project/);
        expect(findProject(db, "other")).toBeNull();
    });
});

test("a project write looks up the local identity once for both new and existing projects", () => {
    const queries = spyOn(Database.prototype, "query");
    try {
        const slug = "app";
        for (let write = 0; write < 2; write++) {
            queries.mockClear();
            const user = withProjectWrite(root, slug, (_db, _id, userId) => userId);
            expect(queries.mock.calls.filter(([sql]) => sql.includes("FROM parax_local_state WHERE state_key"))).toHaveLength(1);
            expect(withParaxDbReadOnly(root, db => findProject(db, slug)?.created_by)).toBe(user);
        }
    } finally {
        queries.mockRestore();
    }
});

test("project writes register the full remote only when creating a project", () => {
    const gitRemote = "ssh://git@HOST-A.example:2222/group/org/app.git";
    const created = withProjectWrite(root, "org-app", db => findProject(db, "org-app"), gitRemote);
    expect(created).toMatchObject({git_remote: "host-a.example:2222/group/org/app"});
    const unbound = withParaxDb(root, db => ensureProject(db, {slug: "manual"}));
    expect(withProjectWrite(root, "manual", db => findProject(db, "manual"), gitRemote)).toEqual(unbound);
});

test("project identity is stable and remote ownership includes both primary and mirror URLs", () => {
    expect(normalizeGitRemote("git@example.org:2026/App.git")).toBe(normalizeGitRemote("https://example.org/2026/App.git"));
    for (const url of ["git@EXAMPLE.org:Acme/App.git", "git@example.org:/Acme/App.git", "example.org:/Acme/App.git", "ssh://git@Example.org/Acme/App", " https://example.org/Acme/App.git/ "]) {
        expect(normalizeGitRemote(url)).toBe("example.org/Acme/App");
    }
    withParaxDb(root, db => {
        expect(findProject(db, "app")).toBeNull();
        const app = ensureProject(db, {slug: "app"});
        const linked = ensureProject(db, {slug: "app", gitRemote: "git@EXAMPLE.org:Acme/App.git", mirrorRemotes: ["https://mirror.org/App.git"]});
        expect(linked.id).toBe(app.id);
        expect(linked.git_remote).toBe("example.org/Acme/App");
        expect(linked.mirror_remotes_json).toBe('["mirror.org/App"]');
        expect(ensureProject(db, {slug: "app"})).toEqual(linked);
        expect(findProject(db, "app")).toEqual(linked);
        expect(() => ensureProject(db, {slug: "other", gitRemote: "git@mirror.org:App"})).toThrow(/another project/);
        expect(() => ensureProject(db, {slug: "other", mirrorRemotes: ["https://example.org/Acme/App"]})).toThrow(/another project/);
        expect(findProject(db, "other")).toBeNull();
    });
});

test("project registration reports the first conflicting mirror in one ownership query", () => {
    withParaxDb(root, db => {
        ensureProject(db, {slug: "app", gitRemote: "example.org/App", mirrorRemotes: ["mirror.org/App"]});
        const query = db.query.bind(db);
        const checks: Statement[] = [];
        db.query = <Row, Params extends SQLQueryBindings | SQLQueryBindings[]>(sql: string) => {
            const statement = query<Row, Params>(sql);
            if (sql.includes("mirror_remotes_json")) {
                spyOn(statement, "get");
                checks.push(statement);
            }
            return statement;
        };
        expect(() => ensureProject(db, {
            slug: "other", gitRemote: "example.org/Other",
            mirrorRemotes: ["mirror.org/Other", "git@MIRROR.org:App.git", "example.org/App"],
        })).toThrow(/^Git remote belongs to another project: mirror\.org\/App$/);
        expect(checks).toHaveLength(1);
        expect(checks[0]!.get).toHaveBeenCalledTimes(1);
    });
});

test("formal plan references preserve both segments on POSIX and Windows and reject paths", () => {
    const slug = "Org.repo-1";
    const planKey = "alice--test-plan-20260301-102030.md";
    const ref = formatPlanRef(slug, planKey);
    expect(ref).toBe(`parax-plan://${slug}/${planKey}`);
    expect(parsePlanRef(ref)).toEqual({slug, planKey});
    for (const path of [posix, win32]) {
        expect(path.isAbsolute(ref)).toBe(false);
        expect(path.basename(ref)).toBe(planKey);
        expect(path.basename(path.dirname(ref))).toBe(slug);
    }
    for (const invalid of ["/tmp/plan.md", "C:\\tmp\\plan.md", "\\\\host\\share\\plan", "plan.md", `${ref}/more`, `${ref}?x`]) {
        expect(() => parsePlanRef(invalid)).toThrow(/Invalid/);
    }
    for (const segment of ["", ".", "..", "/tmp", "a/b", "a\\b", "C:", "%2f", "a b"]) {
        expect(() => formatPlanRef(segment, planKey)).toThrow(/Invalid/);
        expect(() => formatPlanRef(slug, segment)).toThrow(/Invalid/);
    }
});

// 项目产物写入时共用的审计列和项目主键
const COMMON = "id, created_by, created_at, updated_by, updated_at, project_id";
const VALUES = "?, 'user', 'now', 'user', 'now', ?";
const INSERT_CASE = `INSERT INTO parax_cases (${COMMON}, plan_id, content) VALUES (${VALUES}, 'plan', 'case')`;

test("project lookup excludes global tables, membership, FTS and arbitrary SQL identifiers", () => {
    withParaxDb(root, db => {
        for (const table of ["parax_projects", "parax_project_members", "parax_local_state", "parax_search_fts", "parax_jobs", "parax_job_runs", "parax_cases WHERE 1=1"]) {
            expect(() => findProjectRowById(db, table, "project", "a")).toThrow(/Invalid project table/);
        }
    });
});

test("unique indexes, task order, design targets, QA flags and connection foreign keys reject invalid writes", () => {
    withParaxDb(root, db => {
        const {id} = ensureProject(db, {slug: "demo"});
        const task = db.query(`INSERT INTO parax_phase_tasks (${COMMON}, run_id, record_kind, task_order, phase, plan_id, branch, commit_sha)
            VALUES (${VALUES}, 'run', ?, ?, 'plan-review', 'plan', 'main', 'commit')`);
        expect(() => task.run("a", id, "task", 0)).toThrow(/CHECK/);
        expect(() => task.run("b", id, "empty-run", 1)).toThrow(/CHECK/);
        task.run("c", id, "task", 1);
        expect(() => task.run("d", id, "task", 1)).toThrow(/UNIQUE/);
        const design = db.query(`INSERT INTO parax_designs (${COMMON}, kind, run_key, domain) VALUES (${VALUES}, ?, ?, ?)`);
        design.run("a", id, "taste", null, null);
        expect(() => design.run("b", id, "taste", null, null)).toThrow(/UNIQUE/);
        expect(() => design.run("c", id, "approval", null, null)).toThrow(/CHECK/);
        expect(() => design.run("d", id, "audit", "run", null)).toThrow(/CHECK/);
        design.run("e", id, "audit", "run", "one");
        design.run("f", id, "audit", "run", "two");
        expect(() => design.run("g", id, "audit", "run", "one")).toThrow(/UNIQUE/);
        const qa = db.query(`INSERT INTO parax_qa_runs (${COMMON}, owner, commit_sha, source_dirty) VALUES (${VALUES}, 'qa', ?, ?)`);
        expect(() => qa.run("a", id, "commit", 2)).toThrow(/CHECK/);
        expect(() => qa.run("b", id, null, 0)).toThrow(/NOT NULL/);
        qa.run("c", id, "commit", 0);
        const run = db.query<Pick<QaRunRow, "state" | "report">, []>("SELECT state, report FROM parax_qa_runs").get();
        expect(run).toEqual({state: "open", report: null});
        expect(() => db.run(INSERT_CASE, ["a", "missing"])).toThrow(/FOREIGN KEY/);
    });
});

test("user settings have concrete defaults and require an array and a positive concurrency limit", () => {
    withParaxDb(root, db => {
        const {userId} = ensureLocalIdentity(db);
        db.run(`INSERT INTO parax_user_configs (id, created_by, created_at, updated_by, updated_at, user_id)
            VALUES ('cfg', ?1, 'now', ?1, 'now', ?1)`, [userId]);
        expect(db.query(`SELECT routing_declined, branch_naming_default, update_check, api_recovery_enabled,
            external_reviews, skip_eng_review, careful_patterns, explicit_keys_json, max_concurrency, monitor_enabled FROM parax_user_configs`)
            .values()).toEqual([[0, "ask", 1, 1, "enabled", 0, "", "[]", 4, 0]]);
        expect(() => db.run("UPDATE parax_user_configs SET explicit_keys_json = '{}'")).toThrow(/CHECK/);
        expect(() => db.run("UPDATE parax_user_configs SET max_concurrency = 0")).toThrow(/CHECK/);
        expect(() => db.run("UPDATE parax_user_configs SET routing_declined = NULL")).toThrow(/NOT NULL/);
    });
});

test("only new projects enroll the initiating user and the first main path fills a missing path once", () => {
    const slug = "demo";
    const project = withParaxDb(root, db => ensureProject(db, {slug, gitRemote: "example.org/demo", localPath: null}));
    expect(withParaxDbReadOnly(root, db => findProject(db, slug)?.local_path)).toBeNull();
    withParaxDb(root, db => {
        const {userId} = ensureLocalIdentity(db);
        expect(db.query("SELECT project_id, user_id FROM parax_project_members").values()).toEqual([[project.id, userId]]);
        db.run("DELETE FROM parax_project_members WHERE project_id = ?", [project.id]);
        expect(ensureProject(db, {slug})).toEqual(project);
        for (const localPath of ["", "   ", "relative"]) {
            expect(() => ensureProject(db, {slug, localPath})).toThrow("Project local path must be absolute");
        }
        const localPath = join(sandbox, "repo");
        const filled = ensureProject(db, {slug, localPath});
        expect(filled.local_path).toBe(localPath);
        expect(filled.git_remote).toBe(project.git_remote);
        expect(ensureProject(db, {slug, localPath: join(sandbox, "other")})).toEqual(filled);
        expect(db.query("SELECT * FROM parax_project_members").all()).toEqual([]);
        expect(() => ensureProject(db, {slug: "duplicate", localPath})).toThrow(/UNIQUE/);
        expect(ensureProject(db, {slug: "new", localPath: sandbox}).local_path).toBe(sandbox);
    });
});

test("a failed planning write rolls back the local identity, project and membership together", () => {
    expect(() => withProjectWrite(root, "demo", (db, projectId, userId) => {
        expect(db.query("SELECT project_id, user_id FROM parax_project_members").values()).toEqual([[projectId, userId]]);
        throw new Error("cancel");
    })).toThrow("cancel");
    expect(withProjectRead(root, "demo", () => true)).toBeNull();
    expect(withParaxDbReadOnly(root, db => db.query(`SELECT (SELECT count(*) FROM parax_local_state),
        (SELECT count(*) FROM parax_projects), (SELECT count(*) FROM parax_project_members)`).values())).toEqual([[0, 0, 0]]);
});

test("a direction can be archived twice under the same project, day and feature", () => {
    withParaxDb(root, db => {
        const {id} = ensureProject(db, {slug: "demo"});
        const insert = db.query(`INSERT INTO parax_plan_directions (${COMMON}, feature_name, feature_slug, mode,
            branch, direction_date, content) VALUES (${VALUES}, 'App', 'app', 'SCOPE_EXPANSION', 'main', '2026-10-10', 'scope')`);
        for (const key of ["a", "b"]) {
            insert.run(key, id);
            expect(() => insert.run("duplicate", id)).toThrow(/UNIQUE/);
            db.run("UPDATE parax_plan_directions SET status = 'archived', archived_at = ? WHERE project_id = ? AND id = ?",
                [utcNow(), id, key]);
        }
        expect(db.query("SELECT id FROM parax_plan_directions WHERE project_id = ? AND status = 'archived' ORDER BY id")
            .values(id)).toEqual([["a"], ["b"]]);
    });
});

test("CASE uniqueness, row lookup and FTS replacement and deletion stay inside one project", () => {
    withParaxDb(root, db => {
        const first = ensureProject(db, {slug: "first"}).id;
        const second = ensureProject(db, {slug: "second"}).id;
        db.run(INSERT_CASE, ["a", first]);
        expect(() => db.run(INSERT_CASE, ["b", first])).toThrow(/UNIQUE/);
        db.run(INSERT_CASE, ["b", second]);
        expect(findProjectRowById(db, "parax_cases", second, "a")).toBeNull();
        const row = {project_id: first, source_table: "parax_cases", source_id: "a", title: "Case", content: "original", tags: "bdd"};
        refreshFts(db, row);
        refreshFts(db, {...row, project_id: second});
        refreshFts(db, {...row, source_table: "parax_plans"});
        refreshFts(db, {...row, content: "updated"});
        const matches = db.query("SELECT source_table FROM parax_search_fts WHERE project_id = ? AND parax_search_fts MATCH ?");
        expect(matches.values(first, "original")).toEqual([["parax_plans"]]);
        expect(matches.values(first, "updated")).toEqual([["parax_cases"]]);
        expect(() => withTransaction(db, () => {
            db.run("DELETE FROM parax_cases WHERE project_id = ? AND id = ?", [first, "a"]);
            deleteFts(db, first, "parax_cases", "a");
            expect(matches.values(first, "updated")).toEqual([]);
            throw new Error("cancel");
        })).toThrow("cancel");
        expect(findProjectRowById<{plan_id: string}>(db, "parax_cases", first, "a")?.plan_id).toBe("plan");
        expect(matches.values(first, "updated")).toEqual([["parax_cases"]]);
        deleteFts(db, first, "parax_cases", "a");
        expect(matches.values(first, "updated")).toEqual([]);
        expect(matches.values(first, "original")).toEqual([["parax_plans"]]);
        expect(matches.values(second, "original")).toEqual([["parax_cases"]]);
    });
});

test("shared fixtures isolate plans, cases and branch reviews with identical keys", () => {
    const a = projectStateDir(root, "a");
    const b = projectStateDir(root, "b");
    const key = "tester--main-plan-20261010-000000.md";
    expect(projectRows(a, "SELECT id FROM parax_plans")).toEqual([]);
    expect(readdirSync(sandbox)).toEqual([]);
    const first = seedPlan(a, key, "# Plan: First\n");
    const second = seedPlan(b, key, "# Plan: Second\n");
    seedPlan(a, key, "# Plan: Revised\n");
    expect(planBody(a, first)).toBe("# Plan: Revised\n");
    expect(planBody(b, second)).toBe("# Plan: Second\n");
    const next = seedPlan(a, "tester--main-plan-20261010-000001.md", `# Plan: Next\n\nSupersedes: ${key}\n`);
    expect(planBody(a, next)).toBe(`# Plan: Next\n\nSupersedes: ${key}\n`);
    seedCase(a, first, "old");
    seedCase(b, second, "other");
    seedCase(a, first, "new");
    expect(projectRows(a, "SELECT c.content, p.title FROM parax_cases c JOIN parax_plans p ON p.id = c.plan_id"))
        .toEqual([{content: "new", title: "Revised"}]);
    projectRows(a, "UPDATE parax_cases SET content = ? WHERE content = ? OR content = ?", "edited", "new", "other");
    expect(projectRows(a, "SELECT content FROM parax_cases")).toEqual([{content: "edited"}]);
    projectRows(a, "DELETE FROM parax_cases");
    expect(projectRows(a, "SELECT content FROM parax_cases")).toEqual([]);
    expect(projectRows(b, "SELECT content FROM parax_cases")).toEqual([{content: "other"}]);
    seedReviews(a, "main", ["old"]);
    seedReviews(b, "main", ["other"]);
    seedReviews(a, "main", ["new", "{}"]);
    expect(reviewDetails(a)).toBe("new\n{}\n");
    expect(reviewDetails(b)).toBe("other\n");
});

test("planning reads one snapshot and a foreign plan id cannot update the body or create an index entry", () => {
    const key = "tester--main-plan-20261010-000000.md";
    const first = projectStateDir(root, "first");
    const ref = seedPlan(first, key, "# Plan: Original\n");
    const id = withProjectRead(root, "first", (db, projectId, userId) => {
        const row = planRow(db, projectId, key);
        expect(row.created_by).toBe(userId);
        seedPlan(first, key, "# Plan: Revised\n");
        expect(planRow(db, projectId, key).title).toBe("Original");
        return row.id;
    });
    expect(id).toBeString();
    withProjectWrite(root, "second", (db, projectId, userId) => {
        const body = "# Plan: Wrong project\n";
        storePlan(db, projectId, userId, {id: id!, key, branch: "main", body, fields: parsePlan(body), supersedesId: null});
        expect(db.query("SELECT source_id FROM parax_search_fts WHERE project_id = ?").all(projectId)).toEqual([]);
        db.run(`INSERT INTO parax_assets (${COMMON}, rel_path, mime_type, size_bytes, owner_table, owner_id)
            VALUES (${VALUES}, 'images/screen.png', 'image/png', 1, 'parax_plans', 'plan')`, ["screen", projectId]);
    });
    expect(planBody(first, ref)).toBe("# Plan: Revised\n");
    expect(mockupPaths(root, "first", ["screen"])).toEqual([join(first, "screen")]);
    expect(mockupPaths(root, "second", ["screen"])).toEqual([join(projectStateDir(root, "second"), "images/screen.png")]);
});

test("a read-only fixture CTE leaves a cold project untouched", () => {
    expect(projectRows(projectStateDir(root, "cold"), "WITH p AS (SELECT id FROM parax_plans) SELECT * FROM p")).toEqual([]);
    expect(readdirSync(sandbox)).toEqual([]);
});

test("quoted sources, nested updates and CTE writes use the fixture project", () => {
    const a = projectStateDir(root, "a");
    const b = projectStateDir(root, "b");
    const key = "tester--main-plan-20261010-000000.md";
    seedCase(a, seedPlan(a, key, "# Plan: A\n"), "first");
    seedCase(b, seedPlan(b, key, "# Plan: B\n"), "other");
    expect(projectRows(a, 'SELECT content FROM "parax_cases"')).toEqual([{content: "first"}]);
    projectRows(a, "UPDATE parax_cases SET content = (SELECT max(content) FROM parax_cases WHERE content <> '')");
    expect(projectRows(a, "SELECT content FROM parax_cases")).toEqual([{content: "first"}]);
    projectRows(a, "WITH x(v) AS (VALUES (?)) UPDATE parax_cases SET content = (SELECT v FROM x)", "new");
    expect(projectRows(a, "SELECT content FROM parax_cases")).toEqual([{content: "new"}]);
    expect(projectRows(b, "SELECT content FROM parax_cases")).toEqual([{content: "other"}]);
});

test("a plan fixture accepts only a restore point in its own project", () => {
    const key = "tester--main-plan-20261010-000000.md";
    const a = projectStateDir(root, "a");
    const b = projectStateDir(root, "b");
    const body = "# Plan: B\n\n<!-- /autoplan restore point: saved -->\n";
    seedPlan(b, key, "# Plan: B\n");
    withProjectWrite(root, "b", (db, id) => {
        db.run(`INSERT INTO parax_plan_restores (${COMMON}, plan_id, branch, commit_sha, captured_at, original_plan)
            VALUES (${VALUES}, ?, 'main', 'commit', 'now', ?)`, ["saved", id, planRow(db, id, key).id, "# Plan: B\n"]);
    });
    expect(() => seedPlan(a, key, body)).toThrow("PLAN: RESTORE_POINT_MISMATCH");
    expect(planBody(b, seedPlan(b, key, body))).toBe(body);
});
