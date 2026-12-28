/**
 * @fileoverview 验证跨家复核路由与用户并发设置
 */
import type {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, test} from "bun:test";
import {mkdtempSync, readdirSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {AGENT_CHECK_EXIT, probeCli} from "../lib/agents/driver";
import {readExternalRoutes, resolveExternalRoute, setExternalRoute} from "../lib/agents/routes";
import {readMaxConcurrency, setMaxConcurrency} from "../lib/config/settings";
import {ensureLocalIdentity, withParaxDb, withTransaction} from "../lib/db";

let sandbox: string;
let root: string;

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "agents-routes-"));
    root = join(sandbox, "state");
});

afterEach(() => {
    rmSync(sandbox, {recursive: true});
});

/**
 * 验证三家默认复核目标均跟随工具设置
 */
function expectDefaults() {
    const follow = {model: null, effort: null} as const;
    expect(readExternalRoutes(root)).toEqual([
        {host: "codex", target: "claude", ...follow},
        {host: "claude", target: "codex", ...follow},
        {host: "agy", target: "codex", ...follow},
    ]);
    expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "codex"});
}

test("Codex is unavailable when its CLI is missing from PATH", () => {
    expect(probeCli("codex", {PATH: sandbox})).toEqual({
        available: false, exitCode: AGENT_CHECK_EXIT.NOT_INSTALLED, reason: "codex CLI not found on PATH",
    });
});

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

/**
 * 按模型、档位、宿主的顺序在同一事务写入三家字典
 * @param db 写连接
 */
function seedAgents(db: Database) {
    withTransaction(db, () => {
        db.run(`INSERT INTO parax_agent_models VALUES
            ('m1','u','t','u','t','a1','first','First',1,0),
            ('m2','u','t','u','t','a2','second','Second',1,0),
            ('m3','u','t','u','t','a3','third','Third',1,1),
            ('m4','u','t','u','t','a2','other','Other',0,0);
            INSERT INTO parax_agent_model_efforts VALUES
            ('e1','u','t','u','t','m1','low',1),
            ('e2','u','t','u','t','m2','medium',1),
            ('e4','u','t','u','t','m4','high',1);
            INSERT INTO parax_agents VALUES
            ('a1','u','t','u','t','claude','Claude','a2',NULL,NULL,1),
            ('a2','u','t','u','t','codex','Codex','a1',NULL,NULL,1),
            ('a3','u','t','u','t','agy','AGY','a2',NULL,NULL,1)`);
    });
}

test("target and model ownership are checked at commit even with nullable overrides", () => {
    withParaxDb(root, db => {
        seedAgents(db);
        setExternalRoute(db, "claude", "agy");
        for (const change of ["review_target_agent_id = 'missing'", "review_model_id = 'm1'", "review_model_id = 'missing'"]) {
            expect(() => withTransaction(db, () => {
                db.run(`UPDATE parax_agents SET ${change} WHERE code = 'claude'`);
                expect(db.query("PRAGMA foreign_key_check").all()).toHaveLength(1);
            })).toThrow(/FOREIGN KEY/);
        }
        for (const change of ["review_target_agent_id = id", "review_effort = ' '", "catalog_initialized = 2"]) {
            expect(() => db.run(`UPDATE parax_agents SET ${change}`)).toThrow(/CHECK/);
        }
        expect(() => db.run("UPDATE parax_agent_models SET effort_fixed = 2")).toThrow(/CHECK/);
        expect(() => db.run("UPDATE parax_agents SET review_effort = 'high' WHERE code = 'claude'")).toThrow(/CHECK/);
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    });
    expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "agy"});
    expect(() => resolveExternalRoute(root, "missing")).toThrow(/host/i);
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

const choice = {review_model_id: "m4", review_effort: "high"};

test("the writer rejects invalid agents, model owners and efforts without changing the route", () => {
    withParaxDb(root, db => {
        seedAgents(db);
        setExternalRoute(db, "claude", "codex", choice);
        expect(() => setExternalRoute(db, "missing", "agy")).toThrow(/host/i);
        expect(() => setExternalRoute(db, "claude", "missing")).toThrow(/agent/i);
        expect(() => setExternalRoute(db, "claude", "claude")).toThrow(/agent/i);
        expect(() => setExternalRoute(db, "claude", "codex", {...choice, review_model_id: "m1"})).toThrow(/model/i);
        expect(() => setExternalRoute(db, "claude", "agy", choice)).toThrow(/model/i);
        expect(() => setExternalRoute(db, "claude", "codex", {...choice, review_effort: "medium"})).toThrow(/effort/i);
        expect(() => setExternalRoute(db, "claude", "agy", {...choice, review_model_id: "m3"})).toThrow(/effort/i);
        expect(db.query("SELECT review_model_id, review_effort FROM parax_agents WHERE code = 'claude'").values()).toEqual([["m4", "high"]]);
    });
});

test("effort requires a bound model with disclosed levels", () => {
    withParaxDb(root, db => {
        seedAgents(db);
        expect(() => setExternalRoute(db, "claude", "codex", {...choice, review_model_id: null})).toThrow(/effort/i);
        db.run("DELETE FROM parax_agent_model_efforts WHERE agent_model_id = 'm4'");
        expect(() => setExternalRoute(db, "claude", "codex", choice)).toThrow(/effort/i);
        expect(resolveExternalRoute(root, "claude")).toEqual({target: "codex"});
    });
});

test("follow never stores a recommendation", () => {
    withParaxDb(root, db => {
        seedAgents(db);
        for (const [model, effort, args] of [[null, null, {}], ["m4", null, {model: "other"}],
            ["m4", "high", {model: "other", effort: "high"}]] as const) {
            setExternalRoute(db, "claude", "codex", {review_model_id: model, review_effort: effort});
            expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "codex", ...args});
        }
        setExternalRoute(db, "claude", "agy", {review_model_id: "m3", review_effort: null});
        expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "agy", model: "third"});
        setExternalRoute(db, "claude", "codex");
        expect(readExternalRoutes(root).find(row => row.host === "claude")).toEqual({
            host: "claude", target: "codex", model: null, effort: null,
        });
        expect(resolveExternalRoute(root, "claude")).toStrictEqual({target: "codex"});
    });
});

test("concurrency uses the current user and accepts only positive integers", () => {
    withParaxDb(root, db => {
        for (const value of [0, -1, 1.5, NaN]) {
            expect(() => setMaxConcurrency(value)).toThrow(/positive integer/);
        }
        expect(db.query("SELECT * FROM parax_local_state").all()).toEqual([]);
        withTransaction(db, setMaxConcurrency(1));
        expect(readMaxConcurrency(root)).toBe(1);
        expect(db.query("SELECT user_id, explicit_keys_json FROM parax_user_configs").values()).toEqual([[ensureLocalIdentity(db).userId, "[]"]]);
    });
});
