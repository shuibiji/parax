/**
 * @fileoverview 验证提问偏好和问题日志 Hook 的输入输出合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const PREFERENCE_HOOK = join(ROOT, "hosts", "claude", "hooks", "question-preference-hook");
const LOG_HOOK = join(ROOT, "hosts", "claude", "hooks", "question-log-hook");
const HOOKS_CONFIG = join(ROOT, "hooks", "hooks.json");

let home = "";
let repo = UNINITIALIZED_DIR;
let state = "";
const repoName = "hook-tests";
const slug = `acme-${repoName}`;

/**
 * 运行指定提问 Hook
 * @param hook Hook 路径
 * @param input Hook 标准输入
 * @returns 进程状态和输出
 */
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

/**
 * 解析提问 Hook 的 JSON 输出
 * @param hook Hook 路径
 * @param input Hook 标准输入
 * @returns 解析后的输出对象
 */
function hookOutput(hook: string, input: unknown): Record<string, unknown> {
    return JSON.parse(runHook(hook, input).stdout) as Record<string, unknown>;
}

/**
 * 断言提问偏好钩子放行，退出码为 0 且标准输出为空
 * @param result 钩子的进程状态和输出
 * @param label 断言失败时显示的说明
 */
function expectPassThrough(result: {status: number | null; stdout: string}, label?: string): void {
    expect(result.status, label).toBe(0);
    expect(result.stdout, label).toBe("");
}

/**
 * 写入提问调优开关
 * @param questionTuning 开关值
 */
function writeConfig(questionTuning: "true" | "false") {
    mkdirSync(state, {recursive: true});
    writeFileSync(join(state, "config.json"), JSON.stringify({question_tuning: questionTuning}));
}

/**
 * 写入指定问题的偏好
 * @param questionId 问题编号
 * @param preference 偏好值
 */
