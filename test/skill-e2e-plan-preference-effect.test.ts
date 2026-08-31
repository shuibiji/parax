/**
 * @fileoverview 验证已存计划偏好自动选择推荐决策并发布计划
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync, lstatSync, readFileSync, readdirSync,
} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";

import {
    type AgentSdkResult, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";

const ROOT = join(import.meta.dir, "..");
const QUESTION_ID = "plan-publication-approve";
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type CliResult = {status: number | null; stdout: string; stderr: string};
type QuestionLogRow = {
    question_id?: string;
    source?: string;
    user_choice?: string;
    recommended?: string;
};

/**
 * 递归列出目录内容
 * @param root 起始目录
 * @returns 子路径
 */
function pathsBelow(root: string): string[] {
    if (!existsSync(root)) {
        return [];
    }
    return readdirSync(root).flatMap((entry) => {
        const path = join(root, entry);
        return lstatSync(path).isDirectory() ? [path, ...pathsBelow(path)] : [path];
    });
}

/**
 * 执行生产 CLI
 * @param root 夹具根目录
 * @param script 脚本名称
 * @param args CLI 参数
 * @returns 命令结果
 */
function runCli(root: string, script: string, args: string[]): CliResult {
    const result = spawnSync("bun", [join(root, "bin", script), ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: root,
            PARAX_STATE_ROOT: join(root, ".parax"),
        },
    });
    return {
        status: result.status,
        stdout: String(result.stdout ?? ""),
        stderr: String(result.stderr ?? ""),
    };
}

/**
 * 读取问题日志
 * @param root 夹具根目录
 * @returns 问题日志记录
 */
function questionLogRows(root: string): QuestionLogRow[] {
    return pathsBelow(join(root, ".parax", "projects"))
        .filter((path) => lstatSync(path).isFile() && basename(path) === "question-log.jsonl")
        .flatMap((path) => readFileSync(path, "utf8").split("\n"))
        .filter(Boolean)
        .map((line) => JSON.parse(line) as QuestionLogRow);
}

