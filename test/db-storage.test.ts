/**
 * @fileoverview 用隔离的 SQLite 文件验证双库初始化、读写隔离与公共操作
 */
import type {Database, SQLQueryBindings, Statement} from "bun:sqlite";
import {afterEach, beforeEach, expect, spyOn, test} from "bun:test";
import {chmodSync, cpSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, posix, win32} from "node:path";
import {
    accountDbPath, deleteFts, ensureLocalIdentity, ensureProject, findActiveById, findProject, formatPlanRef,
    newAuditFields, newId, normalizeGitRemote, parsePlanRef, projectDbPath, refreshFts, softDeleteRow,
    touchAuditFields, utcNow, withAccountDb, withAccountDbReadOnly, withProjectDb, withProjectDbReadOnly,
    withTransaction, type CaseRow, type ProjectRow, type QaRunRow,
} from "../lib/db";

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
    expect(db.query("PRAGMA busy_timeout").get()).toEqual({timeout: 5000});
    expect(db.query("PRAGMA journal_mode").get()).toEqual({journal_mode: "wal"});
    expect(db.query("PRAGMA foreign_keys").get()).toEqual({foreign_keys: 1});
    const tables = db.query<{name: string; columns: number}, []>(`SELECT t.name,
        (SELECT count(*) FROM pragma_table_info(t.name)) AS columns FROM pragma_table_list t
        WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite_%'`).all();
    return Object.fromEntries(tables.map(({name, columns}) => [name, columns]));
}

test("first write creates five account and sixteen project tables with private files", () => {
    expect(accountDbPath(root)).toBe(join(root, "account.db"));
    expect(projectDbPath(root, "demo")).toBe(join(root, "projects", "demo", "index.db"));
    expect(withAccountDb(root, schema)).toEqual({
        parax_projects: 15, parax_users: 12, parax_machines: 17, parax_user_configs: 18, parax_sync_state: 3,
    });
    expect(withProjectDb(root, "demo", schema)).toEqual({
        parax_plans: 40, parax_plan_restores: 16, parax_plan_directions: 19, parax_cases: 13, parax_phase_tasks: 26,
        parax_learnings: 19, parax_decisions: 24, parax_reviews: 19, parax_test_plans: 17, parax_test_evidence: 20,
        parax_designs: 20, parax_qa_runs: 23, parax_project_configs: 17, parax_checkpoints: 18, parax_assets: 18,
        parax_search_fts: 5,
    });
    if (process.platform !== "win32") {
        for (const file of [accountDbPath(root), projectDbPath(root, "demo")]) {
            expect(statSync(dirname(file)).mode & 0o777).toBe(0o700);
            expect(statSync(file).mode & 0o777).toBe(0o600);
        }
    }
});

test("all path and connection entries reject relative roots before touching disk", () => {
    const relative = "relative";
    for (const run of [
        () => accountDbPath(relative), () => projectDbPath(relative, "demo"),
        () => withAccountDb(relative, schema), () => withAccountDbReadOnly(relative, schema),
        () => withProjectDb(relative, "demo", schema), () => withProjectDbReadOnly(relative, "demo", schema),
    ]) {
        expect(run).toThrow(/^ParaX state root must be absolute$/);
    }
    expect(() => projectDbPath(root, "../other")).toThrow("Invalid project slug");
});

test("cold reads return null only for missing files and leave the directory untouched", () => {
    expect(withAccountDbReadOnly(root, schema)).toBeNull();
    expect(withProjectDbReadOnly(root, "demo", schema)).toBeNull();
    expect(readdirSync(sandbox)).toEqual([]);
    writeFileSync(root, "not a directory");
    expect(() => withAccountDbReadOnly(root, schema)).toThrow(/ENOTDIR/);
});

