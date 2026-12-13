/**
 * @fileoverview 用本地命令替身验证外审选择、回执和咨询会话
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const bin = join(import.meta.dir, "../bin");
const id = "12345678-1234-1234-1234-123456789abc";
let repo: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "agent-"));
    mkdirSync(join(repo, "bin"));
    env = {HOME: repo, TMPDIR: repo, PATH: `${repo}/bin:${process.env.PATH}`, CODEX_API_KEY: "fixture", REPO_ROOT: repo};
    for (const args of [["init", "-b", "main"], ["remote", "add", "origin", "https://github.com/acme/widget.git"]]) {
        expect(Bun.spawnSync(["git", ...args], {cwd: repo, env}).exitCode).toBe(0);
    }
    for (const name of ["codex", "claude", "agy"]) {
        writeFileSync(join(repo, "bin", name), `#!/bin/sh
echo '${name}' "$@" >> calls
case "$1" in
  --version) echo '1.0.0'; exit 0 ;;
  auth|login) echo '{"loggedIn":true}'; exit "\${LOGIN_EXIT:-0}" ;;
esac
case ${name} in
  codex) echo '{"type":"thread.started","thread_id":"${id}"}'
         echo '{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}'
         echo '{"type":"turn.completed"}' ;;
  claude) echo '{"type":"result","subtype":"success","result":"answer","session_id":"${id}"}' ;;
  agy) echo '{"status":"SUCCESS","response":"answer","conversation_id":"${id}"}' ;;
esac
`, {mode: 0o755});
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
    expect(call(["preflight", "--host", host])).toMatchObject({host, agent, status: "ok", exit_code: 0});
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

test("disabled reviews skip even preflight and never run a CLI", () => {
    expect(Bun.spawnSync([process.execPath, join(bin, "parax-config.ts"), "set", "codex_reviews", "disabled"], {env, cwd: repo}).exitCode).toBe(0);
    for (const cmd of ["preflight", "review"]) {
        expect(call([cmd, "--host", "codex"], 1)).toMatchObject({agent: "claude", status: "unavailable", reason: expect.stringContaining("codex_reviews disabled")});
    }
    expect(existsSync(join(repo, "calls"))).toBe(false);
});

test("a preflight exception reports the internal probe exit code", () => {
    env.PARAX_CODEX_EXPLICIT = "1";
    env.PARAX_STATE_ROOT = "relative";
    expect(call(["--host", "claude", "preflight"], 4)).toMatchObject({mode: "preflight", status: "unavailable",
        exit_code: 4, exitCode: 4, available: false, reason: expect.stringContaining("state root must be absolute")});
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
});
