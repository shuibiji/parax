/**
 * @fileoverview 验证用户配置的存储、作用域和损坏保护
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getConfigValue} from "../lib/config/settings.ts";
import {withParaxDb, withParaxDbReadOnly, type UserConfigRow} from "../lib/db";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const CLI = join(import.meta.dir, "../bin/parax-config.ts");
let root = UNINITIALIZED_DIR;
let state: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "parax-config-schema-"));
    state = join(root, ".parax");
});

afterEach(() => {
    rmSync(root, {recursive: true, force: true});
});

/**
 * 在隔离目录执行配置命令
 * @param args 命令参数
 * @param input 规则原文
 */
function run(args: string[], input = "") {
    const child = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: root, env: {...process.env, HOME: root, PARAX_STATE_ROOT: "", PARAX_PROJECT_SLUG: "demo"},
        stdin: Buffer.from(input),
    });
    return {exitCode: child.exitCode, stdout: child.stdout.toString(), stderr: child.stderr.toString()};
}

/**
 * 查当前用户的有效配置行
 */
function stored() {
    return withParaxDbReadOnly(state, (db) => db.query<UserConfigRow, []>(`SELECT * FROM parax_user_configs
        WHERE user_id = (SELECT state_value FROM parax_local_state WHERE state_key = 'current_user_id')`).get());
}

