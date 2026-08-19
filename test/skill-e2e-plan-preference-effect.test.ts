/**
 * @fileoverview A stored plan preference must auto-select the recommended real plan decision.
 *
 * Tier: periodic. Cost: paid. Method: isolate project state, write the preference through the
 * production CLI, run the generated plan skill with AskUserQuestion unavailable, and assert the
 * recommended publication effect plus its auto-decided question-log row.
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
const QUESTION_ID = "plan-premises-confirm";
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type CliResult = {status: number | null; stdout: string; stderr: string};
type QuestionLogRow = {
    question_id?: string;
    source?: string;
    user_choice?: string;
    recommended?: string;
};

function pathsBelow(root: string): string[] {
    if (!existsSync(root)) { return []; }
    return readdirSync(root).flatMap((entry) => {
        const path = join(root, entry);
        return lstatSync(path).isDirectory() ? [path, ...pathsBelow(path)] : [path];
    });
}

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

function questionLogRows(root: string): QuestionLogRow[] {
    return pathsBelow(join(root, ".parax", "projects"))
        .filter((path) => lstatSync(path).isFile() && basename(path) === "question-log.jsonl")
        .flatMap((path) => readFileSync(path, "utf8").split("\n"))
        .filter(Boolean)
        .map((line) => JSON.parse(line) as QuestionLogRow);
}

periodic("stored plan preference changes a later plan decision", () => {
    test("stored never-ask preference auto-accepts and publishes a real staged plan", async () => {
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
                ["--check", QUESTION_ID, "Confirm premises before publishing the plan"],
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
                ["--check", QUESTION_ID, "Confirm premises before publishing the plan"],
            );
            expect(after.status, `${after.stdout}\n${after.stderr}`).toBe(0);
            expect(after.stdout).toContain("AUTO_DECIDE");

            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated execution test. No human is present.",
                    `Read the generated plan skill at ${fx.skillPath}.`,
                    `Then read ${join(fx.root, "skills", "plan", "sections", "plan-writing.md")} in full.`,
                    `In those files, \`\${PARAX_ROOT}\` resolves to ${fx.root}.`,
                    "",
                    "Execute only Step 6.2 and Step 6.3 for the completed draft below.",
                    "Do not run Steps 1-5, outside voices, learnings, routing injection, or another question.",
                    "Follow the generated question-tuning pre-check and its AUTO_DECIDE branch exactly.",
                    "Use the production prepare, readback, decision, publish, cleanup, and question-log instructions.",
                    "Stop immediately after the stored-preference outcome is complete.",
                    "",
                    "# Plan: Add query caching",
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
                maxTurns: 20,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["AskUserQuestion"],
                permissionMode: "bypassPermissions",
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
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

            const paths = pathsBelow(join(fx.root, ".parax", "projects"));
            const finals = paths.filter((path) => {
                const name = basename(path);
                return lstatSync(path).isFile() && name.includes("-plan-") &&
                    name.endsWith(".md") && !name.endsWith("-plan-case.md");
            });
            expect(finals).toHaveLength(1);
            expect(readFileSync(finals[0]!, "utf8")).toContain("# Plan: Add query caching");
            expect(paths.filter((path) => path.endsWith(".md.partial"))).toEqual([]);
            expect(paths.filter((path) => path.endsWith(".md.lock"))).toEqual([]);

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
        if (failure !== undefined) throw failure;
    }, 900_000);
});

afterAll(() => finalizeEvalCollector(collector));
