import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const PREFERENCE_HOOK = join(ROOT, "hosts", "claude", "hooks", "question-preference-hook");
const LOG_HOOK = join(ROOT, "hosts", "claude", "hooks", "question-log-hook");
const HOOKS_CONFIG = join(ROOT, "hooks", "hooks.json");

let home = "";
let repo = "";
let state = "";
const repoName = "hook-tests";
const slug = `acme-${repoName}`;

function runHook(hook: string, input: unknown) {
    const result = spawnSync(hook, [], {
        input: typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
        timeout: 5000,
        cwd: repo,
        env: {...process.env, HOME: home, PARAX_STATE_ROOT: state},
    });
    return {status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? ""};
}

function hookOutput(hook: string, input: unknown): Record<string, unknown> {
    return JSON.parse(runHook(hook, input).stdout) as Record<string, unknown>;
}

function writeConfig(questionTuning: "true" | "false") {
    mkdirSync(join(home, ".parax"), {recursive: true});
    writeFileSync(join(home, ".parax", "config.json"), JSON.stringify({question_tuning: questionTuning}));
}

function writePreference(questionId: string, preference: string) {
    const projectDir = join(state, "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    const path = join(projectDir, "question-preferences.json");
    let existing: Record<string, string> = {};
    try {
        existing = JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
    } catch {
        // fixture starts empty
    }
    existing[questionId] = preference;
    writeFileSync(path, JSON.stringify(existing));
}

function question(questionId: string, options: Array<string | {label: string}>, text = "Choose an option") {
    return {
        question: `${text} <parax-qid:${questionId}>`,
        options,
    };
}

function logFile(): string {
    return join(state, "projects", slug, "question-log.jsonl");
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-question-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-question-repo-"));
    state = mkdtempSync(join(tmpdir(), "parax-question-state-"));
    spawnSync("git", ["init", "-q"], {cwd: repo});
    spawnSync("git", ["remote", "add", "origin", `https://github.com/acme/${repoName}.git`], {cwd: repo});
    writeConfig("false");
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
    rmSync(repo, {recursive: true, force: true});
    rmSync(state, {recursive: true, force: true});
});

