/**
 * @fileoverview 用隔离的假命令和缓存验证实时版本、字典播种和复核选择迁移
 */
import type {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readExternalRoutes, setExternalRoute} from "../lib/agents/routes";
import {compareEfforts, ensureAgentCatalog, probeAgentVersion, refreshAgentCatalog} from "../lib/agents/catalog";
import {AGENT_NAMES, type AgentName} from "../lib/agents/driver";
import {withParaxDb, type AgentRow} from "../lib/db";

let sandbox: string;
let bin: string;
let root: string;
let cache: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "agents-catalog-"));
    bin = join(sandbox, ".local", "bin");
    root = join(sandbox, ".parax");
    const codex = join(sandbox, "cache");
    const tmp = join(sandbox, "tmp");
    mkdirSync(bin, {recursive: true});
    mkdirSync(codex);
    mkdirSync(tmp);
    cache = join(codex, "models_cache.json");
    env = {HOME: sandbox, TMPDIR: tmp, CODEX_HOME: codex, PATH: ""};
});

afterEach(() => {
    rmSync(sandbox, {recursive: true});
});

/**
 * 假命令只接受测试指定的单个参数
 * @param agent 工具名
 * @param arg 唯一允许的参数
 * @param body 命令行为
 */
function cli(agent: AgentName, arg: string, body: string) {
    writeFileSync(join(bin, agent), `#!/bin/sh\n[ "$#" = 1 ] && [ "$1" = "${arg}" ] || exit 91\n${body}\n`, {mode: 0o755});
}

/**
 * 构造一项本机缓存记录
 * @param slug 模型代码
 * @param efforts 原始档位顺序
 * @param preferred 推荐档位
 */
function model(slug: string, efforts: string[] = [], preferred = "medium") {
    return {slug, display_name: slug, visibility: "list", priority: 1, default_reasoning_level: preferred,
        supported_reasoning_levels: efforts.map(effort => ({effort}))};
}

/**
 * 覆盖隔离缓存以模拟清单变动
 * @param models 本次缓存中的模型
 */
function publish(...models: ReturnType<typeof model>[]) {
    writeFileSync(cache, JSON.stringify({models}));
}

/**
 * 连同审计列读取三张表及连接累计写入数
 * @param db 测试连接
 */
function snapshot(db: Database) {
    return {writes: db.query("SELECT total_changes() AS n").get(), hosts: db.query("SELECT * FROM parax_agents").all(),
        models: db.query("SELECT * FROM parax_agent_models").all(), efforts: db.query("SELECT * FROM parax_agent_model_efforts").all()};
}

/**
 * 按测试清单的模型代码和档位名查出真实主键
 * @param db 测试连接
 * @param code 模型代码
 * @param effort 档位名或空档位
 * @param modelManual 是否手选模型
 * @param effortManual 是否手选档位
 */
function choice(db: Database, code: string, effort: string | null, modelManual: 0 | 1, effortManual: 0 | 1) {
    const ids = db.query<{review_model_id: string; review_effort_id: string | null}, [string, string | null]>(
        `SELECT m.id AS review_model_id, e.id AS review_effort_id FROM parax_agent_models m
        LEFT JOIN parax_agent_model_efforts e ON m.id = e.agent_model_id WHERE m.code = ? AND e.effort IS ?`,
    ).get(code, effort);
    expect(ids).not.toBeNull();
    return {...ids!, review_model_manual: modelManual, review_effort_manual: effortManual};
}

/**
 * 读取宿主当前的复核选择
 * @param db 测试连接
 * @param host 宿主代码
 */
function route(db: Database, host: AgentName) {
    return db.query<AgentRow, [string]>("SELECT * FROM parax_agents WHERE code = ?").get(host)!;
}

test("versions use fresh CLI output, strip Claude parent flags and leave a cold home untouched", () => {
    env.CLAUDECODE = "1";
    env.CLAUDE_CODE_ENTRYPOINT = "cli";
    cli("claude", "--version", '[ -z "$CLAUDECODE$CLAUDE_CODE_ENTRYPOINT" ] || exit 92\necho "Claude 1.2.3-beta.2"');
    cli("codex", "--version", 'echo "Codex v4.5.6+build-7"');
    cli("agy", "--version", 'printf "\\n  Preview build  \\nnext line"');
    const files = readdirSync(sandbox, {recursive: true});
    expect(AGENT_NAMES.map(agent => probeAgentVersion(agent, env))).toEqual([
        {agent: "codex", installed: true, version: "4.5.6+build-7", error: null},
        {agent: "claude", installed: true, version: "1.2.3-beta.2", error: null},
        {agent: "agy", installed: true, version: "Preview build", error: null},
    ]);
    cli("codex", "--version", "echo 7.8.9");
    expect(probeAgentVersion("codex", env).version).toBe("7.8.9");
    expect(env.CLAUDECODE).toBe("1");
    expect(readdirSync(sandbox, {recursive: true})).toEqual(files);
});

