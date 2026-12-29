/**
 * @fileoverview 验证 parax-config 的闭集和状态根合同
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync, readdirSync, readFileSync,
    mkdtempSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readExternalRoutes} from "../lib/agents/routes";
import {prepareAgentCatalog, readAgentCatalog} from "../lib/agents/catalog";
import {withParaxDb, withParaxDbReadOnly} from "../lib/db";
import {getConfigValue, resolveGet, validateSet} from "../lib/config/settings.ts";
import {CONFIG_SUBCOMMANDS} from "../bin/parax-config.ts";
import {applyConfigChanges, currentConfigMenuSpecs} from "../lib/config/store.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

describe("parax-config closed and unknown keys", () => {
    test("rejects an unsupported closed-key value", () => {
        expect(validateSet("external_reviews", "bogus")).not.toBeNull();
    });

    test("accepts a supported closed-key value", () => {
        expect(validateSet("external_reviews", "disabled")).toBeNull();
    });

    test("rejects unknown and retired keys", () => {
        for (const key of ["nonexistent_key", "claude_api_recovery", "codex_reviews"]) {
            expect(validateSet(key, "x")).not.toBeNull();
        }
    });
});

describe("parax-config skip_eng_review", () => {
    test("defaults to false and accepts only booleans", () => {
        expect(resolveGet({}, "skip_eng_review")).toBe("false");
        expect(validateSet("skip_eng_review", "true")).toBeNull();
        expect(validateSet("skip_eng_review", "false")).toBeNull();
        expect(validateSet("skip_eng_review", "enabled")).not.toBeNull();
    });
});

describe("parax-config branch naming", () => {
    test("defaults to ask and exposes ask plus smart", () => {
        expect(resolveGet({}, "branch_naming_default")).toBe("ask");
        expect(validateSet("branch_naming_default", "ask")).toBeNull();
        expect(validateSet("branch_naming_default", "smart")).toBeNull();
        expect(validateSet("branch_naming_default", "conventional")).not.toBeNull();
        expect(currentConfigMenuSpecs(ROOT, {PARAX_STATE_ROOT: join(tmpdir(), `parax-config-defaults-${crypto.randomUUID()}`)})
            .find(({key}) => key === "branch_naming_default"))
            .toMatchObject({
                current: "ask",
                defaultValue: "ask",
                values: ["ask", "smart"],
            });
    });
});

describe("parax-config state root", () => {
    test.each(["unreachable", "malformed"])("reports a single storage error for %s input", (kind) => {
        const root = mkdtempSync(join(tmpdir(), "parax-config-error-"));
        try {
            const path = join(root, "parax.db");
            writeFileSync(path, "{broken");
            const state = kind === "unreachable" ? path : root;
            const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "get", "update_check"], {
                env: {...process.env, HOME: root, PARAX_STATE_ROOT: state},
            });
            expect(result.exitCode).toBe(1);
            expect(result.stdout.toString()).toBe("");
            const message = result.stderr.toString().trimEnd();
            expect(message.split("\n")).toHaveLength(1);
            expect(message).toContain(kind === "unreachable" ? "ENOTDIR" : "file is not a database");
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("reads and writes configuration under PARAX_STATE_ROOT", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-config-root-"));
        const stateRoot = join(sandbox, "state");
        const home = join(sandbox, "home");
        try {
            const set = Bun.spawnSync([
                process.execPath,
                join(ROOT, "bin", "parax-config.ts"),
                "set",
                "branch_naming_default",
                "smart",
            ], {
                cwd: sandbox,
                env: {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(set.exitCode, set.stderr.toString()).toBe(0);
            const path = join(stateRoot, "parax.db");
            expect(existsSync(path)).toBe(true);
            const before = withParaxDbReadOnly(stateRoot, (db) => db.query("SELECT * FROM parax_user_configs").get());
            const inode = statSync(path).ino;
            expect(before).toMatchObject({branch_naming_default: "smart"});
            const repeated = Bun.spawnSync([
                process.execPath,
                join(ROOT, "bin", "parax-config.ts"),
                "set",
                "branch_naming_default",
                "smart",
            ], {
                cwd: sandbox,
                env: {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(repeated.exitCode, repeated.stderr.toString()).toBe(0);
            expect(withParaxDbReadOnly(stateRoot, (db) => db.query("SELECT * FROM parax_user_configs").get())).toEqual(before);
            expect(statSync(path).ino).toBe(inode);
            expect(existsSync(join(home, ".parax", "parax.db"))).toBe(false);
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });
});

describe("config center", () => {
    /**
     * 在隔离目录下提供本机工具、清单和配置命令
     * @param check 本组读写断言
     */
    async function fixture(check: (fx: ReturnType<typeof configFixture>) => void | Promise<void>) {
        const home = mkdtempSync(join(tmpdir(), "config-"));
        try {
            await check(configFixture(home));
        } finally {
            rmSync(home, {recursive: true});
        }
    }

    /**
     * 记录工具调用及其参数
     * @param home 隔离目录
     */
    function configFixture(home: string) {
        const state = join(home, "state");
        const env = {HOME: home, PARAX_STATE_ROOT: state, CODEX_HOME: home, PATH: home};
        const calls = join(home, "calls");
        const preload = join(home, "fetch.js");
        writeFileSync(preload, `globalThis.fetch = async () => Response.json({data:[{id:"gateway"}]});`);
        for (const agent of ["claude", "agy", "codex"]) {
            writeFileSync(join(home, agent), `#!/bin/sh
echo "${agent} $*" >> "${calls}"
case "$1" in
--version) echo v2.3.4 ;;
models) echo orchestrator ;;
*) exit 9 ;;
esac`, {mode: 0o755});
        }
        const cache = join(home, "models_cache.json");
        writeFileSync(cache, JSON.stringify({models: ["alpha", "beta"].map(slug => ({slug, visibility: "list",
            supported_reasoning_levels: (slug === "alpha" ? ["high", "low"] : ["max"]).map(effort => ({effort}))}))}));
        /**
         * 运行配置命令并核对退出码
         * @param code 预期退出码
         * @param args 配置命令参数
         */
        const run = (code: number, ...args: string[]) => {
            const child = Bun.spawnSync([process.execPath, "--preload", preload, join(ROOT, "bin/parax-config.ts"), ...args],
                {env: {...env, ANTHROPIC_API_KEY: "fake"}});
            expect(child.exitCode, `${args}: ${child.stderr}`).toBe(code);
            return (code ? child.stderr : child.stdout).toString();
        };
        return {state, env, calls, cache, run};
    }

    test("publishes eleven config commands", () => {
        expect(CONFIG_SUBCOMMANDS).toEqual(["get", "set", "reset", "list", "defaults", "is-set", "careful-patterns",
            "show", "review", "refresh", "concurrency"]);
    });

    test("recovery and external reviews track explicit defaults until reset", () => {
        return fixture(({state, run, env}) => {
            for (const [key, initial, value] of [["api_recovery_enabled", "true", "false"], ["external_reviews", "enabled", "disabled"]] as const) {
                expect(validateSet(key, "wrong")).toContain(`for "${key}"`);
                expect(run(0, "get", key)).toBe(initial);
                run(0, "set", key, initial);
                expect(run(0, "is-set", key)).toBe("true");
                expect(JSON.parse(run(0, "list"))).toContainEqual({key, value: initial, source: "set"});
                run(0, "reset", key);
                expect(run(0, "is-set", key)).toBe("false");
                applyConfigChanges([{action: "set", key, label: key, value, previous: initial}], env);
                const specs = currentConfigMenuSpecs(ROOT, env).filter(row => row.scope === "global" && row.action === "set");
                expect(specs).toHaveLength(7);
                expect(specs.find(row => row.key === key)).toMatchObject({current: value, source: "set"});
                expect(getConfigValue(key, env)).toBe(value);
            }
            run(0, "concurrency", "8");
            expect(run(0, "concurrency")).toBe("8");
            expect(JSON.parse(run(0, "list"))).toHaveLength(7);
            expect(withParaxDbReadOnly(state, db => db.query("SELECT explicit_keys_json, api_recovery_enabled, external_reviews FROM parax_user_configs").get()))
                .toEqual({explicit_keys_json: '["api_recovery_enabled","external_reviews"]', api_recovery_enabled: 0, external_reviews: "disabled"});
        });
    });

    test("user, route and project business columns match the configuration inventory", () => {
        return fixture(({state, run}) => {
            run(0, "review", "claude", "codex");
            const inventory = withParaxDbReadOnly(state, db => {
                /**
                 * 去掉身份、审计和显式来源列后读取配置字段
                 * @param table 受测表名
                 */
                function columns(table: string) {
                    return db.query<{name: string}, []>(`PRAGMA table_info(${table})`).all().map(row => row.name)
                        .filter(name => !["id", "created_by", "created_at", "updated_by", "updated_at", "user_id", "project_id", "explicit_keys_json"].includes(name));
                }
                return {
                    user: columns("parax_user_configs"),
                    agent: columns("parax_agents"),
                    codes: db.query("SELECT code FROM parax_agents ORDER BY code").values(),
                    project: columns("parax_project_configs"),
                };
            });
            expect(inventory?.user).toEqual(["routing_declined", "branch_naming_default", "update_check",
                "api_recovery_enabled", "external_reviews", "skip_eng_review", "careful_patterns", "max_concurrency", "monitor_enabled"]);
            expect(inventory?.agent).toEqual(["code", "display_name", "review_target_agent_id", "review_model_id", "review_effort", "catalog_initialized"]);
            expect(inventory?.codes).toEqual([["agy"], ["claude"], ["codex"]]);
            expect(inventory?.project).toEqual(["base_branch", "branch_naming_mode", "branch_naming_pattern",
                "protected_branches_json", "no_test_bootstrap", "careful_patterns"]);
        });
    });

    test("preferences leave the dictionary empty until a review is saved", () => {
        return fixture(({state, run, calls}) => {
            run(0, "set", "external_reviews", "disabled");
            expect(run(0, "get", "external_reviews")).toBe("disabled");
            run(0, "set", "update_check", "false");
            run(0, "reset", "external_reviews");
            run(0, "careful-patterns", "clear", "--global");
            run(0, "concurrency", "7");
            expect(existsSync(calls)).toBe(false);
            expect(withParaxDbReadOnly(state, readAgentCatalog)).toEqual([]);
            expect(readExternalRoutes(state).map(row => row.model)).toEqual([null, null, null]);
            run(0, "review", "claude", "codex");
            expect(readFileSync(calls, "utf8")).toBe("claude --help\nagy models\n");
            expect(readExternalRoutes(state).map(row => row.model)).toEqual([null, null, null]);
        });
    });

    test("syntax and self-review errors precede probes, pulls and database creation", () => {
        return fixture(({run, state, calls}) => {
            for (const argv of [["model", "add", "agy", "m"], ["model", "remove", "agy", "m"],
                ["review", "claude", "codex", "--effort", "low"], ["review", "agy", "claude", "--effort", "too high"], ["3"], ["update_check"], ["max_concurrency", "8"], ["review", "claude"], ["get", "base_branch"],
                ["set", "careful_patterns", "rule"], ["unknown"], ["show", "--bad"], ["show", "--agent"], ["show", "--agent", "x"], ["show", "a"],
                ["show", "--agent", "agy", "--agent", "codex"], ["review", "agy", "agy"], ["review", "agy", "unknown"],
                ["review", "claude", "codex", "--effort"], ["review", "claude", "--reset", "extra"], ["refresh", "x"], ["refresh", "all", "agy"],
                ["concurrency", "4", "5"], ...["0", "01", "-1", "2.5", "4px", ""].map(n => ["concurrency", n])]) {
                expect(run(1, ...argv)).toContain("config:");
            }
            expect(existsSync(calls)).toBe(false);
            for (const args of [["codex", "bogus-model"], ["codex", "beta", "low"], ["agy", "orchestrator", "low"]]) {
                expect(run(1, "review", "claude", ...args)).toContain("Unknown");
                expect(existsSync(state)).toBe(false);
            }
        });
    });

    test("cold and closed reads probe only the filtered agent, omit live overrides and create no sidecars", () => {
        return fixture(({run, state, calls}) => {
            expect(run(0, "concurrency")).toBe("4");
            const cold = JSON.parse(run(0, "show", "--json", "--agent", "claude"));
            expect(cold.tools).toEqual([{agent: "claude", installed: true, version: "2.3.4", error: null, models: []}]);
            expect(cold.reviews).toEqual([{host: "claude", target: "codex", model: "follow", effort: "follow"}]);
            expect(cold.settings).toHaveLength(7);
            expect(cold.concurrency).toBe(4);
            expect(readFileSync(calls, "utf8")).toBe("claude --version\n");
            expect(existsSync(state)).toBe(false);
            run(0, "review", "claude", "codex", " BETA ", "max");
            const shown = JSON.parse(run(0, "show", "--agent", "codex", "--json"));
            expect(shown.tools[0].models[0]).toMatchObject({recommended: true, efforts: [{effort: "low", recommended: false}, {effort: "high", recommended: true}]});
            const text = run(0, "show");
            expect(text).toContain("alpha (recommended)");
            expect(text).toContain("claude → codex: model manual beta, effort manual max");
            expect(text).toContain("agy → codex: model follow, effort follow");
            for (const argv of [["get", "update_check"], ["list"], ["is-set", "external_reviews"], ["concurrency"]]) {
                run(0, ...argv);
            }
            expect(readdirSync(state)).toEqual(["parax.db"]);
        });
    });

    test.each([
        [{project: {slug: "team-repo", branch: {base_branch: "bad name"}}}, "invalid base_branch"],
        [{project: {slug: "../other"}}, "invalid project slug"],
        [{concurrency: 0}, "positive integer"],
    ] as const)("invalid batch %j leaves a cold database absent", (batch, message) => {
        return fixture(({env, state}) => {
            expect(() => applyConfigChanges([], env, batch)).toThrow(message);
            expect(existsSync(state)).toBe(false);
        });
    });

    test("empty v1 snapshots stay unseeded and an invalid batch preserves settings and routes", () => {
        return fixture(({state, run, env}) => {
            withParaxDb(state, () => {});
            const cold = JSON.parse(run(0, "show", "--json"));
            expect(cold.tools.map((tool: {models: unknown[]}) => tool.models)).toEqual([[], [], []]);
            expect(cold.reviews).toHaveLength(3);
            expect(readdirSync(state)).toEqual(["parax.db"]);
            expect(withParaxDbReadOnly(state, readAgentCatalog, "snapshot")).toEqual([]);
            run(0, "set", "update_check", "false");
            const before = readExternalRoutes(state);
            expect(() => applyConfigChanges([{key: "update_check", label: "Update", action: "reset", previous: "false"}], env,
                {reviews: [{host: "claude", target: "agy"}], concurrency: 0})).toThrow("positive integer");
            expect(readExternalRoutes(state)).toEqual(before);
            expect(run(0, "get", "update_check")).toBe("false");
        });
    });

    test("a failed final concurrency write rolls back refresh, review and preference changes together", () => {
        return fixture(async ({state, run, env, cache}) => {
            run(0, "review", "claude", "codex", "alpha", "low");
            run(0, "set", "update_check", "false");
            const routes = readExternalRoutes(state);
            const catalog = withParaxDbReadOnly(state, readAgentCatalog);
            writeFileSync(cache, JSON.stringify({models: [{slug: "gamma", visibility: "list", supported_reasoning_levels: []}]}));
            const catalogs = await prepareAgentCatalog("codex", [], env);
            withParaxDb(state, db => db.run(`CREATE TRIGGER fail_limit BEFORE UPDATE OF max_concurrency ON parax_user_configs
                BEGIN SELECT RAISE(ABORT, 'concurrency write failed'); END`));
            expect(() => applyConfigChanges([{key: "update_check", label: "Update", action: "reset", previous: "false"}], env,
                {refresh: "codex", catalogs, reviews: [{host: "agy", target: "codex", model: "gamma"}], globalPatterns: "one",
                    project: {slug: "rollback", cwd: env.HOME, branch: {base_branch: "main"}, carefulPatterns: "two", noTestBootstrap: true},
                    concurrency: 8}))
                .toThrow("concurrency write failed");
            expect(withParaxDbReadOnly(state, readAgentCatalog)).toEqual(catalog);
            expect(run(0, "careful-patterns", "get", "--global")).toBe("");
            expect(withParaxDbReadOnly(state, db => db.query("SELECT * FROM parax_projects").all())).toEqual([]);
            expect(withParaxDbReadOnly(state, db => db.query("SELECT * FROM parax_project_configs").all())).toEqual([]);
            expect(readExternalRoutes(state)).toEqual(routes);
            expect(run(0, "get", "update_check")).toBe("false");
            expect(run(0, "concurrency")).toBe("4");
        });
    });

    test("only listed models and their disclosed efforts can be saved", () => {
        return fixture(({run, state}) => {
            expect(run(1, "review", "codex", "claude", "missing")).toContain("config refresh claude");
            expect(run(1, "review", "codex", "claude", "gateway", "high")).toContain("Unknown effort");
            expect(existsSync(state)).toBe(false);
            run(0, "review", "codex", "claude", "gateway");
            run(0, "review", "claude", "codex", "alpha", "high");
            const shown = JSON.parse(run(0, "show", "--json"));
            expect(shown.tools[1].models).toEqual([{code: "gateway", name: "gateway", recommended: true, effort_fixed: 0, efforts: []}]);
            expect(shown.tools[2].models[0].effort_fixed).toBe(1);
            expect(shown.reviews[0]).toMatchObject({model: {manual: "gateway"}, effort: "follow"});
            expect(shown.reviews[1]).toMatchObject({model: {manual: "alpha"}, effort: {manual: "high"}});
            const text = run(0, "show");
            expect(text).toContain("unknown");
            expect(text).toContain("fixed");
            expect(run(1, "review", "codex", "claude", "gateway", "high")).toContain("Unknown effort");
            expect(readExternalRoutes(state)[0]).toMatchObject({model: "gateway", effort: null});
        });
    });

    test("all review combinations, reset and refresh preserve unrelated hosts and report actual changes", () => {
        return fixture(({run, state, cache}) => {
            for (const [args, target, model, effort] of [
                [["codex", "alpha", "high"], "codex", "alpha", "high"], [["codex", "beta"], "codex", "beta", null],
                [["agy"], "agy", null, null], [["--reset"], "codex", null, null],
            ] as const) {
                run(0, "review", "claude", ...args);
                const rows = readExternalRoutes(state);
                expect(rows[1]).toMatchObject({target, model, effort});
                expect(rows[2]).toMatchObject({target: "codex", model: null, effort: null});
            }
            run(0, "review", "claude", "codex", "beta");
            run(0, "review", "agy", "codex", "alpha", "high");
            expect(JSON.parse(run(0, "refresh")).map((entry: {agent: string}) => entry.agent)).toEqual(["codex", "claude", "agy"]);
            const before = readExternalRoutes(state);
            writeFileSync(cache, "{broken");
            expect(run(1, "refresh", "all")).toContain("codex:");
            expect(readExternalRoutes(state)).toEqual(before);
            writeFileSync(cache, JSON.stringify({models: [{slug: "gamma", visibility: "list", supported_reasoning_levels: []}]}));
            const [diff] = JSON.parse(run(0, "refresh", "codex"));
            expect(diff.models).toEqual({added: 1, updated: 0, deleted: 2});
            expect(diff.migrations.map((row: {host: string}) => row.host).sort()).toEqual(["agy", "claude"]);
        });
    });
});
