/**
 * @fileoverview 验证单库增量升级、跨家复核路由与用户并发设置
 */
import {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readdirSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readExternalRoutes, resolveExternalRoute, setExternalRoute} from "../lib/agents/routes";
import {readMaxConcurrency, setMaxConcurrency} from "../lib/config/settings";
import {
    ensureLocalIdentity, ensureProject, paraxDbPath, PARAX_DDL, PARAX_V3_DDL, PARAX_V4_DDL, withParaxDb, withTransaction, type UserConfigRow,
} from "../lib/db";

let sandbox: string;
let root: string;

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "v3-"));
    root = join(sandbox, "state");
});

afterEach(() => {
    rmSync(sandbox, {recursive: true});
});

/**
 * 创建带项目、正式方案和用户偏好的 v2 库，撤下一个索引以识别全量重建
 */
function seedV2() {
    mkdirSync(root);
    using db = new Database(paraxDbPath(root));
    db.run("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON");
    db.run(PARAX_DDL.replace(PARAX_V3_DDL, "").replace(PARAX_V4_DDL, ""));
    db.run("ALTER TABLE parax_user_configs DROP COLUMN monitor_enabled; PRAGMA user_version = 2; DROP INDEX idx_projects_git_remote");
    const project = ensureProject(db, {slug: "demo"});
    const {userId} = ensureLocalIdentity(db);
    db.run(`INSERT INTO parax_plans (id, created_by, created_at, updated_by, updated_at, project_id, plan_key, branch, title)
        VALUES ('plan', ?1, 't', ?1, 't', ?2, 'key', 'main', 'Saved plan')`, [userId, project.id]);
    db.run(`INSERT INTO parax_user_configs VALUES ('cfg', ?1, 'created', ?1, 'updated', ?1,
        1, 'smart', 0, 0, 'disabled', 1, 'rules', '["external_reviews","update_check"]', 7)`, [userId]);
    return {project, config: db.query<UserConfigRow, []>("SELECT * FROM parax_user_configs").get()!};
}

/**
 * 验证三家默认复核目标均跟随工具设置
 */
function expectDefaults() {
    const follow = {model: null, effort: null, modelManual: 0, effortManual: 0} as const;
    expect(readExternalRoutes(root)).toEqual([
        {host: "codex", target: "claude", ...follow},
        {host: "claude", target: "codex", ...follow},
        {host: "agy", target: "codex", ...follow},
    ]);
    expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "codex"});
}

test("missing and unseeded databases return defaults without creating state or sidecars", () => {
    expectDefaults();
    expect(readMaxConcurrency(root)).toBe(4);
    expect(readdirSync(sandbox)).toEqual([]);
    withParaxDb(root, () => {});
    expectDefaults();
    expect(readMaxConcurrency(root)).toBe(4);
    expect(readdirSync(root)).toEqual(["parax.db"]);
    withParaxDb(root, db => {
        expect(db.query("SELECT * FROM parax_local_state").all()).toEqual([]);
        expect(db.query("SELECT * FROM parax_agents").all()).toEqual([]);
    });
});

test("v2 reads leave the file alone and the first write adds the v3 and v4 tables and the v5 flag", () => {
    const {project, config} = seedV2();
    expectDefaults();
    expect(readMaxConcurrency(root)).toBe(7);
    expect(readdirSync(root)).toEqual(["parax.db"]);
    const counts = `SELECT count(*), sum((SELECT count(*) FROM pragma_table_info(t.name))),
        sum((SELECT count(*) FROM pragma_foreign_key_list(t.name) WHERE seq = 0))
        FROM pragma_table_list t WHERE t.schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite_%'`;
    {
        using db = new Database(paraxDbPath(root), {readonly: true});
        expect(db.query("PRAGMA user_version").get()).toEqual({user_version: 2});
        expect(db.query(counts).values()).toEqual([[22, 292, 20]]);
    }
    withParaxDb(root, db => {
        expect(db.query("PRAGMA user_version").get()).toEqual({user_version: 5});
        expect(db.query(counts).values()).toEqual([[27, 356, 26]]);
        expect(db.query("SELECT name FROM sqlite_schema WHERE name = 'idx_projects_git_remote'").get()).toBeNull();
        expect(db.query("SELECT * FROM parax_projects").get()).toEqual(project);
        expect(db.query("SELECT project_id, title FROM parax_plans").values()).toEqual([[project.id, "Saved plan"]]);
        expect(db.query("SELECT * FROM parax_user_configs").get()).toEqual({...config, monitor_enabled: 0});
        setMaxConcurrency(db, 2);
        expect(db.query("SELECT * FROM parax_user_configs").get()).toEqual({...config, monitor_enabled: 0, max_concurrency: 2, updated_at: expect.any(String)});
    });
    expect(readMaxConcurrency(root)).toBe(2);
});

/**
 * 按模型、档位、宿主的顺序在同一事务写入三家字典
 * @param db 写连接
 */