describe("user config storage", () => {
    test("resetting an unset key leaves the user config row absent", () => {
        expect(run(["reset", "update_check"]).exitCode).toBe(0);
        expect(stored()).toBeNull();
    });

    test("stores explicit defaults and resets individual settings for the current user", () => {
        expect(run(["set", "api_recovery_enabled", "false"]).exitCode).toBe(0);
        expect(run(["set", "external_reviews", "disabled"]).exitCode).toBe(0);
        expect(run(["set", "routing_declined", "false"]).exitCode).toBe(0);
        expect(Object.keys(stored()!)).toHaveLength(16);
        expect(stored()).toMatchObject({api_recovery_enabled: 0, external_reviews: "disabled", routing_declined: 0,
            explicit_keys_json: '["api_recovery_enabled","external_reviews","routing_declined"]', max_concurrency: 4, monitor_enabled: 0});
        expect(run(["is-set", "routing_declined"]).stdout).toBe("true");
        expect(getConfigValue("api_recovery_enabled", {HOME: root, PARAX_STATE_ROOT: ""})).toBe("false");
        expect(JSON.parse(run(["list"]).stdout)).toContainEqual({key: "routing_declined", value: "false", source: "set"});
        expect(run(["reset", "routing_declined"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({routing_declined: 0, external_reviews: "disabled", api_recovery_enabled: 0,
            explicit_keys_json: '["api_recovery_enabled","external_reviews"]'});
        expect(JSON.parse(run(["list"]).stdout)).toContainEqual({key: "routing_declined", value: "false", source: "default"});
        expect(run(["reset", "external_reviews"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({external_reviews: "enabled", api_recovery_enabled: 0, explicit_keys_json: '["api_recovery_enabled"]'});
        expect(run(["is-set", "routing_declined"]).stdout).toBe("false");
        expect(() => getConfigValue("update_check", {PARAX_STATE_ROOT: "relative"})).toThrow("ParaX state root must be absolute");
    });

    test("monitor_enabled records explicit false and clears the override on reset", () => {
        const key = "monitor_enabled";
        expect(run(["set", key, "enabled"]).exitCode).toBe(1);
        expect(run(["set", key, "true"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({monitor_enabled: 1, explicit_keys_json: '["monitor_enabled"]'});
        expect(run(["set", key, "false"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({monitor_enabled: 0, explicit_keys_json: '["monitor_enabled"]'});
        expect(run(["is-set", key]).stdout).toBe("true");
        expect(JSON.parse(run(["list"]).stdout).at(-1)).toEqual({key, value: "false", source: "set"});
        expect(run(["reset", key]).exitCode).toBe(0);
        expect(stored()).toMatchObject({monitor_enabled: 0, explicit_keys_json: "[]"});
        expect(JSON.parse(run(["list"]).stdout).at(-1)).toEqual({key, value: "false", source: "default"});
    });

    test("keeps other users' values and sources separate", () => {
        expect(run(["set", "update_check", "false"]).exitCode).toBe(0);
        const first = stored();
        withParaxDb(state, (db) => {
            db.run(`INSERT INTO parax_users SELECT 'other', created_by, created_at, updated_by, updated_at, 'other' FROM parax_users`);
            db.run("UPDATE parax_local_state SET state_value = 'other' WHERE state_key = 'current_user_id'");
        });
        expect(run(["get", "update_check"]).stdout).toBe("true");
        expect(run(["is-set", "update_check"]).stdout).toBe("false");
        expect(run(["set", "external_reviews", "disabled"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({user_id: "other", update_check: 1, external_reviews: "disabled"});
        expect(withParaxDbReadOnly(state, (db) => db.query("SELECT * FROM parax_user_configs WHERE user_id = ?").get(first!.user_id))).toEqual(first);
    });

    test("keeps multiline rules separate from switches and the other scope", () => {
        const rules = "# data\r\n^echo 'quoted'$\n\n";
        expect(run(["careful-patterns", "get", "--global"])).toEqual({exitCode: 0, stdout: "", stderr: ""});
        expect(run(["careful-patterns", "get", "--project"])).toEqual({exitCode: 0, stdout: "", stderr: ""});
        expect(existsSync(state)).toBe(false);
        expect(run(["careful-patterns", "set", "--global"], rules).exitCode).toBe(0);
        expect(run(["careful-patterns", "set", "--project"], "local").exitCode).toBe(0);
        expect(run(["set", "update_check", "false"]).exitCode).toBe(0);
        expect(run(["careful-patterns", "get", "--global"]).stdout).toBe(rules);
        expect(run(["careful-patterns", "get", "--project"]).stdout).toBe("local");
        expect(run(["careful-patterns", "clear", "--project"]).exitCode).toBe(0);
        expect(run(["careful-patterns", "get", "--project"])).toEqual({exitCode: 0, stdout: "", stderr: ""});
        expect(stored()).toMatchObject({careful_patterns: rules, update_check: 0});
        expect(run(["careful-patterns", "clear", "--global"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({careful_patterns: "", update_check: 0, explicit_keys_json: '["update_check"]'});
        expect(run(["careful-patterns", "set", "--global", "--project"]).exitCode).toBe(1);
    });

    test.each([
        ["monitor_enabled", 2, 'invalid stored flag for "monitor_enabled"'],
        ["monitor_enabled", "bad", 'invalid stored flag for "monitor_enabled"'],
        ["update_check", 2, 'invalid stored flag for "update_check"'],
        ["external_reviews", "sometimes", 'illegal value "sometimes"'],
    ] as const)(
        "rejects invalid stored %s (%p) without overwriting it", (key, value, expectedError) => {
            expect(run(["set", "update_check", "true"]).exitCode).toBe(0);
            withParaxDb(state, (db) => {
                const sql = `UPDATE parax_user_configs SET ${key} = ?`;
                expect(() => db.run(sql, [value])).toThrow("CHECK constraint failed");
                // 仅在夹具连接中构造损坏的存量值
                db.run("PRAGMA ignore_check_constraints = ON");
                db.run(sql, [value]);
            });
            const before = stored();
            const results = [
                run(["get", "update_check"]),
                run(["get", "external_reviews"]),
                run(["is-set", "external_reviews"]),
                run(["set", "external_reviews", "disabled"]),
                run(["reset", key]),
                run(["list"]),
            ];
            for (const result of results) {
                expect(result.exitCode).toBe(1);
                expect(result.stderr).toContain(key);
                expect(result.stderr).toContain(expectedError);
            }
            expect(stored()).toEqual(before);
        },
    );

    test.each(["get", "set"])("rejects damaged SQLite on %s without replacing the file", (command) => {
        const path = join(root, "parax.db");
        writeFileSync(path, "broken");
        const args = command === "get" ? [command, "external_reviews"] : [command, "external_reviews", "disabled"];
        const result = Bun.spawnSync([process.execPath, CLI, ...args], {env: {...process.env, PARAX_STATE_ROOT: root}});
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("file is not a database");
        expect(readFileSync(path, "utf8")).toBe("broken");
    });

    test.each([["codex_reviews", "disabled"], ["claude_api_recovery", "false"]] as const)("rejects %s without creating a database", (key, value) => {
        const result = run(["set", key, value]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(`unknown key "${key}"`);
        expect(existsSync(state)).toBe(false);
    });

    test("rejects keys outside the CLI set even when they name a real column", () => {
        const key = "careful_patterns";
        for (const args of [["get", key], ["is-set", key], ["set", key, "text"], ["reset", key]]) {
            const result = run(args);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain(`unknown key "${key}"`);
        }
        expect(existsSync(state)).toBe(false);
    });
});