test("read-only connections create no sidecars in writable or 0555 directories", () => {
    const project = withAccountDb(root, db => ensureProject(db, {slug: "demo"}));
    /**
     * 验证指定目录权限下的只读连接
     * @param mode 状态目录权限
     */
    function checkMode(mode: number) {
        chmodSync(root, mode);
        try {
            expect(withAccountDbReadOnly(root, db => {
                expect(db.query("PRAGMA busy_timeout").get()).toEqual({timeout: 5000});
                expect(db.query("PRAGMA foreign_keys").get()).toEqual({foreign_keys: 1});
                expect(() => db.run("DELETE FROM parax_projects")).toThrow(/readonly/);
                return findProject(db, "demo");
            })).toEqual(project);
            expect(readdirSync(root)).toEqual(["account.db"]);
        } finally {
            chmodSync(root, 0o700);
        }
    }
    checkMode(0o700);
    checkMode(0o555);
});

test("a second connection reads committed WAL pages and ignores uncommitted writes", () => {
    withAccountDb(root, writer => {
        writer.run("PRAGMA wal_autocheckpoint = 0");
        ensureProject(writer, {slug: "first"});
        expect(statSync(`${accountDbPath(root)}-wal`).size).toBeGreaterThan(0);
        const observed = withAccountDbReadOnly(root, reader => {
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
        import {withAccountDb, ensureProject} from "./lib/db";
        console.log("ready");
        await Bun.stdin.text();
        withAccountDb(process.env.DB_ROOT, db => ensureProject(db, {slug: process.env.DB_SLUG}));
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
    const saved = withAccountDbReadOnly(root, db => ({
        users: db.query("SELECT count(*) FROM parax_users").values(),
        machines: db.query("SELECT count(*) FROM parax_machines").values(),
        projects: db.query("SELECT slug FROM parax_projects ORDER BY slug").values().flat(),
    }));
    expect(saved).toEqual({users: [[1]], machines: [[1]], projects: slugs.sort()});
});

test("callbacks close their connections on return and error without replaying version one DDL", () => {
    let connection: Database;
    withAccountDb(root, db => {
        connection = db;
        db.run("DROP INDEX idx_projects_git_remote");
    });
    expect(() => connection.query("SELECT 1")).toThrow(/closed/i);
    expect(withAccountDb(root, db => db.query("SELECT name FROM sqlite_schema WHERE name = 'idx_projects_git_remote'").get())).toBeNull();
    expect(() => withAccountDbReadOnly(root, db => {
        connection = db;
        throw new Error("query failed");
    })).toThrow("query failed");
    expect(() => connection.query("SELECT 1")).toThrow(/closed/i);
});

test("nested commits and caught savepoint errors leave the outer transaction usable", () => {
    withAccountDb(root, db => {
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
        updated_by: "alice", updated_at: now, deleted_by: null, deleted_at: null});
    expect(touchAuditFields("bob", now)).toEqual({updated_by: "bob", updated_at: now});
    const identity = withAccountDb(root, ensureLocalIdentity);
    expect(identity.userId).toMatch(uuid);
    expect(identity.machineId).toMatch(uuid);
    withAccountDb(root, db => {
        expect(ensureLocalIdentity(db)).toEqual(identity);
        expect(db.query("SELECT state_key, state_value FROM parax_sync_state ORDER BY state_key").values()).toEqual([
            ["current_machine_id", identity.machineId], ["current_user_id", identity.userId],
        ]);
        expect(db.query("SELECT id, machine_id FROM parax_users").values()).toEqual([[identity.userId, identity.machineId]]);
        expect(db.query("SELECT id, user_id, agents_json FROM parax_machines").values()).toEqual([[identity.machineId, identity.userId, "[]"]]);
    });
});

test("local identity uses fallback names in a runtime without VERSION", () => {
    cpSync(join(import.meta.dir, "../lib/db"), join(sandbox, "lib/db"), {recursive: true});
    const code = `
        import {ensureLocalIdentity, withAccountDb} from "./lib/db";
        withAccountDb(process.env.DB_ROOT, ensureLocalIdentity);
    `;
    /**
     * 验证缺少 USER 时登记的用户名和版本
     * @param username 备用环境变量 USERNAME 的值
     */
    function checkIdentity(username: string) {
        const state = join(root, username || "local");
        const child = Bun.spawnSync([process.execPath, "-e", code], {
            cwd: sandbox, env: {...process.env, DB_ROOT: state, USER: "", USERNAME: username}, stderr: "inherit",
        });
        expect(child.exitCode).toBe(0);
        expect(withAccountDbReadOnly(state, db => db.query(`SELECT username, parax_version FROM parax_users u
            JOIN parax_machines m ON m.user_id = u.id`).values())).toEqual([[username || "local", "unknown"]]);
    }
    checkIdentity("alice");
    checkIdentity("");
});

test("project registration rejects invalid slugs before claiming a remote", () => {
    withAccountDb(root, db => {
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
    withAccountDb(root, db => {
        ensureProject(db, {slug: "app", gitRemote});
        expect(() => ensureProject(db, {slug: "other", gitRemote: normalized})).toThrow(/another project/);
        expect(findProject(db, "other")).toBeNull();
    });
});

test("project identity is stable and remote ownership includes both primary and mirror URLs", () => {
    expect(normalizeGitRemote("git@example.org:2026/App.git")).toBe(normalizeGitRemote("https://example.org/2026/App.git"));
    for (const url of ["git@EXAMPLE.org:Acme/App.git", "git@example.org:/Acme/App.git", "example.org:/Acme/App.git", "ssh://git@Example.org/Acme/App", " https://example.org/Acme/App.git/ "]) {
        expect(normalizeGitRemote(url)).toBe("example.org/Acme/App");
    }
    withAccountDb(root, db => {
        expect(findProject(db, "app")).toBeNull();
        const app = ensureProject(db, {slug: "app"});
        const linked = ensureProject(db, {slug: "app", gitRemote: "git@EXAMPLE.org:Acme/App.git", mirrorRemotes: ["https://mirror.org/App.git"]});
        expect(linked.id).toBe(app.id);
        expect(linked.git_remote).toBe("example.org/Acme/App");
        expect(linked.mirror_remotes_json).toBe('["mirror.org/App"]');
        expect(ensureProject(db, {slug: "app"})).toEqual(linked);
        expect(findActiveById<ProjectRow>(db, "parax_projects", app.id)).toEqual(linked);
        expect(() => ensureProject(db, {slug: "other", gitRemote: "git@mirror.org:App"})).toThrow(/another project/);
        expect(() => ensureProject(db, {slug: "other", mirrorRemotes: ["https://example.org/Acme/App"]})).toThrow(/another project/);
        expect(findProject(db, "other")).toBeNull();
        db.run("UPDATE parax_projects SET deleted_at = ? WHERE id = ?", [utcNow(), app.id]);
        expect(findProject(db, "app")).toBeNull();
        expect(ensureProject(db, {slug: "app", gitRemote: linked.git_remote}).id).not.toBe(app.id);
    });
});

test("project registration reports the first conflicting mirror in one ownership query", () => {
    withAccountDb(root, db => {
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

const COMMON = "id, created_by, created_at, updated_by, updated_at, machine_id, project_id";
const VALUES = "?, 'user', 'now', 'user', 'now', 'machine', 'project'";
const INSERT_CASE = `INSERT INTO parax_cases (${COMMON}, plan_id, content) VALUES (${VALUES}, 'plan', 'case')`;

test("business lookups reject KV, search and arbitrary SQL identifiers", () => {
    withProjectDb(root, "demo", db => {
        for (const table of ["parax_sync_state", "parax_local_kv", "search_fts", "parax_search_fts", "parax_cases WHERE 1=1"]) {
            expect(() => findActiveById(db, table, "a")).toThrow(/Invalid business table/);
            expect(() => softDeleteRow(db, table, "a", "user")).toThrow(/Invalid soft delete table/);
        }
        expect(() => softDeleteRow(db, "parax_test_evidence", "a", "user")).toThrow(/Invalid soft delete table/);
    });
});

test("FTS replacement and soft deletion commit and roll back with the source row", () => {
    withProjectDb(root, "demo", db => {
        const row = {source_table: "parax_cases", source_id: "a", title: "Case", content: "original", tags: "bdd"};
        withTransaction(db, () => {
            db.run(INSERT_CASE, ["a"]);
            refreshFts(db, row);
        });
        refreshFts(db, {...row, content: "updated"});
        refreshFts(db, {...row, source_table: "parax_plans"});
        const matches = db.query("SELECT source_table FROM parax_search_fts WHERE parax_search_fts MATCH ?");
        expect(matches.values("original")).toEqual([["parax_plans"]]);
        expect(matches.values("updated")).toEqual([["parax_cases"]]);
        expect(() => withTransaction(db, () => {
            softDeleteRow(db, "parax_cases", "a", "bob");
            expect(matches.values("updated")).toEqual([]);
            throw new Error("cancel");
        })).toThrow("cancel");
        expect(findActiveById<CaseRow>(db, "parax_cases", "a")?.plan_id).toBe("plan");
        expect(matches.values("updated")).toEqual([["parax_cases"]]);
        softDeleteRow(db, "parax_cases", "a", "bob", "parax_cases");
        expect(findActiveById(db, "parax_cases", "a")).toBeNull();
        expect(db.query("SELECT deleted_by, updated_by, deleted_at = updated_at FROM parax_cases").values()).toEqual([["bob", "bob", 1]]);
        expect(matches.values("updated")).toEqual([]);
        expect(matches.values("original")).toEqual([["parax_plans"]]);
        deleteFts(db, "parax_plans", "a");
        expect(matches.values("original")).toEqual([]);
        db.run(INSERT_CASE, ["b"]);
        db.run("DROP TABLE parax_search_fts");
        expect(() => softDeleteRow(db, "parax_cases", "b", "bob")).toThrow(/no such table/);
        expect(findActiveById<CaseRow>(db, "parax_cases", "b")?.deleted_at).toBeNull();
    });
});

test("unique indexes, task order, design targets, QA flags and connection foreign keys reject invalid writes", () => {
    withProjectDb(root, "demo", db => {
        db.run(INSERT_CASE, ["a"]);
        expect(() => db.run(INSERT_CASE, ["b"])).toThrow(/UNIQUE/);
        const task = db.query(`INSERT INTO parax_phase_tasks (${COMMON}, run_id, record_kind, task_order, phase, plan_id, branch, commit_sha)
            VALUES (${VALUES}, 'run', ?, ?, 'plan-review', 'plan', 'main', 'commit')`);
        expect(() => task.run("a", "task", 0)).toThrow(/CHECK/);
        expect(() => task.run("b", "empty-run", 1)).toThrow(/CHECK/);
        task.run("c", "task", 1);
        expect(() => task.run("d", "task", 1)).toThrow(/UNIQUE/);
        const design = db.query(`INSERT INTO parax_designs (${COMMON}, kind, run_key, domain) VALUES (${VALUES}, ?, ?, ?)`);
        design.run("a", "taste", null, null);
        expect(() => design.run("b", "taste", null, null)).toThrow(/UNIQUE/);
        expect(() => design.run("c", "approval", null, null)).toThrow(/CHECK/);
        expect(() => design.run("d", "audit", "run", null)).toThrow(/CHECK/);
        design.run("e", "audit", "run", "one");
        design.run("f", "audit", "run", "two");
        expect(() => design.run("g", "audit", "run", "one")).toThrow(/UNIQUE/);
        const qa = db.query(`INSERT INTO parax_qa_runs (${COMMON}, owner, commit_sha, source_dirty) VALUES (${VALUES}, 'qa', ?, ?)`);
        expect(() => qa.run("a", "commit", 2)).toThrow(/CHECK/);
        expect(() => qa.run("b", null, 0)).toThrow(/NOT NULL/);
        qa.run("c", "commit", 0);
        const run = db.query<Pick<QaRunRow, "state" | "report">, []>("SELECT state, report FROM parax_qa_runs").get();
        expect(run).toEqual({state: "open", report: null});
        db.run("CREATE TEMP TABLE parent (id INTEGER PRIMARY KEY); CREATE TEMP TABLE child (id INTEGER REFERENCES parent(id))");
        expect(() => db.run("INSERT INTO child VALUES (1)")).toThrow(/FOREIGN KEY/);
    });
});
