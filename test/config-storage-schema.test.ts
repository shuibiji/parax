/**
 * @fileoverview 验证账号配置的字段映射、作用域和损坏保护
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getConfigValue} from "../bin/parax-config.ts";
import {withAccountDb, withAccountDbReadOnly, type UserConfigRow} from "../lib/db";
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
    return withAccountDbReadOnly(state, (db) => db.query<UserConfigRow, []>(`SELECT * FROM parax_user_configs
        WHERE deleted_at IS NULL AND user_id = (SELECT state_value FROM parax_sync_state WHERE state_key = 'current_user_id')`).get());
}

describe("account config storage", () => {
    test("resetting an unset key leaves the user config row absent", () => {
        expect(run(["reset", "update_check"]).exitCode).toBe(0);
        expect(stored()).toBeNull();
    });

    test("maps explicit defaults, aliases and resets to the current user's columns", () => {
        expect(run(["set", "claude_api_recovery", "false"]).exitCode).toBe(0);
        expect(run(["set", "codex_reviews", "disabled"]).exitCode).toBe(0);
        expect(run(["set", "routing_declined", "false"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({api_recovery_enabled: 0, external_reviews: "disabled", routing_declined: 0});
        expect(getConfigValue("claude_api_recovery", {HOME: root, PARAX_STATE_ROOT: ""})).toBe("false");
        expect(JSON.parse(run(["list"]).stdout)).toContainEqual({key: "routing_declined", value: "false", source: "set"});
        expect(run(["reset", "routing_declined"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({routing_declined: null, external_reviews: "disabled", api_recovery_enabled: 0});
        expect(run(["is-set", "routing_declined"]).stdout).toBe("false");
        expect(() => getConfigValue("update_check", {PARAX_STATE_ROOT: "relative"})).toThrow("ParaX state root must be absolute");
    });

    test("ignores other users and deleted rows without changing them", () => {
        expect(run(["set", "update_check", "false"]).exitCode).toBe(0);
        const user = stored()!.user_id;
        withAccountDb(state, (db) => db.run("UPDATE parax_user_configs SET user_id = 'other'"));
        expect(run(["get", "update_check"]).stdout).toBe("true");
        expect(run(["set", "codex_reviews", "disabled"]).exitCode).toBe(0);
        withAccountDb(state, (db) => db.run("UPDATE parax_user_configs SET deleted_at = updated_at WHERE user_id = ?", [user]));
        expect(run(["get", "codex_reviews"]).stdout).toBe("enabled");
        expect(run(["set", "update_check", "true"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({user_id: user, update_check: 1, external_reviews: null});
        expect(withAccountDbReadOnly(state, (db) => db.query("SELECT COUNT(*) AS n FROM parax_user_configs").get())).toEqual({n: 3});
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
        expect(run(["careful-patterns", "get", "--project"]).stdout).toBe("");
        expect(stored()).toMatchObject({careful_patterns: rules, update_check: 0});
        expect(run(["careful-patterns", "clear", "--global"]).exitCode).toBe(0);
        expect(stored()).toMatchObject({careful_patterns: "", update_check: 0});
        expect(run(["careful-patterns", "set", "--global", "--project"]).exitCode).toBe(1);
    });

    test.each([
        ["update_check", "update_check", 2, 'invalid stored flag for "update_check"'],
        ["codex_reviews", "external_reviews", "sometimes", 'illegal value "sometimes"'],
    ] as const)(
        "rejects invalid stored %s without overwriting it", (key, column, value, expectedError) => {
            expect(run(["set", "update_check", "true"]).exitCode).toBe(0);
            withAccountDb(state, (db) => db.run(`UPDATE parax_user_configs SET ${column} = ?`, [value]));
            const before = stored();
            const results = [
                run(["get", "update_check"]),
                run(["get", "codex_reviews"]),
                run(["is-set", "codex_reviews"]),
                run(["set", "codex_reviews", "disabled"]),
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
        const path = join(root, "account.db");
        writeFileSync(path, "broken");
        const args = command === "get" ? [command, "codex_reviews"] : [command, "codex_reviews", "disabled"];
        const result = Bun.spawnSync([process.execPath, CLI, ...args], {env: {...process.env, PARAX_STATE_ROOT: root}});
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("file is not a database");
        expect(readFileSync(path, "utf8")).toBe("broken");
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