function writePreference(questionId: string, preference: string) {
    const bin = join(ROOT, "bin", "parax-question-preference.ts");
    const result = spawnSync("bun", [
        bin,
        "--write",
        JSON.stringify({
            question_id: questionId,
            preference,
            source: "inline-user",
        }),
    ], {
        cwd: repo,
        encoding: "utf8",
        env: {...process.env, HOME: home, PARAX_STATE_ROOT: state},
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
}

/**
 * 构建带稳定编号的提问
 * @param questionId 问题编号
 * @param options 选项
 * @param text 问题正文
 * @returns 提问对象
 */
function question(questionId: string, options: Array<string | {label: string}>, text = "Choose an option") {
    return {
        question: `${text} <parax-qid:${questionId}>`,
        options,
    };
}

/**
 * 返回当前项目的问题日志路径
 * @returns 问题日志路径
 */
function logFile(): string {
    return join(state, "projects", slug, "question-log.jsonl");
}

/**
 * 使用修改后的问题注册表运行真实 Hook
 * @param replacements 注册表源码替换项
 * @param run Hook 执行函数
 * @returns Hook 进程结果
 */
function withRegistry(
    replacements: ReadonlyArray<readonly [string, string]>,
    run: (hook: string) => {status: number | null; stdout: string},
): {status: number | null; stdout: string} {
    const tree = mkdtempSync(join(tmpdir(), "parax-question-registry-"));
    try {
        for (const dir of ["scripts", "hosts", "lib", "bin"]) {
            cpSync(join(ROOT, dir), join(tree, dir), {recursive: true});
        }
        let source = readFileSync(join(ROOT, "scripts", "question-registry.ts"), "utf8");
        for (const [from, to] of replacements) {
            expect(source, `Mutation anchor did not match: ${from.slice(0, 40)}`).toContain(from);
            source = source.replace(from, to);
        }
        writeFileSync(join(tree, "scripts", "question-registry.ts"), source);
        return run(join(tree, "hosts", "claude", "hooks", "question-preference-hook"));
    } finally {
        rmSync(tree, {recursive: true, force: true});
    }
}

/**
 * 构建提问前 Hook 的标准输入
 * @param overrides 顶层字段覆盖值
 * @returns JSON 标准输入
 */
function preferenceInput(overrides: Record<string, unknown> = {}): string {
    return JSON.stringify({
        tool_name: "AskUserQuestion",
        tool_use_id: "registry-tool",
        cwd: repo,
        tool_input: {
            questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise", "Restart"])],
        },
        ...overrides,
    });
}

/**
 * 构建 Hook 子进程环境
 * @returns 子进程选项
 */
function hookEnv() {
    return {encoding: "utf8" as const, timeout: 5000, cwd: repo, env: {...process.env, HOME: home, PARAX_STATE_ROOT: state}};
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
        const matcher = "(AskUserQuestion|mcp__.*__AskUserQuestion)";
        for (const event of ["PreToolUse", "PostToolUse", "PostToolUseFailure"]) {
            const entry = config.hooks[event]?.find((candidate) => candidate.matcher === matcher);
            expect(entry?.matcher).toBe(matcher);
            expect(entry?.hooks.every((hook) => hook.timeout === 5)).toBe(true);
        }
        const preToolUse = config.hooks.PreToolUse?.find((entry) => entry.matcher === matcher);
        const postToolUse = config.hooks.PostToolUse?.find((entry) => entry.matcher === matcher);
        const postToolUseFailure = config.hooks.PostToolUseFailure?.find((entry) =>
            entry.matcher === matcher
        );
        expect(preToolUse?.hooks[0]?.command).toContain("question-preference-hook");
        expect(postToolUse?.hooks.map((hook) => hook.command)).toEqual([
            expect.stringContaining("question-log-hook"),
            expect.stringContaining("auq-error-fallback-hook"),
        ]);
        expect(postToolUseFailure?.hooks[0]?.command).toContain("auq-error-fallback-hook");
    });

    test("malformed preference input passes the question through", () => {
        expectPassThrough(runHook(PREFERENCE_HOOK, "not-json"));
    });

    test("question_tuning off passes the question through and keeps the log hook silent", () => {
        const input = {tool_name: "AskUserQuestion", tool_input: {questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise"])]}};
        expectPassThrough(runHook(PREFERENCE_HOOK, input));
        expect(runHook(LOG_HOOK, {...input, tool_response: {answers: [{option_label: "Accept (recommended)"}]}}).stdout).toBe("");
        expect(() => readFileSync(logFile(), "utf8")).toThrow();
    });

    test("auto-decides a registered two-way recommendation and logs an auto-decided record", () => {
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        const input = {
            session_id: "session-1",
            tool_name: "mcp__parax__AskUserQuestion",
            tool_use_id: "tool-1",
            cwd: repo,
            tool_input: {questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise"])]},
        };
        const hook = hookOutput(PREFERENCE_HOOK, input) as {
            hookSpecificOutput?: {hookEventName?: string; permissionDecision?: string; permissionDecisionReason?: string};
        };
        expect(hook.hookSpecificOutput?.hookEventName).toBe("PreToolUse");
        expect(hook.hookSpecificOutput?.permissionDecision).toBe("deny");
        expect(hook.hookSpecificOutput?.permissionDecisionReason).toContain("plan-publication-approve");
        expect(hook.hookSpecificOutput?.permissionDecisionReason).toContain("your never-ask preference");
        expect(readFileSync(logFile(), "utf8")).toContain('"source":"auto-decided"');
        expect(readFileSync(logFile(), "utf8")).toContain('"tool_use_id":"tool-1-q1"');
        // 自动代答的记录同样按登记键保存，和提问后钩子的记录用同一套规则
        const decided = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(decided.user_choice).toBe("accept");
        expect(decided.recommended).toBe("accept");
    });

    test("malformed stored preferences stop auto-decision through the strict CLI", () => {
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        const file = join(state, "projects", slug, "question-preferences.json");
        writeFileSync(file, "{not-json\n");

        const result = runHook(PREFERENCE_HOOK, {
            tool_name: "AskUserQuestion",
            cwd: repo,
            tool_input: {
                questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise"])],
            },
        });
        expectPassThrough(result);
        expect(readFileSync(file, "utf8")).toBe("{not-json\n");
        expect(readFileSync(join(state, "hook-errors.log"), "utf8"))
            .toContain("corrupt preferences file");
    });

    test("does not switch projects when the event working directory is missing", () => {
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        const input = {
            tool_name: "AskUserQuestion", cwd: join(repo, "missing"),
            tool_input: {questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise"])]},
            tool_response: {answers: [{option_label: "Accept (recommended)"}]},
        };
        expectPassThrough(runHook(PREFERENCE_HOOK, input));
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        expect(() => readFileSync(logFile())).toThrow();
    });

    test("always-ask preference passes the question through instead of denying it", () => {
        writeConfig("true");
        writePreference("plan-publication-approve", "always-ask");
        const input = {tool_name: "AskUserQuestion", cwd: repo, tool_input: {questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise"])]}};
        expectPassThrough(runHook(PREFERENCE_HOOK, input));
    });

    test("does not auto-decide unregistered, one-way-looking, split, or ambiguous recommendations", () => {
        writeConfig("true");
        for (const q of [
            question("not-registered-one-way", ["Delete (recommended)", "Keep"], "Delete these files?"),
            question("plan-publication-approve-split-1", ["Accept (recommended)", "Revise"]),
            question("plan-publication-approve", ["Accept (recommended)", "Keep (recommended)"]),
            question("plan-publication-approve", ["Accept (recommended)", "Accept"]),
            question("plan-publication-approve", ["Accept", "Revise"], "Recommendation: Neither option"),
        ]) {
            writePreference(q.question.match(/parax-qid:([a-z0-9-]{1,64})/i)?.[1]?.toLowerCase() ?? "", "never-ask");
            expectPassThrough(runHook(PREFERENCE_HOOK, {tool_name: "AskUserQuestion", cwd: repo, tool_input: {questions: [q]}}));
        }
    });

    test("a registered one-way question passes through even with never-ask", () => {
        writeConfig("true");
        const file = join(state, "projects", slug, "question-preferences.json");
        mkdirSync(join(state, "projects", slug), {recursive: true});
        writeFileSync(file, `${JSON.stringify({"ship-test-failure-triage": "never-ask"}, null, 2)}\n`);
        expectPassThrough(runHook(PREFERENCE_HOOK, {
            tool_name: "AskUserQuestion",
            cwd: repo,
            tool_input: {
                questions: [question(
                    "ship-test-failure-triage",
                    ["Fix now (recommended)", "Investigate", "Ack and ship"],
                    "Tests failed.",
                )],
            },
        }));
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
                    question("plan-publication-approve", ["Accept (recommended)", "Revise"]),
                    {question: "Unregistered question", options: [{label: "Yes"}, {label: "No"}]},
                ],
            },
            tool_response: {answers: [{option_label: "Accept (recommended)"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const lines = readFileSync(logFile(), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
        expect(lines).toHaveLength(2);
        expect(lines[0]).toMatchObject({question_id: "plan-publication-approve", user_choice: "accept", recommended: "accept", source: "hook", tool_use_id: "log-tool-q1"});
        expect(lines[0]?.question_summary).toBe("Choose an option");
        expect(lines[1]?.question_id).toMatch(/^hook-[0-9a-f]{10}$/);
        expect(lines[1]?.user_choice).toBe("__unknown__");
    });

    test("passes the question through when the registry file is unreadable", () => {
        const tree = mkdtempSync(join(tmpdir(), "parax-question-tree-"));
        try {
            for (const dir of ["scripts", "hosts", "lib", "bin"]) {
                cpSync(join(ROOT, dir), join(tree, dir), {recursive: true});
            }
            writeFileSync(join(tree, "scripts", "question-registry.ts"), "not valid typescript {{{\n");
            writeConfig("true");
            const result = spawnSync(join(tree, "hosts", "claude", "hooks", "question-preference-hook"), [], {
                input: JSON.stringify({
                    tool_name: "AskUserQuestion",
                    tool_input: {questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise"])]},
                }),
                encoding: "utf8",
                timeout: 5000,
                cwd: repo,
                env: {...process.env, HOME: home, PARAX_STATE_ROOT: state},
            });
            expectPassThrough({status: result.status, stdout: result.stdout ?? ""});
        } finally {
            rmSync(tree, {recursive: true, force: true});
        }
    });

    test("does not treat prototype properties as saved preferences", () => {
        writeConfig("true");
        expectPassThrough(runHook(PREFERENCE_HOOK, {
            tool_name: "AskUserQuestion",
            cwd: repo,
            tool_input: {questions: [question("constructor", ["Accept (recommended)", "Revise"])]},
        }));
    });

    test("uses the same keyword classification as the CLI for marked unregistered questions", () => {
        writeConfig("true");
        writePreference("adhoc-choice", "never-ask");
        for (const [summary, automatic] of [["Choose a display format", true], ["Delete the project files", false]] as const) {
            const result = runHook(PREFERENCE_HOOK, {
                tool_name: "AskUserQuestion",
                cwd: repo,
                tool_input: {questions: [question("adhoc-choice", ["Accept (recommended)", "Revise"], summary)]},
            });
            expect(result.status).toBe(0);
            if (automatic) {
                expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
            } else {
                expectPassThrough(result);
            }
        }
    });

    test("passes the whole call through when any question lacks a usable recommendation", () => {
        writeConfig("true");
        writePreference("adhoc-choice", "never-ask");
        expectPassThrough(runHook(PREFERENCE_HOOK, {
            tool_name: "AskUserQuestion", cwd: repo,
            tool_input: {questions: [
                question("adhoc-choice", ["Accept (recommended)", "Revise"]),
                question("adhoc-choice", ["Accept", "Revise"]),
            ]},
        }));
        expect(() => readFileSync(logFile())).toThrow();
    });

    test("reports an automatic-decision log failure in the hook reason", () => {
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        mkdirSync(logFile());
        const result = hookOutput(PREFERENCE_HOOK, {
            tool_name: "AskUserQuestion", cwd: repo,
            tool_input: {questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise"])]},
        }) as {hookSpecificOutput: {permissionDecisionReason: string}};
        expect(result.hookSpecificOutput.permissionDecisionReason).toContain("log failed");
        expect(result.hookSpecificOutput.permissionDecisionReason).toContain(logFile());
    });

    test("captures a native free-text answer without requiring an annotation", () => {
        writeConfig("true");
        const q = question("plan-publication-approve", ["Accept (recommended)", "Revise"]);
        expect(runHook(LOG_HOOK, {
            tool_name: "AskUserQuestion", cwd: repo,
            tool_input: {questions: [q]},
            tool_response: {answers: {[q.question]: "Please explain the second option first"}},
        }).status).toBe(0);
        expect(JSON.parse(readFileSync(logFile(), "utf8"))).toMatchObject({
            source: "auq-other", user_choice: "Please explain the second option first",
            free_text: "Please explain the second option first",
        });
    });

    test("question-log accepts the real Claude Code answers-object response shape", () => {
        writeConfig("true");
        const questionText = "Approve the complete Plan for publication <parax-qid:plan-publication-approve>?";
        const questions = [{
            question: questionText,
            header: "Plan publication",
            options: [
                {label: "Accept (recommended)", description: "Publish the complete Plan as written."},
                {label: "Revise", description: "Change the complete Plan before publication."},
                {label: "Restart", description: "Restart planning from Phase 2 without publishing this Plan."},
            ],
            multiSelect: false,
        }];
        const input = {
            session_id: "session-real-shape",
            hook_event_name: "PostToolUse",
            tool_name: "AskUserQuestion",
            tool_use_id: "real-shape-tool",
            cwd: repo,
            tool_input: {questions},
            // 宿主按问题原文把选择文字放进 answers 对象
            tool_response: {
                questions,
                answers: {[questionText.toLowerCase()]: "Revise", [questionText]: "Accept (recommended)"},
                annotations: {},
            },
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.question_id).toBe("plan-publication-approve");
        expect(line.user_choice).toBe("accept");
        expect(line.recommended).toBe("accept");
        expect(line.followed_recommendation).toBe(true);
    });

    test("question-log matches normalized native answer keys across multiple questions", () => {
        writeConfig("true");
        const first = question("plan-publication-approve", ["Accept (recommended)", "Revise"]);
        const second = question("followup-question", ["Yes", "No"], "Continue with the details");
        const firstKey = `  ${first.question.toUpperCase().replaceAll(" ", "\n  ")}  `;
        const secondKey = second.question.toUpperCase();
        expect(runHook(LOG_HOOK, {
            tool_name: "AskUserQuestion", cwd: repo,
            tool_input: {questions: [first, second]},
            tool_response: {
                answers: {[secondKey]: "No", [firstKey]: "Revise"},
                annotations: {[firstKey]: {notes: "Keep the change small"}},
            },
        }).status).toBe(0);
        const records = readFileSync(logFile(), "utf8").trim().split("\n").map((line) => JSON.parse(line));
        expect(records).toMatchObject([
            {question_id: "plan-publication-approve", user_choice: "revise", followed_recommendation: false, source: "auq-other", free_text: "Keep the change small"},
            {question_id: "followup-question", user_choice: "No", source: "hook"},
        ]);
    });

    test("question-log pairs a single native answer after its key changes", () => {
        writeConfig("true");
        const q = question("plan-publication-approve", ["Accept (recommended)", "Revise"]);
        expect(runHook(LOG_HOOK, {
            tool_name: "AskUserQuestion", cwd: repo,
            tool_input: {questions: [q]},
            tool_response: {
                answers: {"Shortened question": "Revise"},
                annotations: {"Shortened question": {notes: "Keep the change small"}},
            },
        }).status).toBe(0);
        expect(JSON.parse(readFileSync(logFile(), "utf8"))).toMatchObject({
            user_choice: "revise", followed_recommendation: false,
            source: "auq-other", free_text: "Keep the change small",
        });
    });

    test("question-log keeps unmatched multi-question answers unknown", () => {
        writeConfig("true");
        expect(runHook(LOG_HOOK, {
            tool_name: "AskUserQuestion", cwd: repo,
            tool_input: {questions: [
                question("plan-publication-approve", ["Accept (recommended)", "Revise"]),
                question("followup-question", ["Yes", "No"]),
            ]},
            tool_response: {answers: {"Shortened question": "Revise"}},
        }).status).toBe(0);
        const records = readFileSync(logFile(), "utf8").trim().split("\n").map((line) => JSON.parse(line));
        expect(records.map((record) => record.user_choice)).toEqual(["__unknown__", "__unknown__"]);
        expect(records.every((record) => record.followed_recommendation === undefined)).toBe(true);
    });

    test("question-log stores the registry option key, not the rendered label", () => {
        writeConfig("true");
        const input = {
            session_id: "session-key",
            tool_name: "AskUserQuestion",
            tool_use_id: "key-tool",
            cwd: repo,
            tool_input: {
                questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise", "Restart"])],
            },
            tool_response: {answers: [{option_label: "Accept (recommended)"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        /*
         * 花名册给这题登记的选项键是 accept，用户看到的标签是 "Accept (recommended)"
         * 存标签会让下游按键查表的统计恒查不到，所以落盘必须是键
         */
        expect(line.user_choice).toBe("accept");
        expect(line.recommended).toBe("accept");
        expect(line.followed_recommendation).toBe(true);
    });

    test("question-log maps a bare letter answer to the option key", () => {
        writeConfig("true");
        const input = {
            session_id: "session-letter",
            tool_name: "AskUserQuestion",
            tool_use_id: "letter-tool",
            cwd: repo,
            tool_input: {
                questions: [question("plan-publication-approve", ["Accept", "Revise", "Restart"])],
            },
            // 宿主回传的答案只有一个字母
            tool_response: {answers: [{option_label: "B"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.user_choice).toBe("revise");
    });

    test("question-log maps a label carrying its letter prefix", () => {
        writeConfig("true");
        const input = {
            session_id: "session-prefix",
            tool_name: "AskUserQuestion",
            tool_use_id: "prefix-tool",
            cwd: repo,
            tool_input: {
                questions: [question("plan-publication-approve", ["A) Accept (recommended)", "B) Revise", "C) Restart"])],
            },
            tool_response: {answers: [{option_label: "A) Accept (recommended)"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.user_choice).toBe("accept");
        expect(line.recommended).toBe("accept");
    });

    test("question-log resolves by label text, not by registry position", () => {
        writeConfig("true");
        const input = {
            session_id: "session-reorder",
            tool_name: "AskUserQuestion",
            tool_use_id: "reorder-tool",
            cwd: repo,
            tool_input: {
                /*
                 * 花名册键序是 accept/revise/restart，这里技能把 Restart 提到了首位
                 * 按位置取键会记成 accept，即用户没选过的那一项
                 */
                questions: [question("plan-publication-approve", ["Restart (recommended)", "Revise", "Accept"])],
            },
            tool_response: {answers: [{option_label: "Restart (recommended)"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.user_choice).toBe("restart");
        expect(line.recommended).toBe("restart");
        expect(line.followed_recommendation).toBe(true);
    });

    test("question-log resolves a bare letter through the shown options, not the registry order", () => {
        writeConfig("true");
        const input = {
            session_id: "session-letter-reorder",
            tool_name: "AskUserQuestion",
            tool_use_id: "letter-reorder-tool",
            cwd: repo,
            tool_input: {
                questions: [question("plan-publication-approve", ["Restart (recommended)", "Revise", "Accept"])],
            },
            // 用户输入 A，界面上 A 对应 Restart
            tool_response: {answers: [{option_label: "A"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.user_choice).toBe("restart");
    });

    test("question-log keeps the raw label when a letter answer has no matching option", () => {
        writeConfig("true");
        const input = {
            session_id: "session-oob",
            tool_name: "AskUserQuestion",
            tool_use_id: "oob-tool",
            cwd: repo,
            tool_input: {questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise"])]},
            // 界面只有两项，用户输入 D，对应不到任何选项，不去猜
            tool_response: {answers: [{option_label: "D"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.user_choice).toBe("D");
    });

    test("question-log keeps the raw label when the question is not registered", () => {
        writeConfig("true");
        const input = {
            session_id: "session-adhoc",
            tool_name: "AskUserQuestion",
            tool_use_id: "adhoc-tool",
            cwd: repo,
            tool_input: {
                questions: [{question: "Unregistered question", options: [{label: "Yes"}, {label: "No"}]}],
            },
            tool_response: {answers: [{option_label: "Yes"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        // 没有登记就没有可映射的键，按原样保存标签
        expect(line.user_choice).toBe("Yes");
    });

    test("the preference hook honors a preference when the marker is uppercase", () => {
        /*
         * 标记正则带 /i，大写标记能匹配。偏好表和花名册的键都只可能是小写，
         * 不归一就两处都查不到，用户设过的 never-ask 会静默失效，
         * 而日志钩子会归一小写，导致同一次提问的两个钩子算出不同编号
         */
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        const decision = hookOutput(PREFERENCE_HOOK, {
            tool_name: "AskUserQuestion",
            tool_use_id: "upper-pref-tool",
            cwd: repo,
            tool_input: {
                questions: [{
                    question: "Choose an option <parax-qid:PLAN-PUBLICATION-APPROVE>",
                    options: ["Accept (recommended)", "Revise"],
                }],
            },
        }) as {hookSpecificOutput?: {permissionDecision?: string}};
        expect(decision.hookSpecificOutput?.permissionDecision).toBe("deny");
    });

    test("the preference hook reads a prose recommendation that shares a line with the marker", () => {
        /*
         * 散文推荐项只取 Recommendation 那行的前 12 个字来比
         * 标记跟推荐词同行时，12 个字里会混入标记，短选项名就都匹配不上
         */
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        const decision = hookOutput(PREFERENCE_HOOK, {
            tool_name: "AskUserQuestion",
            tool_use_id: "prose-pref-tool",
            cwd: repo,
            tool_input: {
                questions: [question("plan-publication-approve", ["Accept", "Revise", "Restart"], "Recommendation: Accept")],
            },
        }) as {hookSpecificOutput?: {permissionDecisionReason?: string; permissionDecision?: string}};
        expect(decision.hookSpecificOutput?.permissionDecision).toBe("deny");
        expect(decision.hookSpecificOutput?.permissionDecisionReason).toContain("Accept");
    });

    test("question-log does not claim the recommendation was followed when the label is ambiguous", () => {
        /*
         * 推荐项剥掉 (recommended) 尾巴后，可能与另一个选项的文字撞上
         * 用户点的是没带推荐标记的同名项时，不能记成跟随推荐
         */
        writeConfig("true");
        const q = "Pick <parax-qid:plan-publication-approve>";
        const input = {
            session_id: "session-collide",
            tool_name: "AskUserQuestion",
            tool_use_id: "collide-tool",
            cwd: repo,
            tool_input: {
                questions: [{
                    question: q,
                    options: [{label: "Accept (recommended)"}, {label: "Accept"}, {label: "Restart"}],
                }],
            },
            tool_response: {answers: {[q]: "Accept"}},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.followed_recommendation).not.toBe(true);
    });

    test("question-log picks up free-text notes from the real answers-object shape", () => {
        /*
         * 自由文本在真实响应里走 annotations，按问题原文取，并带一个 notes 字段
         * 只认旧数组形状会让 auq-other 这个来源在真实链路上永远无法产生
         */
        writeConfig("true");
        const q = "Pick <parax-qid:plan-publication-approve>";
        const input = {
            session_id: "session-notes",
            tool_name: "AskUserQuestion",
            tool_use_id: "notes-tool",
            cwd: repo,
            tool_input: {
                questions: [{question: q, options: [{label: "Accept (recommended)"}, {label: "Revise"}]}],
            },
            tool_response: {
                answers: {[q]: "Revise"},
                annotations: {[q]: {notes: "prefer a smaller first cut"}},
            },
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.free_text).toBe("prefer a smaller first cut");
        expect(line.source).toBe("auq-other");
    });

    test("a registry that no longer parses stops auto-decide instead of using stale entries", () => {
        /*
         * 整份文件已经不成立时，里面的门型就不可信
         * 不能拿坏数据替用户决定这题不用问
         */
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        const result = withRegistry(
            [["export function getQuestion", "this is not valid typescript {{{\n\nexport function getQuestion"]],
            (hook) => spawnSync(hook, [], {input: preferenceInput(), ...hookEnv()}),
        );
        expectPassThrough({status: result.status, stdout: result.stdout ?? ""});
    });

    test("the log hook stays fail-open when the registry file is unreadable", () => {
        writeConfig("true");
        const tree = mkdtempSync(join(tmpdir(), "parax-question-loghook-"));
        try {
            for (const dir of ["scripts", "hosts", "lib", "bin"]) {
                cpSync(join(ROOT, dir), join(tree, dir), {recursive: true});
            }
            writeFileSync(join(tree, "scripts", "question-registry.ts"), "not valid typescript {{{\n");
            const result = spawnSync(join(tree, "hosts", "claude", "hooks", "question-log-hook"), [], {
                input: JSON.stringify({
                    tool_name: "AskUserQuestion",
                    tool_use_id: "loghook-broken",
                    cwd: repo,
                    tool_input: {questions: [question("plan-publication-approve", ["Accept (recommended)", "Revise"])]},
                    tool_response: {answers: [{option_label: "Accept (recommended)"}]},
                }),
                ...hookEnv(),
            });
            expect(result.status).toBe(0);
        } finally {
            rmSync(tree, {recursive: true, force: true});
        }
    });

    test("question-log leaves recommended unset when the prose line matches more than one option", () => {
        /*
         * 提问前钩子对同样输入判歧义并放行
         * 提问后钩子不能擅自选第一个，否则会错误记录用户跟随了推荐
         */
        writeConfig("true");
        const input = {
            session_id: "session-ambiguous",
            tool_name: "AskUserQuestion",
            tool_use_id: "ambiguous-tool",
            cwd: repo,
            tool_input: {
                questions: [question("plan-publication-approve", ["Revise", "Restart", "Accept"], "Recommendation: Re")],
            },
            tool_response: {answers: [{option_label: "Revise"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.user_choice).toBe("revise");
        expect(line.recommended).toBeUndefined();
        expect(line.followed_recommendation).toBeUndefined();
    });

    test("question-log normalizes an uppercase marker instead of dropping the record", () => {
        /*
         * 标记正则带 /i，大写编号能匹配，但日志 CLI 只收小写 kebab
         * 原样透传会让整条记录被拒，用户选择也会丢失
         */
        writeConfig("true");
        const input = {
            session_id: "session-upper",
            tool_name: "AskUserQuestion",
            tool_use_id: "upper-tool",
            cwd: repo,
            tool_input: {
                questions: [{
                    question: "Choose an option <parax-qid:PLAN-PUBLICATION-APPROVE>",
                    options: ["Accept (recommended)", "Revise", "Restart"],
                }],
            },
            tool_response: {answers: [{option_label: "Accept (recommended)"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.question_id).toBe("plan-publication-approve");
        expect(line.user_choice).toBe("accept");
    });

    test("question-log records a question whose text is nothing but a marker", () => {
        /*
         * 剥掉标记后摘要为空，而日志 CLI 要求非空
         * 原样送过去会拒绝整条记录，导致这次提问不在账上
         */
        writeConfig("true");
        const input = {
            session_id: "session-marker-only",
            tool_name: "AskUserQuestion",
            tool_use_id: "marker-only-tool",
            cwd: repo,
            tool_input: {
                questions: [{
                    question: "<parax-qid:plan-publication-approve>",
                    options: ["Accept (recommended)", "Revise"],
                }],
            },
            tool_response: {answers: [{option_label: "Accept (recommended)"}]},
        };
        expect(runHook(LOG_HOOK, input).status).toBe(0);
        const line = JSON.parse(readFileSync(logFile(), "utf8").trim()) as Record<string, unknown>;
        expect(line.question_id).toBe("plan-publication-approve");
        expect(line.user_choice).toBe("accept");
        expect(String(line.question_summary).length).toBeGreaterThan(0);
    });

    test("an auto-decided question whose text is only a marker still lands in the log", () => {
        /*
         * 剥掉标记后摘要为空时，日志 CLI 会拒收
         * 代答已经发生却没有记录，统计里这次决定就会消失
         */
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        const input = {
            session_id: "session-empty-summary",
            tool_name: "AskUserQuestion",
            tool_use_id: "empty-summary-tool",
            cwd: repo,
            tool_input: {
                questions: [{
                    question: "<parax-qid:plan-publication-approve>",
                    options: ["Accept (recommended)", "Revise"],
                }],
            },
        };
        const decision = hookOutput(PREFERENCE_HOOK, input) as {
            hookSpecificOutput?: {permissionDecision?: string};
        };
        expect(decision.hookSpecificOutput?.permissionDecision).toBe("deny");
        const lines = readFileSync(logFile(), "utf8").trim().split("\n").filter(Boolean);
        expect(lines).toHaveLength(1);
    });

    test("question-log logs free text as auq-other and malformed input remains fail-open", () => {
        writeConfig("true");
        const input = {
            tool_name: "mcp__parax__AskUserQuestion",
            tool_use_id: "other-tool",
            cwd: repo,
            tool_input: {questions: [question("plan-publication-approve", ["Other", "Accept"])]},
            tool_response: {answers: [{option_label: "Other", free_text: "custom answer"}]},
        };
        runHook(LOG_HOOK, input);
        expect(readFileSync(logFile(), "utf8")).toContain('"source":"auq-other"');
        const malformed = runHook(LOG_HOOK, "not-json");
        expect(malformed.status).toBe(0);
    });

    test("passes through every non-AskUserQuestion tool", () => {
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        const payload = {
            tool_input: {
                questions: [question(
                    "plan-publication-approve",
                    ["Accept (recommended)", "Revise"],
                )],
            },
        };
        for (const toolName of [
            "Bash",
            "Edit",
            "Read",
            "mcp__conductor__SomethingElse",
            "askuserquestion",
            "",
        ]) {
            expectPassThrough(
                runHook(PREFERENCE_HOOK, {tool_name: toolName, cwd: repo, ...payload}),
                `Tool ${toolName} was not passed through`,
            );
        }
    });

    test("passes through an input with no tool_name", () => {
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        expectPassThrough(runHook(PREFERENCE_HOOK, {
            cwd: repo,
            tool_input: {
                questions: [question(
                    "plan-publication-approve",
                    ["Accept (recommended)", "Revise"],
                )],
            },
        }));
    });

    test("still recognizes the MCP AskUserQuestion variant", () => {
        writeConfig("true");
        writePreference("plan-publication-approve", "never-ask");
        const output = hookOutput(PREFERENCE_HOOK, {
            tool_name: "mcp__conductor__AskUserQuestion",
            cwd: repo,
            tool_input: {
                questions: [question(
                    "plan-publication-approve",
                    ["Accept (recommended)", "Revise"],
                )],
            },
        }) as {hookSpecificOutput?: {permissionDecision?: string}};
        expect(
            output.hookSpecificOutput?.permissionDecision,
            "MCP AskUserQuestion was treated as a non-question tool",
        ).toBe("deny");
    });
});
