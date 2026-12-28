/**
 * @fileoverview 用本地命令替身验证外审选择、回执和咨询会话
 */
import {afterAll, afterEach, beforeAll, beforeEach, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {setExternalRoute} from "../lib/agents/routes";
import {withParaxDb, withTransaction} from "../lib/db";

const bin = join(import.meta.dir, "../bin");
const id = "12345678-1234-1234-1234-123456789abc";
const WINDOWS = process.platform === "win32";
let fakeBin: string;
let repo: string;
let env: NodeJS.ProcessEnv;

beforeAll(async () => {
    fakeBin = mkdtempSync(join(tmpdir(), "agent-bin-"));
    for (const name of ["codex", "claude", "agy"]) {
        const script = join(fakeBin, WINDOWS ? `${name}.ts` : name);
        writeFileSync(script, `#!${process.execPath}
/**
 * @fileoverview 记录外审命令并回放对应工具的登录、模型和会话结果
 */
import {appendFileSync, writeFileSync} from "node:fs";
const args = process.argv.slice(2);
appendFileSync("calls", ["${name}", ...args].join(" ") + "\\n");
if (args[0] === "--version") {
    console.log("1.0.0");
    process.exit(0);
}
if (args[0] === "auth" || args[0] === "login") {
    console.log('{"loggedIn":true}');
    process.exit(Number(process.env.LOGIN_EXIT ?? 0));
}
writeFileSync("argv", args.join("\\n") + "\\n");
if ("${name}" === "codex") {
    if (process.env.REJECT_MODEL === "1") {
        console.error("model not supported");
        process.exit(1);
    }
    console.log('{"type":"thread.started","thread_id":"${id}"}');
    console.log('{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}');
    console.log('{"type":"turn.completed"}');
} else if ("${name}" === "claude") {
    console.log('{"type":"result","subtype":"success","result":"answer","session_id":"${id}"}');
} else {
    console.log('{"status":"SUCCESS","response":"answer","conversation_id":"${id}"}');
}
`, {mode: 0o755});
        if (WINDOWS) {
            await Bun.build({entrypoints: [script], compile: {outfile: join(fakeBin, `${name}.exe`)}});
        }
    }
});

afterAll(() => {
    rmSync(fakeBin, {recursive: true, force: true});
});

beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "agent-"));
    mkdirSync(join(repo, "bin"));
    env = {HOME: repo, USERPROFILE: repo, TMPDIR: repo, PATH: `${fakeBin}${delimiter}${process.env.PATH}`, CODEX_API_KEY: "fixture", REPO_ROOT: repo};
    for (const args of [["init", "-b", "main"], ["remote", "add", "origin", "https://github.com/acme/widget.git"]]) {
        expect(Bun.spawnSync(["git", ...args], {cwd: repo, env}).exitCode).toBe(0);
    }
});

afterEach(() => {
    rmSync(repo, {recursive: true, force: true});
});

/**
 * 执行外审入口并核对回执公共字段
 * @param args 本次调用参数
 * @param exit 预期退出码
 */
function call(args: string[], exit = 0) {
    const result = Bun.spawnSync([process.execPath, join(bin, "parax-agent.ts"), ...args],
        {cwd: repo, env, stdin: Buffer.from("question")});
    expect(result.exitCode, result.stderr.toString() + result.stdout.toString()).toBe(exit);
    const receipt = JSON.parse(result.stdout.toString());
    expect(Object.keys(receipt)).toEqual(expect.arrayContaining(["host", "agent", "status", "mode", "agent_text", "trace",
        "tokens", "session_id", "session_saved", "stderr_tail", "malformed_lines", "auth_failed", "exit_code", "reason"]));
    return receipt;
}

test.each([["claude", "codex"], ["agy", "codex"], ["codex", "claude"]] as const)("%s selects %s", (host, agent) => {
    expect(call(["preflight", "--host", host])).toMatchObject({host, agent, status: "ok", exit_code: 0, model: null, effort: null});
    expect(call(["--host", host, "run", "challenge", "high"])).toMatchObject({host, agent, status: "ok", mode: "challenge",
        agent_text: "answer", session_saved: false, auth_failed: false, session_id: id});
});