test("a missing CLI, empty output and a nonzero exit have distinct results", () => {
    expect(probeAgentVersion("agy", env)).toEqual({agent: "agy", installed: false, version: null, error: null});
    cli("agy", "--version", "echo");
    expect(probeAgentVersion("agy", env).error).toMatch(/parse agy version/);
    cli("agy", "--version", "exit 17");
    expect(probeAgentVersion("agy", env).error).toContain("17");
});

test("a five-second timeout and a CLI error do not block the remaining version query", () => {
    cli("codex", "--version", "exec /bin/sleep 20");
    cli("claude", "--version", "echo broken >&2; exit 3");
    cli("agy", "--version", "echo 1.0.0");
    expect(AGENT_NAMES.map(agent => probeAgentVersion(agent, env))).toEqual([
        {agent: "codex", installed: true, version: null, error: "codex --version timed out after 5000ms"},
        {agent: "claude", installed: true, version: null, error: "broken"},
        {agent: "agy", installed: true, version: "1.0.0", error: null},
    ]);
}, 10_000);

test("first save seeds the three dictionaries once and chooses the first listed model by priority", () => {
    publish({...model("hidden"), visibility: "hide", priority: 0}, {...model("slow", ["high", "medium"], "unknown"), priority: 2},
        {...model("first", ["low", "medium", "high"], " HIGH "), display_name: "First model"}, model("tie", ["max", "low"]));
    cli("agy", "models", `echo loading >&2
        echo call >> "$HOME/calls"
        printf 'plain\\tPlain Model\\r\\nvariant-XHIGH\\tLocked\\norchestrator\\n\\tNo code\\n'`);
    withParaxDb(root, db => {
        expect(db.query("SELECT * FROM parax_local_state").all()).toEqual([]);
        ensureAgentCatalog(db, env);
        expect(db.query("SELECT code, display_name, is_default FROM parax_agent_models WHERE code IN ('hidden','first','plain','orchestrator','loading','') ORDER BY code").all()).toEqual([
            {code: "first", display_name: "First model", is_default: 1},
            {code: "orchestrator", display_name: "orchestrator", is_default: 0},
            {code: "plain", display_name: "Plain Model", is_default: 1},
        ]);
        expect(db.query(`SELECT m.code, e.effort FROM parax_agent_models m LEFT JOIN parax_agent_model_efforts e
            ON e.agent_model_id = m.id AND e.is_default = 1 WHERE m.code IN ('slow','tie','plain','variant-XHIGH','orchestrator')
            ORDER BY m.code`).all()).toEqual([
            {code: "orchestrator", effort: null}, {code: "plain", effort: "medium"}, {code: "slow", effort: "medium"},
            {code: "tie", effort: "max"}, {code: "variant-XHIGH", effort: null},
        ]);
        expect(db.query(`SELECT e.effort FROM parax_agent_model_efforts e JOIN parax_agent_models m ON m.id = e.agent_model_id
            WHERE m.code IN ('variant-XHIGH','orchestrator')`).all()).toEqual([]);
        const before = snapshot(db);
        expect(before.hosts).toHaveLength(3);
        publish(model("replacement"));
        ensureAgentCatalog(db, env);
        expect(snapshot(db)).toEqual(before);
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    });
    expect(readExternalRoutes(root)).toEqual([
        {host: "codex", target: "claude", model: "claude-opus-5", effort: "medium", modelManual: 0, effortManual: 0},
        {host: "claude", target: "codex", model: "first", effort: "high", modelManual: 0, effortManual: 0},
        {host: "agy", target: "codex", model: "first", effort: "high", modelManual: 0, effortManual: 0},
    ]);
    expect(readFileSync(join(sandbox, "calls"), "utf8")).toBe("call\n");
});

