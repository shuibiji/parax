/**
 * @fileoverview 回放 Codex 主会话事件，验证断流诊断、撤销和手动取消
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";

import {applyConfigChanges} from "../lib/config/store.ts";
import {cancelCodexRecovery, inspectCodexRecovery} from "../lib/recovery/codex-recovery.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const WINDOWS = process.platform === "win32";
const HOOK = join(import.meta.dir, "../hooks/codex/recovery-hook");
const submit = {hook_event_name: "UserPromptSubmit", prompt: "$parax-plan draft"};
const request = {kind: "sampling", request_id: "request-a", attempt_number: 1};
const failure = {
    ...request, hook_event_name: "PostModelRequest", status: "failed",
    error: "unexpected status 503 Service Unavailable: server error",
};
let dir = UNINITIALIZED_DIR;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recovery-"));
    env = {...process.env, HOME: dir, USERPROFILE: dir, PARAX_STATE_ROOT: dir, PATH: `${dir}${delimiter}${process.env.PATH}`};
    delete env.PARAX_SUPERVISED_JOB_ID;
    for (const name of ["plan", "bdd"]) {
        const skill = join(dir, ".parax/runtimes/codex/codex-skills", `parax-${name}`);
        mkdirSync(skill, {recursive: true});
        writeFileSync(join(skill, "SKILL.md"), `# ${name}\n`);
    }
    if (WINDOWS) {
        writeFileSync(join(dir, "codex.cmd"), '@type nul > "%PARAX_STATE_ROOT%\\resumed"\r\n');
    } else {
        writeFileSync(join(dir, "codex"), '#!/bin/sh\ntouch "$PARAX_STATE_ROOT/resumed"\n', {mode: 0o755});
    }
});

afterEach(() => {
    rmSync(dir, {recursive: true, force: true});
});

/**
 * 按宿主顺序逐次调用仓库中的命令入口
 * @param input 本次事件及覆盖字段
 */