test.each(["codex", "auto", "other", ""])("rejects invalid target '%s' before probing", (agent) => {
    expect(call(["--host", "codex", "--agent", agent, "review"], 1)).toMatchObject({status: "unavailable", mode: "review"});
    for (const mode of ["challenge", "review", "consult"]) {
        expect(call(["run", mode, "high", "--host", "codex", "--agent", agent], 1)).toMatchObject({status: "unavailable", mode});
    }
    expect(existsSync(join(repo, "calls"))).toBe(false);
});

test("missing or unknown hosts fail before probing", () => {
    for (const args of [["review"], ["--host", "other", "review"]]) {
        expect(call(args, 1)).toMatchObject({status: "unavailable", reason: expect.stringContaining("Unknown host")});
    }
    expect(existsSync(join(repo, "calls"))).toBe(false);
});

test("an explicit target replaces the default without cascading on auth failure", () => {
    const args = ["review", "--host", "claude", "--agent", "agy"];
    expect(call(args)).toMatchObject({agent: "agy", mode: "review", agent_text: "answer"});
    env.LOGIN_EXIT = "1";
    expect(call(args, 1)).toMatchObject({agent: "agy", auth_failed: true, status: "auth_failed"});
    expect(readFileSync(join(repo, "calls"), "utf8").trim().split("\n").map(line => line.split(" ")[0]))
        .toEqual(["agy", "agy", "agy", "agy", "agy"]);
});

test.each(["", "0", "-1", "Infinity", "invalid"])("rejects invalid external timeout '%s' before execution", timeout => {
    env.CODEX_TIMEOUT_MS = timeout;
    expect(call(["review", "--host", "claude"], 1).reason).toBe("CODEX_TIMEOUT_MS must be a positive finite number");
    expect(existsSync(join(repo, "argv"))).toBe(false);
});

test("disabled reviews skip even preflight and never run a CLI", () => {
    expect(Bun.spawnSync([process.execPath, join(bin, "parax-config.ts"), "set", "external_reviews", "disabled"], {env, cwd: repo}).exitCode).toBe(0);
    for (const cmd of ["preflight", "review"]) {
        expect(call([cmd, "--host", "codex"], 1)).toMatchObject({agent: "claude", status: "unavailable",
            reason: "external_reviews disabled; re-enable: parax config set external_reviews enabled (explicit /codex bypasses)"});
    }
    expect(existsSync(join(repo, "calls"))).toBe(false);
});

test("disabled reviews stop before querying the review dictionary", () => {
    expect(Bun.spawnSync([process.execPath, join(bin, "parax-config.ts"), "set", "external_reviews", "disabled"], {env, cwd: repo}).exitCode).toBe(0);
    withParaxDb(join(repo, ".parax"), db => db.run("ALTER TABLE parax_agents RENAME TO unavailable_agents"));
    expect(call(["preflight", "--host", "codex"], 1)).toMatchObject({agent: "claude", reason: expect.stringContaining("external_reviews disabled")});
    expect(existsSync(join(repo, "calls"))).toBe(false);
});

test("a preflight exception reports the internal probe exit code", () => {
    env.PARAX_CODEX_EXPLICIT = "1";
    env.PARAX_STATE_ROOT = "relative";
    expect(call(["--host", "claude", "preflight"], 4)).toMatchObject({mode: "preflight", status: "unavailable",
        exit_code: 4, exitCode: 4, available: false, model: null, effort: null, reason: expect.stringContaining("state root must be absolute")});
});

test.each(["probe", "preflight"])("%s reports an inaccessible Codex home as a probe error", (command) => {
    delete env.CODEX_API_KEY;
    env.CODEX_HOME = join(repo, "file");
    writeFileSync(env.CODEX_HOME, "not a directory");
    expect(call([command, "--host", "claude"], 4)).toMatchObject({
        status: "unavailable", auth_failed: false, exit_code: 4, exitCode: 4, reason: expect.stringContaining("ENOTDIR"),
    });
});

