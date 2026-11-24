/**
 * @fileoverview 验证 Plan Tune 两宿主正文命令的开关、偏好、统计和导入
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill, renderTemplate} from "../scripts/gen-skill-docs.ts";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";
import {getQuestion, listQuestions} from "../scripts/question-registry.ts";
import {rewriteClaudeSkill} from "../setup.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills/plan-tune/SKILL.md.tmpl");
const source = readFileSync(TEMPLATE, "utf8");
const outputs = [
    ["claude", rewriteClaudeSkillInvocations(renderTemplate(source, "plan-tune"), ["plan-tune"])],
    ["codex", buildExternalSkill(getHostConfig("codex"), "plan-tune", TEMPLATE, ROOT).files[0]!.content],
] as const;
let home: string;
let state: string;
let project: string;
let env: NodeJS.ProcessEnv;

/**
 * 提取业务章节中的命令
 * @param output 宿主生成物
 * @param heading 章节标题
 * @param index 章节内的命令序号
 */
function block(output: string, heading: string, index = 0): string {
    const start = output.indexOf(`\n## ${heading}\n`);
    expect(start, heading).toBeGreaterThan(-1);
    const end = output.indexOf("\n## ", start + 1);
    const section = output.slice(start, end < 0 ? undefined : end);
    const commands = [...section.matchAll(/```bash\n([\s\S]*?)```/g)];
    expect(commands.length, heading).toBeGreaterThan(index);
    return commands[index]![1]!;
}

/**
 * 在隔离项目中执行命令
 * @param args 命令及参数
 * @param overrides 环境变量覆盖值
 */