function send(input: Record<string, unknown>): void {
    const args = WINDOWS ? [process.env.ComSpec!, "/d", "/s", "/c", `""${HOOK}.cmd""`] : [HOOK];
    const result = Bun.spawnSync(args, {
        windowsVerbatimArguments: WINDOWS,
        cwd: dir, env,
        stdin: Buffer.from(JSON.stringify({session_id: "session-a", turn_id: "turn-a", cwd: dir, ...input})),
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(result.stdout.toString()).toBe("");
}

test("supervised events neither create diagnostics nor alter a manual failure recorded with a blank job ID", () => {
    env.PARAX_SUPERVISED_JOB_ID = "   ";
    send(submit);
    send(failure);
    const manual = inspectCodexRecovery(env);
    expect(manual.records).toMatchObject([{sessionId: "session-a", status: "failed", failures: 1}]);

    env.PARAX_SUPERVISED_JOB_ID = "job-123";
    send({...submit, session_id: "session-b"});
    send(failure);
    send({hook_event_name: "SessionEnd"});
    expect(inspectCodexRecovery(env)).toEqual(manual);
    expect(existsSync(join(dir, "resumed"))).toBe(false);
});

test("requires an explicit ParaX skill in the current main turn and project", () => {
    send(failure);
    expect(inspectCodexRecovery(env).sessions).toBe(0);
    send({...submit, prompt: "explain $parax-plan"});
    expect(inspectCodexRecovery(env).sessions).toBe(0);
    send(failure);
    expect(inspectCodexRecovery(env).sessions).toBe(0);
    send({...submit, prompt: "$parax-unknown"});
    expect(inspectCodexRecovery(env).sessions).toBe(0);
    send({...submit, prompt: "$parax-codex"});
    expect(inspectCodexRecovery(env).sessions).toBe(0);
    send({...submit, agent_id: "child"});
    expect(inspectCodexRecovery(env).sessions).toBe(0);
    send(submit);
    send({...failure, cwd: "/other"});
    send({...failure, turn_id: "old"});
    send({...failure, session_id: "session-b"});
    send({...failure, agent_id: "child"});
    send({...failure, kind: "foreground_compaction"});
    send({...failure, kind: "background_compaction"});
    send({...failure, kind: undefined});
    send({...failure, error: "invalid request"});
    expect(inspectCodexRecovery(env).records).toMatchObject([{skill: "plan", status: "active", failures: 0}]);
    send({...submit, turn_id: "turn-b", prompt: "ordinary work"});
    send(failure);
    expect(inspectCodexRecovery(env).sessions).toBe(0);
});

test("ignores a late failure when the session file is truncated", () => {
    send(submit);
    const path = join(dir, "codex-recovery/sessions/session-a.json");
    writeFileSync(path, '{"turnId":');
    send(failure);
    expect(readFileSync(path, "utf8")).toBe('{"turnId":');
});

test("creates private session files and restores private permissions on failure and retry", () => {
    const path = join(dir, "codex-recovery/sessions/session-a.json");
    send(submit);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    for (const event of [failure, {...request, hook_event_name: "PreModelRequest"}]) {
        chmodSync(path, 0o644);
        send(event);
        expect(statSync(path).mode & 0o777).toBe(0o600);
    }
});

test("records transient attempts without starting resume and clears each diagnosis on retry", () => {
    send(submit);
    send(failure);
    expect(inspectCodexRecovery(env).records).toMatchObject([{
        sessionId: "session-a", turnId: "turn-a", skill: "plan", status: "failed", failures: 1,
        lastError: failure.error, attemptNumber: 1,
    }]);
    send({...request, hook_event_name: "PreModelRequest", attempt_number: 2});
    expect(inspectCodexRecovery(env).records[0]).toMatchObject({status: "active", lastError: null, attemptNumber: null});
    send({...failure, attempt_number: 2});
    send({...request, hook_event_name: "PreModelRequest", attempt_number: 3});
    send({...failure, attempt_number: 3});
    send({...request, hook_event_name: "PreModelRequest", attempt_number: 4});
    send({...failure, attempt_number: 4});
    expect(inspectCodexRecovery(env).records[0]).toMatchObject({
        status: "failed", failures: 3, lastError: failure.error, attemptNumber: 4,
    });
    expect(existsSync(join(dir, "resumed"))).toBe(false);
    send({...request, hook_event_name: "PreModelRequest", attempt_number: 5});
    expect(inspectCodexRecovery(env).records[0]).toMatchObject({status: "active", failures: 3, lastError: null, attemptNumber: null});
    send({...failure, attempt_number: 5, status: "completed", error: null});
    expect(inspectCodexRecovery(env).records[0]).toMatchObject({status: "active", failures: 0, lastError: null, attemptNumber: null});
});

test("ignores unrelated resets and clears diagnostics on cancellation and terminal events", () => {
    send(submit);
    send(failure);
    send({...request, hook_event_name: "PreModelRequest", kind: "foreground_compaction"});
    send({...failure, status: "completed", agent_id: "child"});
    send({hook_event_name: "Stop", turn_id: "old"});
    expect(inspectCodexRecovery(env).records[0]?.status).toBe("failed");
    send({...failure, status: "cancelled"});
    expect(inspectCodexRecovery(env).sessions).toBe(0);
    for (const hook_event_name of ["Stop", "Interrupt", "SessionEnd"]) {
        send(submit);
        send(failure);
        expect(inspectCodexRecovery(env).records[0]?.status).toBe("failed");
        send({hook_event_name, turn_id: hook_event_name === "SessionEnd" ? undefined : "turn-a"});
        expect(inspectCodexRecovery(env).sessions).toBe(0);
    }
});

test("disabling API recovery disarms the active turn and prevents new records", () => {
    send(submit);
    expect(inspectCodexRecovery(env).records).toMatchObject([{sessionId: "session-a", status: "active"}]);
    applyConfigChanges([{
        action: "set", key: "api_recovery_enabled", label: "API failure recovery", previous: "true", value: "false",
    }], env);
    send(failure);
    expect(inspectCodexRecovery(env).sessions).toBe(0);
    send(submit);
    expect(inspectCodexRecovery(env).sessions).toBe(0);
    send(failure);
    expect(inspectCodexRecovery(env).sessions).toBe(0);
});

test("status and cancel address a single session and ignore its late failure", () => {
    send(submit);
    send(failure);
    send({...submit, session_id: "session-b", prompt: "$parax-bdd"});
    expect(inspectCodexRecovery(env).sessions).toBe(2);
    expect(cancelCodexRecovery("session-a", env).cancelled).toBe(true);
    expect(cancelCodexRecovery("session-a", env).cancelled).toBe(false);
    send(failure);
    expect(inspectCodexRecovery(env).records).toMatchObject([{sessionId: "session-b", skill: "bdd"}]);
});