test("consult resumes only the chosen agent and reset preserves the other pointer", () => {
    env.PARAX_CODEX_EXPLICIT = "1";
    env.CODEX_SAVE_SESSION = "1";
    const dir = join(repo, ".parax/projects/acme-widget");
    for (const agent of ["claude", "codex", "agy"]) {
        const args = ["--host", agent === "codex" ? "claude" : "codex", "--agent", agent];
        expect(call([...args, "consult"])).toMatchObject({agent, session_saved: true});
        expect(JSON.parse(readFileSync(join(dir, `${agent}-session.json`), "utf8"))).toMatchObject({session_id: id, branch: "main"});
        expect(call([...args, "consult", "--resume", id])).toMatchObject({agent, session_id: id, session_saved: true});
        expect(readFileSync(join(repo, "calls"), "utf8").trim().split("\n").at(-1)).toContain(`resume ${id}`);
    }
    expect(call(["reset-session", "--host", "codex", "--agent=agy"], 1)).toMatchObject({
        status: "unavailable", reason: expect.stringContaining("--agent=agy"),
    });
    expect(existsSync(join(dir, "claude-session.json"))).toBe(true);
    expect(call(["reset-session", "--host", "codex"]).agent).toBe("claude");
    expect(existsSync(join(dir, "claude-session.json"))).toBe(false);
    expect(existsSync(join(dir, "codex-session.json"))).toBe(true);
    expect(existsSync(join(dir, "agy-session.json"))).toBe(true);
    expect(existsSync(join(repo, "~"))).toBe(false);
});

/**
 * 在隔离单库写入三家的模型和档位，另留一个无档位模型
 */
function seedRoutes() {
    const root = join(repo, ".parax");
    withParaxDb(root, db => withTransaction(db, () => {
        db.run(`INSERT INTO parax_agent_models VALUES
            ('m1','u','t','u','t','a1','claude-model','Claude',1,'auto',0),
            ('m2','u','t','u','t','a2','codex-model','Codex',1,'auto',0),
            ('m3','u','t','u','t','a3','agy-model','AGY',1,'auto',0),
            ('custom','u','t','u','t','a3','custom','Custom',0,'manual',0),
            ('flat','u','t','u','t','a3','flat-model','Flat',0,'auto',1);
            INSERT INTO parax_agent_model_efforts VALUES
            ('e1','u','t','u','t','m1','max',1),
            ('e2','u','t','u','t','m2','ultra',1),
            ('e3','u','t','u','t','m3','persistent',1);
            INSERT INTO parax_agents VALUES
            ('a1','u','t','u','t','claude','Claude','a3','m3','persistent',1),
            ('a2','u','t','u','t','codex','Codex','a3','m3','persistent',1),
            ('a3','u','t','u','t','agy','AGY','a1','m1','max',1)`);
    }));
    return root;
}

/**
 * 核对替身实际收到的模型与档位参数
 * @param agent 目标工具
 * @param model 生效模型
 * @param effort 生效档位
 */
function expectOverrides(agent: string, model: string | null, effort: string | null) {
    const args = readFileSync(join(repo, "argv"), "utf8").trimEnd().split("\n");
    let effortArgs: string[] = [];
    if (effort) {
        effortArgs = agent === "codex" ? [`model_reasoning_effort="${effort}"`] : ["--effort", effort];
    }
    expect(args.filter((arg, i) => ["--model", "--effort"].includes(arg) || ["--model", "--effort"].includes(args[i - 1]!)
        || arg.startsWith("model_reasoning_effort="))).toEqual([
        ...effortArgs,
        ...(model ? ["--model", model] : []),
    ]);
}

test.each([
    ["agy", "claude", "m1", "max"],
    ["claude", "codex", "m2", "ultra"],
    ["codex", "agy", "m3", "persistent"],
] as const)("%s applies the four manual combinations for %s", (host, agent, modelId, level) => {
    const root = seedRoutes();
    for (const m of [0, 1] as const) {
        for (const e of [0, 1] as const) {
            withParaxDb(root, db => setExternalRoute(db, host, agent, {
                review_model_id: m ? modelId : null, review_effort: e ? level : null,
            }));
            const model = m ? `${agent}-model` : null;
            const effort = e ? level : null;
            expect(call(["preflight", "--host", host])).toMatchObject({agent, model, effort, status: "ok"});
            expect(call(["review", "--host", host]).agent).toBe(agent);
            expectOverrides(agent, model, effort);
            expect(call(["consult", "--resume", id, "--host", host]).agent).toBe(agent);
            expectOverrides(agent, model, effort);
        }
    }
});