function run(args: string[], overrides: NodeJS.ProcessEnv = {}) {
    const result = Bun.spawnSync(args, {
        cwd: home, env: {...env, ...overrides}, stdout: "pipe", stderr: "pipe",
    });
    return {code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
}

/**
 * 执行模板中的固定命令
 * @param output 宿主生成物
 * @param heading 章节标题
 * @param overrides 环境变量覆盖值
 * @param index 章节内的命令序号
 */
function execute(output: string, heading: string, overrides: NodeJS.ProcessEnv = {}, index = 0) {
    return run(["bash", "-c", block(output, heading, index)], overrides);
}

/**
 * 执行读取命令并解析 JSON
 * @param output 宿主生成物
 * @param heading 章节标题
 */
function json(output: string, heading: string) {
    const result = execute(output, heading);
    expect(result.code, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
}

/**
 * 通过生产 CLI 写入问题记录
 * @param record 字段覆盖值
 */
function seed(record: Record<string, unknown>): void {
    const result = run([process.execPath, join(ROOT, "bin/parax-question-log.ts"), JSON.stringify({
        skill: "plan-tune", question_id: "sample-question", question_summary: "Choose a setting",
        user_choice: "accept", ...record,
    })]);
    expect(result.code, result.stderr).toBe(0);
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-tune-flow-"));
    const runtime = join(home, "runtime's files");
    symlinkSync(ROOT, runtime, "dir");
    state = join(home, "state's files");
    project = join(state, "projects", "tune-fixture");
    env = {...process.env, HOME: home, TMPDIR: home, PARAX_ROOT: runtime,
        PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: "tune-fixture", SLUG: undefined,
        GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined,
        GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null"};
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

for (const [host, output] of outputs) {
    describe(`Plan Tune ${host} commands`, () => {
        for (const heading of ["Consent and switch", "Set a preference", "Stats"]) {
            test(`runs ${heading} from the default installation without PARAX_ROOT`, () => {
                const runtime = join(home, getHostConfig(host).globalRoot);
                mkdirSync(dirname(runtime), {recursive: true});
                symlinkSync(ROOT, runtime, "dir");
                delete env.PARAX_ROOT;
                const installed = host === "claude" ? rewriteClaudeSkill(output, runtime) : output;
                const command = block(installed, heading).replace("<one JSON-encoded preference object>", JSON.stringify({
                    question_id: "test-question", preference: "never-ask", source: "plan-tune",
                }));
                const result = run(["bash", "-c", command], {TUNE_ACTION: "enable"});
                expect(result.code, result.stderr).toBe(0);
                if (heading === "Consent and switch") {
                    expect(result.stdout).toBe("QUESTION_TUNING: true\n");
                    expect(existsSync(join(state, ".question-tuning-prompted"))).toBe(true);
                } else if (heading === "Set a preference") {
                    expect(result.stdout).toContain("OK: test-question");
                    expect(JSON.parse(readFileSync(join(project, "question-preferences.json"), "utf8"))).toEqual({"test-question": "never-ask"});
                } else {
                    expect(result.stdout).toContain("TOTAL: 0\n");
                    expect(JSON.parse(result.stdout.trim().split("\n").at(-1)!).total_logged).toBe(0);
                }
            });
        }

        test("ignores the consent marker while tuning is enabled", () => {
            const enabled = run([process.execPath, join(ROOT, "bin/parax-config.ts"), "set", "question_tuning", "true"]);
            expect(enabled.code, enabled.stderr).toBe(0);
            const marker = join(state, ".question-tuning-prompted");
            mkdirSync(marker);
            expect(json(output, "Read current state")).toEqual({question_tuning: "true", project: "tune-fixture", consent_required: false});
            expect(json(output, "Review question log").status).toBe("absent");
            const disabled = execute(output, "Consent and switch", {TUNE_ACTION: "disable"});
            expect(disabled.code, disabled.stderr).toBe(0);
            expect(disabled.stdout).toBe("QUESTION_TUNING: false\n");
            const required = execute(output, "Read current state");
            expect(required.code).not.toBe(0);
            expect(required.stderr).toContain("Consent marker is not a file");
        });

        for (const failed of ["question-preferences.json", "question-log.jsonl"]) {
            test(`preserves independent statistics when ${failed} is unreadable`, () => {
                seed({source: "hook"});
                const written = run([process.execPath, join(ROOT, "bin/parax-question-preference.ts"), "--write", JSON.stringify({
                    question_id: "test-question", preference: "always-ask", source: "plan-tune",
                })]);
                expect(written.code, written.stderr).toBe(0);
                rmSync(join(project, failed));
                mkdirSync(join(project, failed));
                const result = execute(output, "Stats");
                expect(result.code).not.toBe(0);
                expect(result.stderr).toContain(failed);
                expect(result.stdout).not.toBe("");
                if (failed === "question-preferences.json") {
                    expect(JSON.parse(result.stdout)).toMatchObject({total_logged: 1, by_source: {hook: 1}, marked: 1});
                } else {
                    expect(result.stdout).toBe("TOTAL: 1\nALWAYS_ASK: 1\nNEVER_ASK: 0\nASK_ONLY_ONE_WAY: 0\nINERT_ONE_WAY: 0\n");
                }
            });
        }

        test("checks consent before routing and records only a selected action", () => {
            const marker = join(state, ".question-tuning-prompted");
            expect(json(output, "Read current state")).toEqual({question_tuning: "false", project: "tune-fixture", consent_required: true});
            expect(existsSync(marker)).toBe(false);
            const cancel = execute(output, "Consent and switch", {TUNE_ACTION: "cancel"});
            expect(cancel.code, cancel.stderr).toBe(0);
            expect(cancel.stdout).toBe("QUESTION_TUNING: false\n");
            expect(existsSync(marker)).toBe(true);
            expect(json(output, "Read current state").consent_required).toBe(false);
            const enable = execute(output, "Consent and switch", {TUNE_ACTION: "enable"});
            expect(enable.code, enable.stderr).toBe(0);
            expect(enable.stdout).toBe("QUESTION_TUNING: true\n");
            seed({});
            const before = readFileSync(join(project, "question-log.jsonl"), "utf8");
            const disable = execute(output, "Consent and switch", {TUNE_ACTION: "disable"});
            expect(disable.code, disable.stderr).toBe(0);
            expect(disable.stdout).toBe("QUESTION_TUNING: false\n");
            expect(readFileSync(join(project, "question-log.jsonl"), "utf8")).toBe(before);
        });

        test("reports empty data without inventing records or automatic decisions", () => {
            expect(json(output, "Review question log")).toMatchObject({status: "absent", record_count: 0, rows: []});
            expect(json(output, "Recent automatic decisions")).toEqual([]);
            expect(json(output, "Audit unmarked questions")).toMatchObject({status: "absent", rows: []});
            const stats = execute(output, "Stats");
            expect(stats.code, stats.stderr).toBe(0);
            expect(stats.stdout).toContain("TOTAL: 0\n");
            expect(JSON.parse(stats.stdout.trim().split("\n").at(-1)!)).toEqual({
                total_logged: 0, by_source: {agent: 0, hook: 0, "auq-other": 0, "auto-decided": 0, "codex-import-marker": 0, "codex-import-pattern": 0},
                marked: 0, marked_percent: 0, auto_decided: 0,
            });
            expect(existsSync(join(project, "question-log.jsonl"))).toBe(false);
        });

        test("passes quoted user text as JSON data and reads back the saved preference", () => {
            const phrase = "Don't run $(touch injected); use `data` and \"quotes\"\n保留这段用户原文";
            const input = JSON.stringify({question_id: "test-question", preference: "never-ask", source: "plan-tune", free_text: phrase});
            const command = block(output, "Set a preference").replace("<one JSON-encoded preference object>", input);
            const result = run(["bash", "-c", command]);
            expect(result.code, result.stderr).toBe(0);
            expect(result.stdout).toContain("stored but inactive");
            expect(JSON.parse(readFileSync(join(project, "question-preferences.json"), "utf8"))).toEqual({"test-question": "never-ask"});
            expect(JSON.parse(readFileSync(join(project, "question-events.jsonl"), "utf8")).free_text).toBe(phrase.replace(/\n+/g, " "));
            expect(existsSync(join(home, "injected"))).toBe(false);
        });

        test("propagates source rejection and clears only the selected preference", () => {
            for (const [id, preference] of [["first-question", "never-ask"], ["second-question", "always-ask"]]) {
                const command = block(output, "Set a preference").replace("<one JSON-encoded preference object>", JSON.stringify({question_id: id, preference, source: "plan-tune"}));
                const written = run(["bash", "-c", command]);
                expect(written.code, written.stderr).toBe(0);
            }
            const rejected = run(["bash", "-c", block(output, "Set a preference").replace("<one JSON-encoded preference object>", JSON.stringify({question_id: "first-question", preference: "always-ask", source: "inline-file"}))]);
            expect(rejected.code).toBe(2);
            expect(rejected.stdout).toBe("");
            expect(json(output, "Clear preferences")).toEqual({"first-question": "never-ask", "second-question": "always-ask"});
            const missingScope = execute(output, "Clear preferences", {QUESTION_ID: undefined}, 1);
            expect(missingScope.code).not.toBe(0);
            expect(json(output, "Clear preferences")).toEqual({"first-question": "never-ask", "second-question": "always-ask"});
            const cleared = execute(output, "Clear preferences", {QUESTION_ID: "first-question"}, 1);
            expect(cleared.code, cleared.stderr).toBe(0);
            expect(JSON.parse(cleared.stdout.slice(cleared.stdout.indexOf("{")))).toEqual({"second-question": "always-ask"});
            const all = execute(output, "Clear preferences", {QUESTION_ID: ""}, 1);
            expect(all.code, all.stderr).toBe(0);
            expect(all.stdout).toEndWith("{}\n");
        });

        test("aggregates the full log while limiting displayed rows to twenty and ten", () => {
            const sources = ["agent", "hook", "auq-other", "codex-import-marker", "codex-import-pattern"];
            for (let i = 0; i < 25; i++) {
                seed({question_id: `ordinary-${i}`, source: sources[i % sources.length]});
            }
            for (let i = 0; i < 12; i++) {
                seed({question_id: `auto-${i}`, source: "auto-decided"});
                seed({question_id: `hook-${String(i).padStart(10, "0")}`, source: "hook"});
            }
            seed({question_id: "hot-question", recommended: "accept"});
            seed({question_id: "hot-question", recommended: "accept", user_choice: "reject"});
            const review = json(output, "Review question log");
            expect(review.record_count).toBe(51);
            expect(review.rows).toHaveLength(20);
            expect(review.rows[0]).toMatchObject({question_id: "hot-question", count: 2, followed: 1, overridden: 1});
            const automatic = json(output, "Recent automatic decisions");
            expect(automatic.map((row: {question_id: string}) => row.question_id)).toEqual(Array.from({length: 10}, (_, i) => `auto-${11 - i}`));
            expect(json(output, "Audit unmarked questions").rows).toHaveLength(10);
            const stats = execute(output, "Stats");
            expect(stats.code, stats.stderr).toBe(0);
            expect(JSON.parse(stats.stdout.trim().split("\n").at(-1)!)).toEqual({
                total_logged: 51, by_source: {agent: 7, hook: 17, "auq-other": 5, "auto-decided": 12, "codex-import-marker": 5, "codex-import-pattern": 5},
                marked: 39, marked_percent: 76, auto_decided: 12,
            });
        });

        test("all inspection snippets use the shared tolerant reader", () => {
            seed({source: "auto-decided"});
            const file = join(project, "question-log.jsonl");
            const original = readFileSync(file, "utf8");
            writeFileSync(file, `bad-before\n${original}bad-after\n`);
            expect(json(output, "Review question log").record_count).toBe(1);
            expect(json(output, "Recent automatic decisions")).toHaveLength(1);
            expect(json(output, "Audit unmarked questions").rows).toEqual([]);
            const stats = execute(output, "Stats");
            expect(stats.code, stats.stderr).toBe(0);
            expect(JSON.parse(stats.stdout.trim().split("\n").at(-1)!).total_logged).toBe(1);
        });

        test("stops log inspection and consent when required state is unreadable", () => {
            mkdirSync(join(project, "question-log.jsonl"), {recursive: true});
            for (const heading of ["Review question log", "Recent automatic decisions", "Audit unmarked questions"]) {
                const result = execute(output, heading);
                expect(result.code, heading).not.toBe(0);
                expect(result.stdout, heading).toBe("");
            }
            writeFileSync(join(state, "config.json"), "not-json");
            const result = execute(output, "Read current state");
            expect(result.code).not.toBe(0);
            expect(result.stdout).toBe("");
            expect(existsSync(join(state, ".question-tuning-prompted"))).toBe(false);
        });

        test("explicit import snippets use the recorded project and preserve event identity", () => {
            const cwd = join(home, "session-project");
            const sessions = join(home, "sessions");
            mkdirSync(cwd);
            mkdirSync(sessions);
            const session = join(sessions, "rollout-test.jsonl");
            writeFileSync(session, [
                {type: "session_meta", payload: {id: "session-test", cwd}},
                {type: "event_msg", payload: {type: "agent_message", message: "D1 — Choose <parax-qid:test-question>\nA) First\nB) Second"}},
                {type: "event_msg", payload: {type: "user_message", message: "B"}},
            ].map((row) => JSON.stringify(row)).join("\n") + "\n");
            for (let i = 0; i < 3; i++) {
                const result = execute(output, "Explicit Codex session import", {CODEX_SESSIONS_ROOT: sessions, SESSION_PATH: session, SINCE: "2000-01-01T00:00:00Z"}, i);
                expect(result.code, result.stderr).toBe(0);
                expect(result.stdout).toContain(i === 0 ? "IMPORTED: 1" : "DEDUP: 1");
            }
            const records = readFileSync(join(state, "projects", "session-project", "question-log.jsonl"), "utf8").trim().split("\n");
            expect(records).toHaveLength(1);
            expect(JSON.parse(records[0]!)).toMatchObject({skill: "codex", source: "codex-import-marker", user_choice: "Second"});
            expect(existsSync(join(project, "question-log.jsonl"))).toBe(false);
        });
    });
}

test("Plan Tune uses only its contracted controls and keeps confirmation rules in the body", () => {
    expect(source.indexOf("## Consent and switch")).toBeLessThan(source.indexOf("## Select the operation"));
    expect(getQuestion("plan-tune-enable")).toMatchObject({door_type: "two-way", options: ["enable", "cancel"]});
    expect(listQuestions().filter((question) => question.skill === "plan-tune").map((question) => question.id)).toEqual(["plan-tune-enable", "plan-tune-confirm-mutation"]);
    for (const [, output] of outputs) {
        expect(output).toContain("<parax-qid:plan-tune-enable>");
        expect(output).toContain("<parax-qid:plan-tune-confirm-mutation>");
        expect(output).toContain("A pending or failed question is not a decision");
        expect(output).toContain("logs are not management inputs");
        expect(output).toContain("Follow-rate is followed / (followed + overridden)");
        expect(output).toContain("not necessarily registered or eligible");
        expect(output).toContain("does not edit another skill");
    }
});