function seedAgents(db: Database) {
    withTransaction(db, () => {
        db.run(`INSERT INTO parax_agent_models VALUES
            ('m1','u','t','u','t','a1','first','First',1),
            ('m2','u','t','u','t','a2','second','Second',1),
            ('m3','u','t','u','t','a3','third','Third',1),
            ('m4','u','t','u','t','a2','other','Other',0);
            INSERT INTO parax_agent_model_efforts VALUES
            ('e1','u','t','u','t','m1','low',1),
            ('e2','u','t','u','t','m2','medium',1),
            ('e4','u','t','u','t','m4','high',1);
            INSERT INTO parax_agents VALUES
            ('a1','u','t','u','t','claude','Claude','m2','e2',0,0),
            ('a2','u','t','u','t','codex','Codex','m1','e1',0,0),
            ('a3','u','t','u','t','agy','AGY','m2','e2',0,0)`);
    });
}

test("the model key remains mandatory without efforts and a selected effort must belong to that model", () => {
    withParaxDb(root, db => {
        seedAgents(db);
        db.run("UPDATE parax_agents SET review_model_id = 'm3', review_effort_id = NULL WHERE code = 'claude'");
        expect(() => db.run("UPDATE parax_agents SET review_effort_manual = 1 WHERE code = 'claude'")).toThrow(/CHECK/);
        expect(() => db.run("UPDATE parax_agents SET review_model_id = 'missing' WHERE code = 'claude'")).toThrow(/FOREIGN KEY/);
        expect(() => db.run("UPDATE parax_agents SET review_effort_id = 'e2' WHERE code = 'claude'")).toThrow(/FOREIGN KEY/);
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    });
    expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "agy"});
});

test("model codes and efforts have normalized names and at most one default per parent", () => {
    withParaxDb(root, db => {
        seedAgents(db);
        expect(() => db.run("UPDATE parax_agent_models SET code = ' SECOND ' WHERE id = 'm4'")).toThrow(/UNIQUE/);
        expect(() => db.run("UPDATE parax_agent_models SET is_default = 1 WHERE id = 'm4'")).toThrow(/UNIQUE/);
        const insert = db.query("INSERT INTO parax_agent_model_efforts VALUES ('new','u','t','u','t','m4',?,?)");
        expect(() => insert.run(" High ", 0)).toThrow(/UNIQUE/);
        expect(() => insert.run("low", 1)).toThrow(/UNIQUE/);
        insert.run("low", 0);
    });
});

const choice = {review_model_id: "m4", review_effort_id: "e4", review_model_manual: 1, review_effort_manual: 1} as const;

test("the writer rejects unknown agents, self-review, mismatched owners and invalid efforts without changing the route", () => {
    withParaxDb(root, db => {
        seedAgents(db);
        expect(() => setExternalRoute(db, "missing", "agy")).toThrow(/host/i);
        expect(() => setExternalRoute(db, "claude", "missing")).toThrow(/agent/i);
        expect(() => setExternalRoute(db, "claude", "claude")).toThrow(/agent/i);
        expect(() => setExternalRoute(db, "claude", "codex", {...choice, review_model_id: "m1", review_effort_id: "e1"})).toThrow(/self/i);
        expect(() => setExternalRoute(db, "claude", "agy", choice)).toThrow(/model/i);
        expect(() => setExternalRoute(db, "claude", "codex", {...choice, review_effort_id: "e2"})).toThrow(/effort/i);
        expect(() => setExternalRoute(db, "claude", "agy", {...choice, review_model_id: "m3", review_effort_id: null})).toThrow(/effort/i);
        expect(db.query("SELECT review_model_id, review_effort_id FROM parax_agents WHERE code = 'claude'").values()).toEqual([["m2", "e2"]]);
    });
});

test("each manual bit controls just its own argument and follow switches to the target's default candidate", () => {
    withParaxDb(root, db => {
        seedAgents(db);
        for (const [model, effort, args] of [[0, 0, {}], [1, 0, {model: "other"}], [0, 1, {effort: "high"}],
            [1, 1, {model: "other", effort: "high"}]] as const) {
            setExternalRoute(db, "claude", "codex", {...choice, review_model_manual: model, review_effort_manual: effort});
            expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "codex", ...args});
        }
        setExternalRoute(db, "claude", "agy", {...choice, review_model_id: "m3", review_effort_id: null, review_effort_manual: 0});
        expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "agy", model: "third"});
        setExternalRoute(db, "claude", "codex");
        expect(readExternalRoutes(root).find(row => row.host === "claude")).toEqual({
            host: "claude", target: "codex", model: "second", effort: "medium", modelManual: 0, effortManual: 0,
        });
        expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "codex"});
    });
});

test("concurrency uses the current user and accepts only positive integers", () => {
    withParaxDb(root, db => {
        for (const value of [0, -1, 1.5, NaN]) {
            expect(() => setMaxConcurrency(db, value)).toThrow(/positive integer/);
        }
        expect(db.query("SELECT * FROM parax_local_state").all()).toEqual([]);
        setMaxConcurrency(db, 1);
        expect(readMaxConcurrency(root)).toBe(1);
        expect(db.query("SELECT user_id, explicit_keys_json FROM parax_user_configs").values()).toEqual([[ensureLocalIdentity(db).userId, "[]"]]);
    });
});