test("no-write preflight preserves the configured route and skips default model cache writes", () => {
    const root = seedRoutes();
    env.PARAX_STATE_ROOT = root;
    env.HOME = join(repo, "bin");
    env.PARAX_CODEX_EXPLICIT = "1";
    env.PARAX_CODEX_NO_PROBE_CACHE = "1";
    const args = ["--host", "claude", "preflight"];
    const cache = join(root, ".codex-model-probe");
    expect(call(args)).toMatchObject({agent: "agy", model: "agy-model", effort: "persistent", status: "ok"});
    expect(existsSync(cache)).toBe(false);

    withParaxDb(root, db => setExternalRoute(db, "claude", "codex"));
    delete env.CODEX_API_KEY;
    env.CODEX_HOME = repo;
    writeFileSync(join(repo, "auth.json"), "{}");
    expect(call(args)).toMatchObject({agent: "codex", model: null, model_status: "MODEL_OK"});
    expect(existsSync(cache)).toBe(false);
    delete env.PARAX_CODEX_NO_PROBE_CACHE;
    expect(call(args).model_status).toBe("MODEL_OK");
    expect(existsSync(cache)).toBe(true);
});

test.each([["m3", "agy-model"], ["custom", "custom"]] as const)("%s keeps one-time effort when stored effort follows", (modelId, model) => {
    const root = seedRoutes();
    withParaxDb(root, db => setExternalRoute(db, "claude", "agy", {review_model_id: modelId, review_effort: null}));
    const host = ["--host", "claude"];
    expect(call(["preflight", ...host, "--xhigh"])).toMatchObject({agent: "agy", model, effort: "xhigh"});
    call(["review", ...host, "--xhigh"]);
    expectOverrides("agy", model, "xhigh");
    call(["consult", ...host, "--resume", id, "-m", "custom", "--effort", "high"]);
    expectOverrides("agy", "custom", "high");
});

test("a model with no effort omits the argument and reports null", () => {
    const root = seedRoutes();
    withParaxDb(root, db => setExternalRoute(db, "claude", "agy", {
        review_model_id: "flat", review_effort: null,
    }));
    expect(call(["preflight", "--host", "claude"])).toMatchObject({agent: "agy", model: "flat-model", effort: null});
    expect(call(["review", "--host", "claude"]).agent).toBe("agy");
    expectOverrides("agy", "flat-model", null);
    expect(call(["preflight", "--host", "claude", "--xhigh"]).effort).toBeNull();
    call(["consult", "--host", "claude", "--effort", "max"]);
    expectOverrides("agy", "flat-model", null);
    call(["review", "--host", "claude", "-m", "agy-model", "ultra"]);
    expectOverrides("agy", "agy-model", "ultra");
});

test("a one-time model without efforts drops inherited and explicit levels for the effective target", () => {
    const root = seedRoutes();
    const args = ["--host", "claude", "--model", "flat-model"];
    expect(call(["preflight", ...args])).toMatchObject({agent: "agy", model: "flat-model", effort: null});
    call(["review", ...args]);
    expectOverrides("agy", "flat-model", null);
    call(["consult", ...args, "--resume", id, "--effort", "max"]);
    expectOverrides("agy", "flat-model", null);
    withParaxDb(root, db => setExternalRoute(db, "codex", "claude"));
    call(["--host", "agy", "--agent", "codex", "review", "-m", "flat-model", "--xhigh"]);
    expectOverrides("codex", "flat-model", "xhigh");
    call(["--host", "codex", "--agent", "agy", "review", "-m", "flat-model", "--xhigh"]);
    expectOverrides("agy", "flat-model", null);
});