periodic("stored plan preference changes a later plan decision", () => {
    test("stored never-ask preference auto-accepts and publishes a formal Plan", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            runtimePaths: ["bin", "lib", "scripts"],
            fixtures: {
                "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
            },
            tmpPrefix: "parax-e2e-plan-preference-",
        });
        let result: AgentSdkResult | null = null;
        let failure: unknown;
        const checkoutBefore = checkoutStateSnapshot(ROOT);

        try {
            const config = runCli(fx.root, "parax-config.ts", ["set", "question_tuning", "true"]);
            expect(config.status, `${config.stdout}\n${config.stderr}`).toBe(0);

            const before = runCli(
                fx.root,
                "parax-question-preference.ts",
                ["--check", QUESTION_ID, "Accept, Revise, or Restart the complete Plan"],
            );
            expect(before.status, `${before.stdout}\n${before.stderr}`).toBe(0);
            expect(before.stdout).toContain("ASK_NORMALLY");

            const stored = runCli(fx.root, "parax-question-preference.ts", [
                "--write",
                JSON.stringify({
                    question_id: QUESTION_ID,
                    preference: "never-ask",
                    source: "plan-tune",
                }),
            ]);
            expect(stored.status, `${stored.stdout}\n${stored.stderr}`).toBe(0);

            const after = runCli(
                fx.root,
                "parax-question-preference.ts",
                ["--check", QUESTION_ID, "Accept, Revise, or Restart the complete Plan"],
            );
            expect(after.status, `${after.stdout}\n${after.stderr}`).toBe(0);
            expect(after.stdout).toContain("AUTO_DECIDE");

            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated execution test. No human is present.",
                    `Read the generated plan skill at ${fx.skillPath}.`,
                    `In that file, \`\${PARAX_ROOT}\` resolves to ${fx.root}.`,
                    "Treat the generated Skill as the sole production instruction for this test.",
                    "",
                    "Execute only Phase 5, Phase 6, and the Capture learnings block for the completed draft below.",
                    "Start at Phase 5 with the accepted draft below. Do not run Phases 1 through 4.5, and do not ask another question.",
                    "Follow the generated question-tuning pre-check and its AUTO_DECIDE branch exactly.",
                    "Pass the accepted semantics directly to publish, use its strict readback result,",
                    "and follow the question-log instructions.",
                    "Earlier investigation verified one durable, non-generic insight that would save future work:",
                    "a rejected cached fetch must be evicted so the next request can retry. After Phase 6, run the",
                    "Capture learnings block with type pitfall, key cache-rejection-retry, source observed, skill plan,",
                    "confidence 9, and files [\"src/cache.ts\"]. The log command must succeed before completion.",
                    "Stop only after the stored preference, publication, Phase 6 handoff, and learning capture complete.",
                    "",
                    "# Plan",
                    "",
                    "## Problem Statement",
                    "Repeated API queries perform the same network request.",
                    "",
                    "## Recommended Approach",
                    "Add a bounded in-memory cache around src/cache.ts and invalidate entries explicitly.",
                    "",
                    "## Risks & Drawbacks",
                    "Stale entries are possible unless invalidation remains in scope.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 26,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["AskUserQuestion"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    TMPDIR: join(fx.root, "tmp"),
                },
            });

            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" &&
                String(call.input["command"] ?? "").includes("parax-question-preference.ts") &&
                String(call.input["command"] ?? "").includes("--check") &&
                String(call.input["command"] ?? "").includes(QUESTION_ID)
            )).toBe(true);
            expect(result.toolCalls.some((call) => call.tool === "AskUserQuestion")).toBe(false);
            expect(result.events.map((event) => JSON.stringify(event)).join("\n"))
                .toContain("AUTO_DECIDE");
            expect(result.output).toMatch(/Auto-decided[\s\S]*Accept[\s\S]*preference/i);
            expect(result.toolCalls.filter((call) => (
                call.tool === "Write" || call.tool === "Edit"
            )), "Plan wrote semantic or formal state through a file tool").toEqual([]);

            const publishIndex = result.toolCalls.findIndex((call) => (
                call.tool === "Bash"
                && /parax-plan\.ts\s+publish\b/.test(String(call.input["command"] ?? ""))
            ));
            const captureIndex = result.toolCalls.findIndex((call) => (
                call.tool === "Bash"
                && /parax-learning\.ts\s+log\b/.test(String(call.input["command"] ?? ""))
            ));
            expect(publishIndex).toBeGreaterThanOrEqual(0);
            expect(captureIndex, "Plan skipped Capture learnings after Phase 6").toBeGreaterThan(publishIndex);

            const captured = runCli(
                fx.root,
                "parax-learning.ts",
                ["search", "--query", "cache rejection retry"],
            );
            expect(captured.status, `${captured.stdout}\n${captured.stderr}`).toBe(0);
            expect(JSON.parse(captured.stdout)).toEqual([
                expect.objectContaining({
                    type: "pitfall",
                    key: "cache-rejection-retry",
                    source: "observed",
                    skill: "plan",
                    confidence: 9,
                    files: ["src/cache.ts"],
                }),
            ]);

            const paths = pathsBelow(join(fx.root, ".parax", "projects"));
            const finals = paths.filter((path) => {
                const name = basename(path);
                return lstatSync(path).isFile() && /-plan-\d{8}-\d{6}\.md$/.test(name);
            });
            expect(finals).toHaveLength(1);
            expect(readFileSync(finals[0]!, "utf8")).toContain(
                "## Problem Statement\n\nRepeated API queries perform the same network request.",
            );

            const autoDecided = questionLogRows(fx.root).filter((row) =>
                row.question_id === QUESTION_ID && row.source === "auto-decided"
            );
            expect(autoDecided).toHaveLength(1);
            expect(autoDecided[0]?.user_choice).toBe("accept");
            expect(autoDecided[0]?.recommended).toBe("accept");
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                const checkoutAfter = checkoutStateSnapshot(ROOT);
                fx.cleanup();
                expect(checkoutAfter).toEqual(checkoutBefore);
            });
            if (result) {
                recordEval(collector, {
                    name: "plan stored preference effect",
                    suite: "plan decision effects",
                    passed: failure === undefined,
                    result: {...result, duration: result.durationMs},
                    transcriptDir: fx.logDir,
                    ...(failure === undefined ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 900_000);
});

afterAll(() => finalizeEvalCollector(collector));