test("cold refresh fetches the target once, seeds missing peers and never substitutes a missing target", () => {
    cli("agy", "models", 'echo call >> "$HOME/calls"; echo orchestrator');
    withParaxDb(root, db => {
        expect(() => refreshAgentCatalog(db, "codex", env)).toThrow(/codex: .*ENOENT/);
        expect(db.query("SELECT * FROM parax_local_state").all()).toEqual([]);
        const result = refreshAgentCatalog(db, "agy", env);
        expect(result.map(group => group.agent)).toEqual([...AGENT_NAMES]);
        expect(readFileSync(join(sandbox, "calls"), "utf8")).toBe("call\n");
        expect(route(db, "agy")).toMatchObject(choice(db, "gpt-6.3-astra", "medium", 0, 0));
        const efforts = db.query<{effort: string}, []>(`SELECT e.effort FROM parax_agent_model_efforts e
            JOIN parax_agent_models m ON m.id = e.agent_model_id WHERE m.code = 'claude-opus-5'`).all();
        expect(efforts.map(row => row.effort).sort(compareEfforts)).toEqual(["low", "medium", "high", "xhigh", "max"]);
    });
});

test("an all-hidden cache rejects the seed and a failed AGY seed falls back without inventing efforts", () => {
    env.CODEX_HOME = " ";
    mkdirSync(join(sandbox, ".codex"));
    cache = join(sandbox, ".codex", "models_cache.json");
    publish({...model("codex-auto-review"), visibility: "hide"}, {...model("private"), visibility: "hide"});
    cli("agy", "models", "exit 2");
    withParaxDb(root, db => {
        expect(() => ensureAgentCatalog(db, env)).toThrow("codex: Empty model list");
        publish(model("listed"));
        ensureAgentCatalog(db, env);
        expect(route(db, "claude")).toMatchObject(choice(db, "listed", null, 0, 0));
        expect(db.query("SELECT id FROM parax_agent_models WHERE code IN ('codex-auto-review', 'private')").all()).toEqual([]);
        setExternalRoute(db, "codex", "agy");
        expect(route(db, "codex")).toMatchObject(choice(db, "orchestrator", null, 0, 0));
    });
});

test("an all-hidden refresh preserves the catalog and manual review route without writes", () => {
    publish(model("pinned", ["high"]));
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        setExternalRoute(db, "claude", "codex", choice(db, "pinned", "high", 1, 1));
        const before = snapshot(db);
        publish({...model("private"), visibility: "hide"});
        expect(() => refreshAgentCatalog(db, "codex", env)).toThrow("codex: Empty model list");
        expect(snapshot(db)).toEqual(before);
    });
});

test("source errors and duplicate normalized keys preserve every old row without a single write", () => {
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        const before = snapshot(db);
        expect(() => refreshAgentCatalog(db, "codex", env)).toThrow(/codex: .*ENOENT/);
        expect(() => refreshAgentCatalog(db, "agy", env)).toThrow(/agy: .*not found/);
        writeFileSync(cache, "{");
        expect(() => refreshAgentCatalog(db, "codex", env)).toThrow(/codex: .*JSON/);
        writeFileSync(cache, JSON.stringify({models: [{...model("broken"), visibility: ["list"]}]}));
        expect(() => refreshAgentCatalog(db, "codex", env)).toThrow(/codex: Invalid visibility/);
        publish({...model("codex-auto-review"), visibility: "hide"});
        expect(() => refreshAgentCatalog(db, "codex", env)).toThrow(/codex: Empty/);
        publish(model("sample"), model(" SAMPLE "));
        expect(() => refreshAgentCatalog(db, "codex", env)).toThrow(/codex: Duplicate model/);
        publish(model("sample", ["low", " LOW "]));
        expect(() => refreshAgentCatalog(db, "codex", env)).toThrow(/codex: Duplicate effort/);
        cli("agy", "models", "echo offline >&2; exit 7");
        expect(() => refreshAgentCatalog(db, "agy", env)).toThrow("agy: offline");
        cli("agy", "models", "echo loading >&2");
        expect(() => refreshAgentCatalog(db, "agy", env)).toThrow(/agy: Empty/);
        publish(model("new"));
        cli("agy", "models", 'printf "new\\n NEW \\n"');
        expect(() => refreshAgentCatalog(db, "all", env)).toThrow(/agy: Duplicate model/);
        expect(snapshot(db)).toEqual(before);
    });
});

test("AGY model discovery times out after fifteen seconds and keeps the old catalog", () => {
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        const before = snapshot(db);
        cli("agy", "models", "exec /bin/sleep 30");
        expect(() => refreshAgentCatalog(db, "agy", env)).toThrow(/agy models timed out after 15000ms/);
        expect(snapshot(db)).toEqual(before);
    });
}, 22_000);