test("one-time overrides take precedence independently for preflight, run and resume", () => {
    seedRoutes();
    const host = ["--host", "claude"];
    expect(call([...host, "preflight", "-m", "once", "--xhigh"])).toMatchObject({agent: "agy", model: "once", effort: "xhigh"});
    expect(call([...host, "preflight", "max"])).toMatchObject({model: "agy-model", effort: "max"});
    call([...host, "review", "-m", "once"]);
    expectOverrides("agy", "once", "persistent");
    call([...host, "run", "review", "max"]);
    expectOverrides("agy", "agy-model", "max");
    call([...host, "consult", "--resume", id, "--effort", "ultra"]);
    expectOverrides("agy", "agy-model", "ultra");
    call([...host, "--agent", "agy", "review", "--xhigh"]);
    expectOverrides("agy", "agy-model", "xhigh");
});

test("malformed and conflicting efforts stop before probing", () => {
    for (const args of [["max", "--xhigh"], ["--effort", "ultra", "--xhigh"], ["--effort", "max", "--effort", "low"],
        ["--effort"], ["--effort", "-m"], [""], ["too high"], ["a\x01b"], ["a'b"], ['a"b']]) {
        expect(call(["review", "--host", "claude", ...args], 1).reason).toContain("effort");
    }
    expect(call(["resume", id, "bad level", "--host", "codex"], 1).reason).toContain("effort");
    expect(existsSync(join(repo, "calls"))).toBe(false);
});

test("global options cannot bridge a missing option value", () => {
    for (const [agent, ...args] of [
        ["codex", "review", "--effort", "--host", "claude", "max"],
        ["agy", "--host", "claude", "review", "-m", "--agent", "agy", "model"],
        ["claude", "--host", "codex", "consult", "--effort", "--resume", id, "max"],
    ]) {
        expect(call(args, 1)).toMatchObject({agent, reason: expect.stringContaining("requires a value")});
    }
    expect(existsSync(join(repo, "calls"))).toBe(false);
});

test("a different target drops stored overrides and never cascades on failure", () => {
    seedRoutes();
    const args = ["--host", "codex", "--agent", "claude"];
    expect(call([...args, "preflight"])).toMatchObject({agent: "claude", model: null, effort: null});
    call([...args, "review"]);
    expectOverrides("claude", null, null);
    call([...args, "review", "--model", "once", "--effort", "max"]);
    expectOverrides("claude", "once", "max");
    env.LOGIN_EXIT = "1";
    expect(call([...args, "review"], 1)).toMatchObject({agent: "claude", status: "auth_failed"});
    expect(readFileSync(join(repo, "calls"), "utf8").trim().split("\n").every(line => line.startsWith("claude "))).toBe(true);
});

test("an explicit Codex target inherits only matching overrides and probes the effective model", () => {
    const root = seedRoutes();
    const review = ["--host", "claude", "--agent", "codex", "run", "review"];
    expect(call(review).agent).toBe("codex");
    expectOverrides("codex", null, null);
    call([...review, "-m", "once", "--xhigh"]);
    expectOverrides("codex", "once", "xhigh");
    withParaxDb(root, db => setExternalRoute(db, "claude", "codex", {
        review_model_id: "m2", review_effort: "ultra",
    }));
    call(review);
    expectOverrides("codex", "codex-model", "ultra");
    rmSync(join(repo, "argv"));
    const args = ["preflight", "--host", "claude"];
    expect(call(args)).toMatchObject({agent: "codex", model: "codex-model", effort: "ultra"});
    expect(existsSync(join(repo, "argv"))).toBe(false);
    env.PARAX_CODEX_EXPLICIT = "1";
    env.REJECT_MODEL = "1";
    expect(call(args, 1)).toMatchObject({agent: "codex", status: "unavailable", model_status: "MODEL_UNUSABLE",
        model: "codex-model", effort: "ultra", exit_code: 1});
    expectOverrides("codex", "codex-model", null);
    expect(call([...args, "-m", "once", "--xhigh"], 1)).toMatchObject({model_status: "MODEL_UNUSABLE", model: "once", effort: "xhigh"});
    expectOverrides("codex", "once", null);
    delete env.REJECT_MODEL;
    expect(call(args).model_status).toBe("MODEL_OK");
    expectOverrides("codex", "codex-model", null);
    expect(call([...args, "-m", "once"]).model).toBe("once");
    expectOverrides("codex", "once", null);
});
