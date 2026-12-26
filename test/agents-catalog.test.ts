/**
 * @fileoverview 用隔离的假命令和缓存验证实时版本、目录刷新和复核选择
 */
import {afterEach, beforeEach, expect, spyOn, test} from "bun:test";
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readExternalRoutes} from "../lib/agents/routes";
import {compareEfforts, prepareAgentCatalog, previewAgentCatalog, probeAgentVersion, readAgentCatalog} from "../lib/agents/catalog";
import {AGENT_NAMES, type AgentName} from "../lib/agents/driver";
import {applyConfigChanges} from "../lib/config/store";
import {withParaxDb, withParaxDbReadOnly, type AgentModelRow} from "../lib/db";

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
 * 连同审计列读取三张表
 */
function snapshot() {
    return withParaxDbReadOnly(root, db => ({hosts: db.query("SELECT * FROM parax_agents").all(),
        models: db.query<AgentModelRow, []>("SELECT * FROM parax_agent_models").all(), efforts: db.query("SELECT * FROM parax_agent_model_efforts").all()}), "snapshot");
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

/**
 * 在库外准备本次候选
 * @param scope 主动刷新范围，留空时只补未初始化的工具
 */
function prepare(scope?: AgentName | "all") {
    return prepareAgentCatalog(scope, withParaxDbReadOnly(root, readAgentCatalog, "snapshot") ?? [], env);
}

/**
 * 用生产保存入口提交一次主动刷新
 * @param refresh 工具范围
 */
async function refresh(refresh: AgentName | "all") {
    const catalogs = await prepare(refresh);
    const preview = previewAgentCatalog(root, catalogs);
    const result = applyConfigChanges([], env, {refresh, catalogs});
    expect(result).toEqual(preview);
    return result!;
}

/**
 * 写入用户级假配置
 * @param values 本次声明的环境变量
 */
function settings(values: Record<string, unknown>) {
    const dir = env.CLAUDE_CONFIG_DIR || join(sandbox, ".claude");
    mkdirSync(dir, {recursive: true});
    writeFileSync(join(dir, "settings.json"), JSON.stringify({env: values}));
}

/**
 * 只替换网页请求，保留真实响应读体和解析
 * @param data 首次响应内容
 */
function http(data: unknown) {
    return spyOn(globalThis, "fetch").mockResolvedValue(Response.json(data));
}

test("initialization discovers visible models once, orders defaults and keeps every route on follow", async () => {
    publish({...model("hidden"), visibility: "hide", priority: 0}, {...model("slow", ["high", "medium"], "unknown"), priority: 2},
        {...model("first", ["low", "medium", "high"], " HIGH "), display_name: "First model"}, model("tie", ["max", "low"]), model("flat"));
    writeFileSync(join(bin, "agy"), `#!/bin/sh
echo "$1" >> "$HOME/calls"
case "$1" in
models) echo loading >&2; printf 'plain\tPlain Model\r\nsecond\nvariant-XHIGH\tLocked\norchestrator\ngemini-pro-orchestrator-neon\n\tNo code\n' ;;
--help) printf '  --effort string  Reasoning (low|medium|dynamic)\n  --other (bad, worse)\n' ;;
esac`, {mode: 0o755});
    const catalogs = await prepare();
    applyConfigChanges([], env, {catalogs, reviews: [{host: "claude", target: "codex"}]});
    const before = snapshot()!;
    expect(before.hosts).toHaveLength(3);
    expect(before.hosts).toContainEqual(expect.objectContaining({code: "codex", display_name: "OpenAI Codex CLI"}));
    expect(before.hosts).toContainEqual(expect.objectContaining({code: "agy", display_name: "Google Antigravity"}));
    expect(before.models).toHaveLength(9);
    expect(before.models).toContainEqual(expect.objectContaining({code: "first", display_name: "First model", is_default: 1}));
    expect(before.models).toContainEqual(expect.objectContaining({code: "plain", display_name: "Plain Model", is_default: 1}));
    withParaxDbReadOnly(root, db => {
        expect(db.query<{code: string; effort: string | null}, []>(`SELECT m.code, e.effort FROM parax_agent_models m LEFT JOIN parax_agent_model_efforts e
            ON e.agent_model_id = m.id AND e.is_default = 1 ORDER BY m.code`).all().map(row => [row.code, row.effort])).toEqual([
            ["first", "high"], ["flat", null], ["gemini-pro-orchestrator-neon", null], ["orchestrator", null], ["plain", "medium"],
            ["second", "medium"], ["slow", "medium"], ["tie", "max"], ["variant-XHIGH", null],
        ]);
        expect(db.query("SELECT code FROM parax_agent_models WHERE effort_fixed = 1 ORDER BY code").values().flat())
            .toEqual(["flat", "gemini-pro-orchestrator-neon", "orchestrator", "variant-XHIGH"]);
        expect(readAgentCatalog(db).find(row => row.agent === "agy")!.models.filter(m => !m.effort_fixed)
            .map(m => m.efforts.map(e => e.effort))).toEqual([["low", "medium", "dynamic"], ["low", "medium", "dynamic"]]);
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    });
    publish(model("replacement"));
    expect(await prepare()).toEqual([]);
    expect(snapshot()).toEqual(before);
    expect(readExternalRoutes(root).map(row => [row.target, row.model, row.effort])).toEqual([
        ["claude", null, null], ["codex", null, null], ["codex", null, null],
    ]);
    expect(readFileSync(join(sandbox, "calls"), "utf8")).toBe("models\n--help\n");
});

test("Claude reads the effort list from a continuation line on stdout", async () => {
    env.ANTHROPIC_API_KEY = "fixture";
    using request = http({data: [{id: "proxy"}]});
    cli("claude", "--help", `echo '  --effort <level>  Effort level for the current session
                    (low, medium, high, xhigh, max)
  --model <model>  Model to use'`);
    const [list] = await prepare("claude");
    expect(request).toHaveBeenCalledTimes(1);
    expect(list!.models[0]!.efforts.map(row => row.effort)).toEqual(["low", "medium", "high", "xhigh", "max"]);
});

test("AGY reads the effort list from stderr-only help", async () => {
    writeFileSync(join(bin, "agy"), `#!/bin/sh
case "$1" in
models) echo plain ;;
--help) printf 'Flags:\n  --effort string  Reasoning effort (none, low, medium, high, xhigh, max)\n  -h, --help  Show help\n' >&2 ;;
esac`, {mode: 0o755});
    const [list] = await prepare("agy");
    expect(list!.models[0]!.efforts.map(row => row.effort)).toEqual(["none", "low", "medium", "high", "xhigh", "max"]);
});

test.each(["exit 3", "echo '--other (low, high)'", "echo '--effort (default: low)'", "echo '--effort (low, LOW)'",
    "printf '  --effort string  Reasoning effort\\n  -f, --format (text, json)'"])("AGY help failure or drift keeps unknown efforts: %s", async help => {
    writeFileSync(join(bin, "agy"), `#!/bin/sh\nif [ "$1" = models ]; then echo plain; else ${help}; fi`, {mode: 0o755});
    await refresh("agy");
    expect(snapshot()!.models).toMatchObject([{code: "plain", effort_fixed: 0}]);
    expect(snapshot()!.efforts).toEqual([]);
});

test("a cold single refresh ignores broken peers and initialization later attempts only those peers", async () => {
    cli("agy", "models", 'echo call >> "$HOME/calls"; echo orchestrator');
    writeFileSync(cache, "{");
    expect((await refresh("agy")).map(group => group.agent)).toEqual(["agy"]);
    expect(snapshot()!.hosts).toMatchObject([{code: "codex", catalog_initialized: 0}, {code: "claude", catalog_initialized: 0},
        {code: "agy", catalog_initialized: 1}]);
    await expect(prepare()).rejects.toThrow(/codex: .*JSON/);
    publish({...model("secret"), visibility: "hide"});
    const catalogs = await prepare();
    expect(catalogs.map(list => [list.agent, list.models])).toEqual([["codex", []], ["claude", []]]);
    applyConfigChanges([], env, {catalogs, reviews: [{host: "codex", target: "claude", effort: "high"}]});
    expect(await prepare()).toEqual([]);
    expect(readFileSync(join(sandbox, "calls"), "utf8")).toBe("call\n");
});

test("zero candidates and unavailable sources are initialized once without invented defaults", async () => {
    cli("agy", "models", "exit 2");
    const catalogs = await prepare();
    expect(catalogs.map(list => list.models)).toEqual([[], [], []]);
    applyConfigChanges([], env, {catalogs, reviews: [{host: "codex", target: "agy", effort: "custom"}]});
    expect(await prepare()).toEqual([]);
    expect(snapshot()!.models).toEqual([]);
    expect(readExternalRoutes(root)[0]).toEqual({host: "codex", target: "agy", model: null, effort: "custom"});
});

test("Claude GET uses grouped user credentials, native paging and one help lookup only for undisclosed efforts", async () => {
    env.CLAUDE_CONFIG_DIR = join(sandbox, "user");
    env.ANTHROPIC_API_KEY = "shell-key";
    env.ANTHROPIC_BASE_URL = "https://shell.test";
    env.CLAUDE_CODE_USE_VERTEX = "1";
    settings({ANTHROPIC_AUTH_TOKEN: "token", ANTHROPIC_API_KEY: "other", ANTHROPIC_BASE_URL: "https://gateway.test/anthropic/v1/",
        CLAUDE_CODE_USE_VERTEX: "0", CLAUDE_CODE_USE_BEDROCK: ""});
    cli("claude", "--help", `echo call >> "$HOME/calls"; echo '  --effort <level>  Effort (choices: "low", "turbo")'`);
    using request = http({data: [{id: "proxy"}, {id: "other", capabilities: null}]});
    request.mockResolvedValueOnce(Response.json({has_more: true, last_id: "next id", data: [
        {id: "native", display_name: "Native", capabilities: {effort: {supported: true, high: {supported: true}, low: {supported: false}}}},
        {id: "fixed", capabilities: {effort: {supported: false}}},
    ]}));
    await refresh("claude");
    expect(request.mock.calls.map(([url]) => String(url))).toEqual(["https://gateway.test/anthropic/v1/models", "https://gateway.test/anthropic/v1/models?after_id=next+id"]);
    for (const [, options] of request.mock.calls) {
        expect(options!.method).toBe("GET");
        expect(options!.redirect).toBe("error");
        expect(options!.signal).toBeInstanceOf(AbortSignal);
        expect(Object.fromEntries(new Headers(options!.headers))).toEqual({authorization: "Bearer token", "anthropic-version": "2023-06-01"});
        expect(options!.signal).toBe(request.mock.calls[0]![1]!.signal);
    }
    expect(readFileSync(join(sandbox, "calls"), "utf8")).toBe("call\n");
    const rows = withParaxDbReadOnly(root, readAgentCatalog)!.find(row => row.agent === "claude")!.models;
    expect(rows.map(m => [m.code, m.display_name, m.effort_fixed, m.efforts.map(e => e.effort)])).toEqual([
        ["native", "Native", 0, ["high"]], ["fixed", "fixed", 1, []], ["other", "other", 0, ["low", "turbo"]], ["proxy", "proxy", 0, ["low", "turbo"]],
    ]);
    expect(JSON.stringify(snapshot())).not.toMatch(/gateway.test|shell-key|token/);
});

test("Desktop prefers the process group then user settings; compatible lists use after and retain the path prefix", async () => {
    env.CLAUDE_CODE_ENTRYPOINT = "claude-desktop";
    env.ANTHROPIC_AUTH_TOKEN = "desktop";
    env.ANTHROPIC_BASE_URL = "https://desktop.test/anthropic/";
    settings({ANTHROPIC_API_KEY: "user-key"});
    using request = http({data: [{id: "second"}]});
    request.mockResolvedValueOnce(Response.json({object: "list", data: [{id: "first"}], last_id: "first", has_more: true}));
    const [list] = await prepare("claude");
    expect(list!.models).toMatchObject([{code: "first", effort_fixed: 0, efforts: []}, {code: "second", effort_fixed: 0, efforts: []}]);
    expect(request.mock.calls.map(([url]) => String(url))).toEqual(["https://desktop.test/anthropic/v1/models", "https://desktop.test/anthropic/v1/models?after=first"]);
    expect(new Headers(request.mock.calls[0]![1]!.headers).get("authorization")).toBe("Bearer desktop");
    delete env.ANTHROPIC_AUTH_TOKEN;
    delete env.ANTHROPIC_BASE_URL;
    request.mockResolvedValueOnce(Response.json({data: [{id: "user"}]}));
    await prepare("claude");
    expect(String(request.mock.calls[2]![0])).toBe("https://api.anthropic.com/v1/models");
    expect(new Headers(request.mock.calls[2]![1]!.headers).get("x-api-key")).toBe("user-key");
});

test("Desktop ignores a blank secondary URL when the process supplies credentials", async () => {
    env.CLAUDE_CODE_ENTRYPOINT = "claude-desktop";
    env.ANTHROPIC_API_KEY = "fixture";
    settings({ANTHROPIC_BASE_URL: "   "});
    using request = http({data: [{id: "native"}]});
    await prepare("claude");
    expect(String(request.mock.calls[0]![0])).toBe("https://api.anthropic.com/v1/models");
});

test("cloud switches, missing credentials, split proxy settings and broken files never send a request", async () => {
    using request = http({data: []});
    await expect(prepare("claude")).rejects.toThrow(/credentials/);
    env.ANTHROPIC_API_KEY = "process-key";
    for (const flag of ["BEDROCK", "VERTEX", "FOUNDRY", "ANTHROPIC_AWS", "ANTHROPIC_GOOGLE_CLOUD"]) {
        settings({[`CLAUDE_CODE_USE_${flag}`]: "1"});
        await expect(prepare("claude")).rejects.toThrow(/cloud/i);
    }
    for (const entry of ["cli", "claude-desktop"]) {
        env.CLAUDE_CODE_ENTRYPOINT = entry;
        settings({ANTHROPIC_BASE_URL: "https://proxy.test"});
        await expect(prepare("claude")).rejects.toThrow(/together/);
        settings({ANTHROPIC_BASE_URL: 42});
        await expect(prepare("claude")).rejects.toThrow(/^claude: Invalid user settings$/);
    }
    delete env.ANTHROPIC_API_KEY;
    env.ANTHROPIC_BASE_URL = "https://proxy.test";
    settings({ANTHROPIC_API_KEY: "user-key"});
    await expect(prepare("claude")).rejects.toThrow(/together/);
    writeFileSync(join(sandbox, ".claude/settings.json"), "broken secret");
    await expect(prepare("claude")).rejects.toThrow(/^claude: Invalid user settings$/);
    expect(request).not.toHaveBeenCalled();
});

test("failed initial HTTP and empty lists yield zero candidates without skipping the next explicit refresh", async () => {
    env.ANTHROPIC_API_KEY = "fixture";
    using request = http({data: []});
    request.mockRejectedValueOnce(new Error("unavailable"));
    const catalogs = await prepare();
    expect(catalogs.find(row => row.agent === "claude")?.models).toEqual([]);
    applyConfigChanges([], env, {catalogs, reviews: [{host: "agy", target: "claude"}]});
    expect(await prepare()).toEqual([]);
    await expect(refresh("claude")).rejects.toThrow("claude: Empty model list");
    expect(request).toHaveBeenCalledTimes(2);
});

test("Claude failures are redacted and reject the complete refresh including broken later pages", async () => {
    env.ANTHROPIC_API_KEY = "sensitive";
    env.ANTHROPIC_BASE_URL = "https://secret.test";
    using request = http({data: [{id: "original"}]});
    await refresh("claude");
    const before = snapshot();
    for (const bad of [[], {data: []}, {data: [{id: " "}]}, {data: [{id: 7}]}, {data: [{id: "secret"}], has_more: true}]) {
        request.mockResolvedValueOnce(Response.json(bad));
        await expect(refresh("claude")).rejects.toThrow(/^claude: (Invalid model list|Empty model list)$/);
    }
    const page = {data: [{id: "replacement"}], has_more: true, last_id: "x"};
    request.mockResolvedValueOnce(Response.json(page)).mockResolvedValueOnce(Response.json(page));
    await expect(refresh("claude")).rejects.toThrow("Invalid model list");
    request.mockResolvedValueOnce(Response.json(page)).mockResolvedValueOnce(new Response("sensitive", {status: 403}));
    await expect(refresh("claude")).rejects.toThrow(/^claude: HTTP 403$/);
    request.mockResolvedValueOnce(new Response("broken sensitive"));
    await expect(refresh("claude")).rejects.toThrow(/^claude: Invalid model list$/);
    request.mockRejectedValueOnce(new Error("secret.test sensitive"));
    await expect(refresh("claude")).rejects.toThrow(/^claude: Model request failed$/);
    using timeout = spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    request.mockRejectedValueOnce(new Error("secret.test sensitive"));
    await expect(refresh("claude")).rejects.toThrow(/^claude: Model request timed out$/);
    expect(timeout).toHaveBeenCalledWith(15000);
    expect(snapshot()).toEqual(before);
});

test("duplicate source keys yield empty cold catalogs but fail explicit refresh", async () => {
    env.ANTHROPIC_API_KEY = "fixture";
    const page = {data: [{id: "proxy", capabilities: {effort: {high: {supported: true}, HIGH: {supported: true}}}}]};
    using request = http(page);
    cli("agy", "models", 'printf "variant-low\\n VARIANT-LOW \\n"');
    publish(model("valid"));
    const catalogs = await prepare();
    expect(catalogs.map(list => list.models.map(row => row.code))).toEqual([["valid"], [], []]);
    request.mockResolvedValueOnce(Response.json(page));
    await expect(prepare("claude")).rejects.toThrow(/^claude: Duplicate effort$/);
    await expect(prepare("agy")).rejects.toThrow(/^agy: Duplicate model code$/);
    publish(model("duplicate"), model("DUPLICATE"));
    await expect(prepare()).rejects.toThrow(/^codex: Duplicate model code$/);
});

test("unknown model errors trim both the name and the suggested command without changing case", () => {
    expect(() => applyConfigChanges([], env, {reviews: [{host: "claude", target: "codex", model: "  MyModel  "}]}))
        .toThrow(/^Unknown model for codex: MyModel\. Run parax config model add codex MyModel first$/);
});

test("empty and malformed sources preserve all rows and reject a partial all-source refresh", async () => {
    publish(model("pinned", ["high"]));
    await refresh("codex");
    applyConfigChanges([], env, {reviews: [{host: "claude", target: "codex", model: "pinned", effort: "high"}]});
    const before = snapshot();
    rmSync(cache);
    await expect(refresh("codex")).rejects.toThrow(/codex: .*ENOENT/);
    await expect(refresh("agy")).rejects.toThrow(/agy: .*not found/);
    writeFileSync(cache, "{");
    await expect(refresh("codex")).rejects.toThrow(/codex: .*JSON/);
    for (const [field, value] of [["priority", "bad"], ["visibility", ["list"]], ["default_reasoning_level", 1]] as const) {
        writeFileSync(cache, JSON.stringify({models: [{...model("pinned"), [field]: value}, model("beta")]}));
        await expect(refresh("codex")).rejects.toThrow(/codex: .+/);
    }
    publish({...model("private"), visibility: "hide"});
    await expect(refresh("codex")).rejects.toThrow("codex: Empty model list");
    publish(model("sample"), model(" SAMPLE "));
    await expect(refresh("codex")).rejects.toThrow(/codex: Duplicate model/);
    publish(model("sample", ["low", " LOW "]));
    await expect(refresh("codex")).rejects.toThrow(/codex: Duplicate effort/);
    cli("agy", "models", "echo offline >&2; exit 7");
    await expect(refresh("agy")).rejects.toThrow("agy: offline");
    cli("agy", "models", "echo loading >&2");
    await expect(refresh("agy")).rejects.toThrow(/agy: Empty/);
    publish(model("new"));
    env.ANTHROPIC_API_KEY = "fixture";
    using request = http({data: [{id: "remote"}]});
    cli("agy", "models", 'printf "new\\n NEW \\n"');
    await expect(refresh("all")).rejects.toThrow(/agy: Duplicate model/);
    expect(request).toHaveBeenCalledTimes(1);
    expect(snapshot()).toEqual(before);
});

test("AGY discovery times out after fifteen seconds without creating state", async () => {
    cli("agy", "models", "exec /bin/sleep 30");
    await expect(refresh("agy")).rejects.toThrow(/agy models timed out after 15000ms/);
    expect(snapshot()).toBeNull();
}, 22_000);

test("changed auto rows are physically replaced with stable keys; identical refresh writes nothing", async () => {
    publish(model("alpha", ["high", "low"], "low"), model("beta", ["low", "HiGH", "medium"]));
    await refresh("codex");
    applyConfigChanges([], env, {reviews: [{host: "claude", target: "codex", model: "beta", effort: "high"},
        {host: "agy", target: "codex", effort: "custom"}]});
    const before = snapshot()!;
    withParaxDb(root, db => db.run(`CREATE TABLE deleted (name TEXT);
        CREATE TRIGGER record_models AFTER DELETE ON parax_agent_models BEGIN INSERT INTO deleted VALUES (old.code); END;
        CREATE TRIGGER record_efforts AFTER DELETE ON parax_agent_model_efforts BEGIN INSERT INTO deleted VALUES (old.effort); END`));
    publish(model(" BETA ", ["low", "HiGH", "medium"], "low"), model("alpha", ["high", "low"], "high"));
    expect(await refresh("codex")).toEqual([{agent: "codex", models: {added: 0, updated: 2, deleted: 0},
        efforts: {added: 0, updated: 4, deleted: 0}, migrations: []}]);
    const after = snapshot()!;
    expect(after.hosts).toEqual(before.hosts);
    expect(after.models[0]).toMatchObject({id: before.models[1]!.id, code: "BETA", created_at: before.models[1]!.created_at});
    expect(readExternalRoutes(root).slice(1)).toMatchObject([{model: "BETA", effort: "HiGH"}, {model: null, effort: "custom"}]);
    expect(await refresh("codex")).toEqual([{agent: "codex", models: {added: 0, updated: 0, deleted: 0},
        efforts: {added: 0, updated: 0, deleted: 0}, migrations: []}]);
    expect(snapshot()).toEqual(after);
    expect(withParaxDbReadOnly(root, db => db.query("SELECT * FROM deleted").all())).toHaveLength(7);
});

test("retiring one level clears only that effort; retiring a model clears every referencing host", async () => {
    publish(model("alpha", ["low", "high"]));
    await refresh("codex");
    applyConfigChanges([], env, {reviews: [{host: "claude", target: "codex", model: "alpha", effort: "high"},
        {host: "agy", target: "codex", model: "alpha"}]});
    publish(model("beta", ["high"]), model("alpha", ["low", "high", "medium"]));
    expect((await refresh("codex"))[0]!.migrations).toEqual([]);
    publish(model("beta", ["high"]), model("alpha", ["medium"]));
    expect((await refresh("codex"))[0]!.migrations).toEqual([{host: "claude", from: {model: "alpha", effort: "high"}, to: {model: "alpha", effort: null}}]);
    publish(model("current", ["medium"]));
    cli("agy", "models", "echo new-low");
    env.ANTHROPIC_API_KEY = "fixture";
    using request = http({data: [{id: "remote"}]});
    const results = await refresh("all");
    expect(request).toHaveBeenCalledTimes(1);
    expect(results[0]!.migrations.map(item => item.host).sort()).toEqual(["agy", "claude"]);
    expect(readExternalRoutes(root).slice(1)).toMatchObject([{target: "codex", model: null, effort: null}, {target: "codex", model: null, effort: null}]);
    expect(snapshot()!.efforts).toMatchObject([{effort: "medium"}]);
    expect(withParaxDbReadOnly(root, db => db.query("PRAGMA foreign_key_check").all())).toEqual([]);
});

test("undisclosed capability keeps explicit effort and an explicit fixed capability clears it", async () => {
    env.ANTHROPIC_API_KEY = "fixture";
    using request = http({data: [{id: "proxy"}]});
    await refresh("claude");
    applyConfigChanges([], env, {reviews: [{host: "agy", target: "claude", model: "proxy", effort: "medium"}]});
    request.mockResolvedValueOnce(Response.json({data: [{id: "proxy", display_name: "Proxy"}]}));
    await refresh("claude");
    expect(readExternalRoutes(root)[2]?.effort).toBe("medium");
    request.mockResolvedValueOnce(Response.json({data: [{id: "proxy", capabilities: {effort: {supported: false}}}]}));
    await refresh("claude");
    expect(readExternalRoutes(root)[2]).toMatchObject({target: "claude", model: "proxy", effort: null});
});

test("manual entries win collisions including a fully shadowed automatic list", async () => {
    applyConfigChanges([], env, {model: {action: "add", agent: "codex", code: "Custom"}});
    const manual = snapshot()!.models[0]!;
    publish(model(" CUSTOM ", ["high"]), model("second"));
    await refresh("codex");
    expect(snapshot()!.models).toEqual([manual, expect.objectContaining({code: "second", is_default: 1})]);
    applyConfigChanges([], env, {reviews: [{host: "claude", target: "codex", model: "Custom", effort: "max"}]});
    publish(model("custom", ["low"]));
    expect((await refresh("codex"))[0]!.models).toEqual({added: 0, updated: 0, deleted: 1});
    expect(snapshot()!.models).toEqual([manual]);
    expect(snapshot()!.efforts).toEqual([]);
    expect(readExternalRoutes(root)[1]).toMatchObject({model: "Custom", effort: "max"});
});

test("concurrent initialization skips an already committed peer and keeps its pinned model", async () => {
    publish(model("stale"));
    const catalogs = await prepare();
    publish(model("new"));
    await refresh("codex");
    applyConfigChanges([], env, {reviews: [{host: "claude", target: "codex", model: "new"}]});
    const before = snapshot()!;
    applyConfigChanges([], env, {catalogs, reviews: [{host: "codex", target: "agy"}]});
    expect(snapshot()!.models).toEqual(before.models);
    expect(readExternalRoutes(root)[1]?.model).toBe("new");
});

test("a write failure in the last catalog rolls back every replacement", async () => {
    publish(model("original"));
    await refresh("codex");
    withParaxDb(root, db => db.run("CREATE UNIQUE INDEX test_display ON parax_agent_models(display_name)"));
    const before = snapshot();
    publish(model("replacement"));
    env.ANTHROPIC_API_KEY = "fixture";
    using request = http({data: [{id: "remote"}]});
    cli("agy", "models", 'printf "one\\tSame\\ntwo\\tSame\\n"');
    await expect(refresh("all")).rejects.toThrow(/UNIQUE constraint failed: parax_agent_models.display_name/);
    expect(request).toHaveBeenCalledTimes(1);
    expect(snapshot()).toEqual(before);
});

test("Codex effort order places ultra and persistent after max and before unknown levels", () => {
    const levels = ["unknown", "persistent", "ultra", "max", "xhigh", "high", "medium", "low", "minimal", "none"];
    expect(levels.sort(compareEfforts)).toEqual(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent", "unknown"]);
});