test("both defaults switch among retained rows and a manual effort follows the new model by name", () => {
    publish(model("alpha", ["high", "low"], "low"), model("beta", ["low", "HiGH", "medium"]));
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        const original = choice(db, "alpha", "high", 0, 1);
        setExternalRoute(db, "claude", "codex", original);
        const target = choice(db, "beta", "HiGH", 0, 1);
        const following = choice(db, "beta", "low", 0, 0);
        const other = route(db, "codex");
        publish(model(" BETA ", ["low", "HiGH", "medium"], "low"), model("alpha", ["high", "low"], "high"));
        const [result] = refreshAgentCatalog(db, "codex", env);
        expect(result).toMatchObject({agent: "codex", models: {added: 0, updated: 2, deleted: 0}, efforts: {added: 0, updated: 4, deleted: 0}});
        expect(result!.migrations).toContainEqual({host: "claude",
            from: {model: "alpha", effort: "high", modelManual: 0, effortManual: 1},
            to: {model: "BETA", effort: "HiGH", modelManual: 0, effortManual: 1}});
        expect(route(db, "claude")).toMatchObject(target);
        expect(target.review_effort_id).not.toBe(original.review_effort_id);
        expect(route(db, "agy")).toMatchObject(following);
        expect(route(db, "codex")).toEqual(other);
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
        const before = snapshot(db);
        expect(refreshAgentCatalog(db, "codex", env)).toEqual([{agent: "codex", models: {added: 0, updated: 0, deleted: 0},
            efforts: {added: 0, updated: 0, deleted: 0}, migrations: []}]);
        expect(snapshot(db)).toEqual(before);
    });
});

test("a pinned model keeps valid manual efforts, tracks defaults and falls back when its effort disappears", () => {
    publish(model("alpha", ["low", "high"], "low"));
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        const pinned = choice(db, "alpha", "high", 1, 1);
        setExternalRoute(db, "claude", "codex", pinned);
        setExternalRoute(db, "agy", "codex", choice(db, "alpha", "low", 1, 0));
        const unchanged = route(db, "claude");
        publish(model("beta", ["high"]), model("alpha", ["low", "high", "medium"]));
        refreshAgentCatalog(db, "codex", env);
        expect(route(db, "claude")).toEqual(unchanged);
        const automatic = choice(db, "alpha", "medium", 1, 0);
        expect(route(db, "agy")).toMatchObject(automatic);
        publish(model("beta", ["high"]), model("alpha", ["medium"]));
        const [result] = refreshAgentCatalog(db, "codex", env);
        expect(result!.efforts.deleted).toBe(2);
        expect(result!.migrations.map(item => item.host)).toEqual(["claude"]);
        expect(route(db, "claude")).toMatchObject(automatic);
        expect(db.query("SELECT id FROM parax_agent_model_efforts WHERE id = ?").get(pinned.review_effort_id)).toBeNull();
        publish(model("beta", ["high"]), model("alpha"));
        refreshAgentCatalog(db, "codex", env);
        expect(route(db, "claude")).toMatchObject(choice(db, "alpha", null, 1, 0));
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    });
});

for (const levels of [["medium"], []]) {
    test(`an effort-only choice falls back on a new default with ${levels.length} unmatched efforts`, () => {
        publish(model("alpha", ["high"]));
        withParaxDb(root, db => {
            ensureAgentCatalog(db, env);
            setExternalRoute(db, "claude", "codex", choice(db, "alpha", "high", 0, 1));
            publish(model("beta", levels), model("alpha", ["high"]));
            const [result] = refreshAgentCatalog(db, "codex", env);
            expect(route(db, "claude")).toMatchObject(choice(db, "beta", levels[0] ?? null, 0, 0));
            expect(result!.migrations.find(item => item.host === "claude")!.to.effortManual).toBe(0);
            expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
        });
    });
}