describe("Claude AskUserQuestion hooks", () => {
    test("plugin wiring covers native and MCP AUQ on success and failure events", () => {
        const config = JSON.parse(readFileSync(HOOKS_CONFIG, "utf8")) as {
            hooks: Record<string, Array<{matcher: string; hooks: Array<{command: string; timeout: number}>}>>;
        };
        for (const event of ["PreToolUse", "PostToolUse", "PostToolUseFailure"]) {
            expect(config.hooks[event]?.[0]?.matcher).toBe("(AskUserQuestion|mcp__.*__AskUserQuestion)");
            expect(config.hooks[event]?.[0]?.hooks.every((hook) => hook.timeout === 5)).toBe(true);
        }
        expect(config.hooks.PreToolUse?.[0]?.hooks[0]?.command).toContain("question-preference-hook");
        expect(config.hooks.PostToolUse?.[0]?.hooks.map((hook) => hook.command)).toEqual([
            expect.stringContaining("question-log-hook"),
            expect.stringContaining("auq-error-fallback-hook"),
        ]);
        expect(config.hooks.PostToolUseFailure?.[0]?.hooks[0]?.command).toContain("auq-error-fallback-hook");
    });

    test("malformed preference input fails open with deferred PreToolUse", () => {
        const result = runHook(PREFERENCE_HOOK, "not-json");
        expect(result.status).toBe(0);
        expect(hookOutput(PREFERENCE_HOOK, "not-json")).toEqual({
            hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "defer"},
        });
    });

    test("question_tuning off keeps the preference hook deferred and log hook silent", () => {
        const input = {tool_name: "AskUserQuestion", tool_input: {questions: [question("plan-premises-confirm", ["Accept (recommended)", "Revise"])]}};
        expect(hookOutput(PREFERENCE_HOOK, input)).toEqual({
            hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "defer"},
        });
        expect(runHook(LOG_HOOK, {...input, tool_response: {answers: [{option_label: "Accept (recommended)"}]}}).stdout).toBe("");
        expect(() => readFileSync(logFile(), "utf8")).toThrow();
    });

    test("auto-decides a registered two-way recommendation and logs an auto-decided record", () => {
        writeConfig("true");
        writePreference("plan-premises-confirm", "never-ask");
        const input = {
            session_id: "session-1",
            tool_name: "mcp__parax__AskUserQuestion",
            tool_use_id: "tool-1",
            cwd: repo,
            tool_input: {questions: [question("plan-premises-confirm", ["Accept (recommended)", "Revise"])]},
        };
        const hook = hookOutput(PREFERENCE_HOOK, input) as {
            hookSpecificOutput?: {hookEventName?: string; permissionDecision?: string; permissionDecisionReason?: string};
        };
        expect(hook.hookSpecificOutput?.hookEventName).toBe("PreToolUse");
        expect(hook.hookSpecificOutput?.permissionDecision).toBe("deny");
        expect(hook.hookSpecificOutput?.permissionDecisionReason).toContain("plan-premises-confirm");
        expect(hook.hookSpecificOutput?.permissionDecisionReason).toContain("your never-ask preference");
        expect(readFileSync(logFile(), "utf8")).toContain('"source":"auto-decided"');
        expect(readFileSync(logFile(), "utf8")).toContain('"tool_use_id":"tool-1-q1"');
    });

    test("always-ask preference is deferred instead of denied", () => {
        writeConfig("true");
        writePreference("plan-premises-confirm", "always-ask");
        const input = {tool_name: "AskUserQuestion", cwd: repo, tool_input: {questions: [question("plan-premises-confirm", ["Accept (recommended)", "Revise"])]}};
        expect(hookOutput(PREFERENCE_HOOK, input)).toEqual({
            hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "defer"},
        });
    });

    test("does not auto-decide unregistered, one-way-looking, split, or ambiguous recommendations", () => {
        writeConfig("true");
        for (const q of [
            question("not-registered-one-way", ["Delete (recommended)", "Keep"]),
            question("plan-premises-confirm-split-1", ["Accept (recommended)", "Revise"]),
            question("plan-premises-confirm", ["Accept (recommended)", "Keep (recommended)"]),
            question("plan-premises-confirm", ["Accept", "Revise"], "Recommendation: Neither option"),
        ]) {
            writePreference(q.question.match(/parax-qid:([^)]+)/)?.[1] ?? "", "never-ask");
            expect(hookOutput(PREFERENCE_HOOK, {tool_name: "AskUserQuestion", cwd: repo, tool_input: {questions: [q]}})).toEqual({
                hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "defer"},
            });
        }
    });

    test("question-log records native and MCP answers, strips markers, and handles unknown shapes", () => {
        writeConfig("true");
        const input = {
            session_id: "session-log",
            tool_name: "AskUserQuestion",
            tool_use_id: "log-tool",
            cwd: repo,
            tool_input: {
                questions: [
                    question("plan-premises-confirm", ["Accept (recommended)", "Revise"]),
                    {question: "Unregistered question", options: [{label: "Yes"}, {label: "No"}]},
                ],
            },
            tool_response: {answers: [{option_label: "Accept (recommended)"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const lines = readFileSync(logFile(), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
        expect(lines).toHaveLength(2);
        expect(lines[0]).toMatchObject({question_id: "plan-premises-confirm", user_choice: "Accept (recommended)", recommended: "Accept", source: "hook", tool_use_id: "log-tool-q1"});
        expect(lines[0]?.question_summary).toBe("Choose an option");
        expect(lines[1]?.question_id).toMatch(/^hook-[0-9a-f]{10}$/);
        expect(lines[1]?.user_choice).toBe("__unknown__");
    });

    test("question-log logs free text as auq-other and malformed input remains fail-open", () => {
        writeConfig("true");
        const input = {
            tool_name: "mcp__parax__AskUserQuestion",
            tool_use_id: "other-tool",
            cwd: repo,
            tool_input: {questions: [question("plan-premises-confirm", ["Other", "Accept"])]},
            tool_response: {answers: [{option_label: "Other", free_text: "custom answer"}]},
        };
        runHook(LOG_HOOK, input);
        expect(readFileSync(logFile(), "utf8")).toContain('"source":"auq-other"');
        const malformed = runHook(LOG_HOOK, "not-json");
        expect(malformed.status).toBe(0);
    });
});