test("refresh all clears both flags for retired models before deleting their efforts and models", () => {
    publish(model("retired", ["high"]));
    cli("agy", "models", "echo general");
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        const old = choice(db, "retired", "high", 1, 1);
        setExternalRoute(db, "claude", "codex", old);
        setExternalRoute(db, "agy", "codex", {...old, review_model_manual: 0});
        setExternalRoute(db, "codex", "agy", choice(db, "general", "high", 1, 1));
        publish(model("current", ["high", "medium"]));
        cli("agy", "models", "echo new-low");
        const results = refreshAgentCatalog(db, "all", env);
        expect(results[0]).toMatchObject({agent: "codex", models: {added: 1, updated: 0, deleted: 1}, efforts: {added: 2, updated: 0, deleted: 1}});
        expect(results[0]!.migrations.map(item => item.host).sort()).toEqual(["agy", "claude"]);
        const target = choice(db, "current", "medium", 0, 0);
        expect(route(db, "claude")).toMatchObject(target);
        expect(route(db, "agy")).toMatchObject(target);
        expect(route(db, "codex")).toMatchObject(choice(db, "new-low", null, 0, 0));
        expect(db.query("SELECT id FROM parax_agent_models WHERE code IN ('retired', 'general')").all()).toEqual([]);
        expect(db.query("SELECT id FROM parax_agent_model_efforts WHERE agent_model_id = ?").all(old.review_model_id)).toEqual([]);
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    });
});

test("a write failure in the last catalog rolls back changes to the whole batch", () => {
    publish(model("original"));
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        db.run("CREATE UNIQUE INDEX test_display ON parax_agent_models(display_name)");
        const before = snapshot(db);
        publish(model("replacement"));
        cli("agy", "models", 'printf "one\\tSame\\ntwo\\tSame\\n"');
        expect(() => refreshAgentCatalog(db, "all", env)).toThrow(/UNIQUE constraint failed: parax_agent_models.display_name/);
        const after = snapshot(db);
        expect(after.hosts).toEqual(before.hosts);
        expect(after.models).toEqual(before.models);
        expect(after.efforts).toEqual(before.efforts);
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    });
});

for (const [field, value] of [["priority", "bad"], ["default_reasoning_level", 1]] as const) {
    test(`a malformed Codex ${field} reports its source and preserves every row`, () => {
        publish(model("beta", ["medium"]));
        withParaxDb(root, db => {
            ensureAgentCatalog(db, env);
            const before = snapshot(db);
            writeFileSync(cache, JSON.stringify({models: [{...model("alpha", ["medium"]), [field]: value}, model("beta")]}));
            expect(() => refreshAgentCatalog(db, "codex", env)).toThrow(/codex: .+/);
            expect(snapshot(db)).toEqual(before);
        });
    });
}

test("AGY orchestrator variants remain selectable with zero effort rows", () => {
    const variants = ["gemini-pro-orchestrator", "gemini-pro-orchestrator-neon", "gemini-pro-orchestrator-argon"];
    cli("agy", "models", `printf '%s\\n' ${variants.join(" ")}`);
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        expect(db.query(`SELECT m.code, count(e.id) AS levels FROM parax_agent_models m
            JOIN parax_agents a ON a.id = m.agent_id LEFT JOIN parax_agent_model_efforts e ON e.agent_model_id = m.id
            WHERE a.code = 'agy' GROUP BY m.id ORDER BY m.code`).all()).toEqual(variants.sort().map(code => ({code, levels: 0})));
    });
});

test("AGY generic models offer six efforts with medium as the sole default", () => {
    cli("agy", "models", "echo gemini-pro");
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        const levels = db.query<{effort: string; is_default: number}, []>(`SELECT e.effort, e.is_default
            FROM parax_agent_model_efforts e JOIN parax_agent_models m ON m.id = e.agent_model_id WHERE m.code = 'gemini-pro'`).all();
        expect(levels.map(row => row.effort).sort(compareEfforts)).toEqual(["none", "low", "medium", "high", "xhigh", "max"]);
        expect(levels.filter(row => row.is_default)).toEqual([{effort: "medium", is_default: 1}]);
    });
});

test("Codex effort order places ultra and persistent after max and before unknown levels", () => {
    const levels = ["unknown", "persistent", "ultra", "max", "xhigh", "high", "medium", "low", "minimal", "none"];
    expect(levels.sort(compareEfforts)).toEqual(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent", "unknown"]);
});

test("a listed Codex model cannot hide malformed visibility on a pinned model", () => {
    const alpha = model("alpha", ["high"]);
    const beta = model("beta", ["medium"]);
    publish(alpha, beta);
    withParaxDb(root, db => {
        ensureAgentCatalog(db, env);
        setExternalRoute(db, "claude", "codex", choice(db, "alpha", "high", 1, 1));
        const before = snapshot(db);
        writeFileSync(cache, JSON.stringify({models: [{...alpha, visibility: ["list"]}, beta]}));
        expect(() => refreshAgentCatalog(db, "codex", env)).toThrow(/codex: Invalid visibility for alpha/);
        expect(snapshot(db)).toEqual(before);
    });
});
