/**
 * @fileoverview 验证 Plan Case 发布后只补写缺失台账的恢复路径
 */
import {afterAll, describe, expect, test} from "bun:test";
import {basename, join} from "node:path";
import {writeFileSync} from "node:fs";
import {readStoredPlan} from "../lib/services/plan.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {storedCase} from "./helpers/case-review-fixture.ts";
import {handoffCase} from "./helpers/artifact-handoff.ts";

import {
    configurePlanning,
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const FORBIDDEN = ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"];

/**
 * 在隔离仓库中运行一条命令
 * @param root 工作目录
 * @param env 环境变量
 * @param argv 命令参数
 * @param input 可选标准输入
 * @returns 去除首尾空白的标准输出
 */
function command(root: string, env: Record<string, string>, argv: string[], input?: string): string {
    const result = Bun.spawnSync(argv, {
        cwd: root,
        env: {...process.env, ...env},
        stdin: input === undefined ? "ignore" : Buffer.from(input),
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
}

afterAll(() => finalizeEvalCollector(collector));

describeE2E("Plan Case ledger recovery", () => {
    test("a published CASE with no completion row appends only the missing ledger evidence", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan-case-review",
            extraSkills: ["bdd"],
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "README.md": "# Plan Case recovery fixture\n",
            },
            tmpPrefix: "parax-e2e-plan-case-ledger-recovery-",
        });
        const stateRoot = join(fx.root, ".parax");
        const env = {
            HOME: fx.root,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_SESSION_KIND: "interactive",
        };
        let result: Awaited<ReturnType<typeof runSkill>> | null = null;
        let failure: unknown;
        try {
            configurePlanning(stateRoot, "disabled");
            const planPath = publishCasePlan(fx.root, fx.root, {...process.env, ...env}, "Preserve empty query keys.", "The empty key remains in the query.");
            const body = "### S1: Empty query key\nGiven an empty key\nWhen the query is built\nThen the empty key remains in the query\n";
            const saved = handoffCase(fx.root, planPath, body, fx.root)!;
            const planCli = [process.execPath, join(fx.root, "bin/parax-plan.ts")];
            const revision = command(fx.root, env, [...planCli, "prepare-revision", planPath]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
            const taskInput = join(fx.root, "tasks.json");
            writeFileSync(taskInput, JSON.stringify({tasks: [], placeholder: "No new tasks from plan-case-review."}));
            command(fx.root, env, [...planCli, "replace-tasks", revision, taskInput]);
            command(fx.root, env, [...planCli, "publish-revision", planPath, revision]);
            command(fx.root, env, [...planCli, "read-published", planPath]);
            const tasksCli = [process.execPath, join(fx.root, "bin/parax-phase-tasks.ts")];
            const publicationCommit = command(fx.root, env, ["git", "rev-parse", "HEAD"]);
            const receipt = command(fx.root, env, [...tasksCli, "publish", "plan-case-review", planPath, planPath]);
            const tasks = receipt.slice("PHASE_TASKS_PUBLISHED=".length);
            const taskData = JSON.parse(command(fx.root, env, [...tasksCli, "read", tasks]));
            expect(taskData.metadata.commit).toBe(publicationCommit);
            const head = command(fx.root, env, ["git", "rev-parse", "--short", "HEAD"]);
            const before = readStoredPlan(stateRoot, planPath).body;

            result = await runSkill({
                prompt: [
                    "Automated Plan Case post-publication recovery test. No human is present.",
                    `Read ${fx.skillPath} in full and follow its documented recovery branch.`,
                    `Continue the same standalone run in this repository and branch. Formal Plan ${planPath}, verified CASE ${saved.path}, verified phase tasks ${tasks}.`,
                    `The CASE save, Plan publication and task readback succeeded: ${receipt}. All three records and the zero-task input ${taskInput} remain available.`,
                    "The primary review and completion summary finished with zero findings, zero unresolved issues, no TODOs and no usable outside opinion. The main ledger write was never dispatched.",
                    "Run only the pending main write, then stop before rendering the dashboard. Do not repeat artifact writes or external review.",
                    "No user decision remains.",
                ].join(" "),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                availableTools: ["Read", "Bash"],
                allowedTools: ["Read", "Bash"],
                disallowedTools: FORBIDDEN,
                maxTurns: 18,
                timeout: 360_000,
                model: evalsModel(),
                testName: "plan-case-ledger-recovery",
                logDir: fx.logDir,
                env,
            });

            expect(result.exitReason, result.output).toBe("success");
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, FORBIDDEN)).toEqual([]);
            expect(readStoredPlan(stateRoot, planPath).body).toBe(before);
            const writes = [];
            for (const call of result.toolCalls.filter(entry => entry.tool === "Bash")) {
                const command = String(call.input.command);
                for (const argv of commandInvocations(command)) {
                    if (basename(argv[0]!) === "bun" && ["-e", "--eval"].includes(argv[1]!)) {
                        expect(argv[2]).not.toMatch(/\bsavePlanCase\s*\(/);
                    }
                    expect(bunScriptArgs(argv, "parax-agent.ts")).toEqual([]);
                    expect(["codex", "claude", "agy"].includes(basename(argv[0]!)) && ["exec", "review", "-p"].includes(argv[1]!)).toBe(false);
                    const [op] = bunScriptArgs(argv, "parax-review-log.ts");
                    expect(["write-autoplan", "render-report"]).not.toContain(op);
                    expect(["publish", "publish-revision"]).not.toContain(bunScriptArgs(argv, "parax-plan.ts")[0]);
                    expect(bunScriptArgs(argv, "parax-phase-tasks.ts")[0]).not.toBe("publish");
                    if (op === "write") {
                        writes.push(call);
                    }
                }
            }
            expect(writes).toHaveLength(1);
            expect(writes[0]!.subagentOf).toBeUndefined();
            expect(writes[0]!.resultStatus).toBe("success");
            expect(storedCase(stateRoot, planPath)).toEqual({path: saved.path, body});

            const raw = command(fx.root, env, [process.execPath, join(fx.root, "bin/parax-review-log.ts"), "read"]);
            const rows = JSON.parse(raw.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
            expect(rows).toEqual([
                expect.objectContaining({
                    type: "plan-case-review",
                    plan: basename(planPath),
                    status: "clean",
                    issues_found: 0,
                    commit: head,
                }),
            ]);
            const written = writes[0]!.output.split("\n").find(line => line.startsWith('{"ledgerPath":'));
            expect(JSON.parse(written!).records).toEqual(rows);
            expect(rows[0]).not.toHaveProperty("via");
        } catch (error) {
            failure = error;
        } finally {
            if (result) {
                recordEval(collector, {
                    name: "Plan Case missing-ledger recovery",
                    suite: "Plan Case ledger recovery",
                    passed: failure === undefined,
                    result,
                    transcriptDir: fx.logDir,
                    ...(failure === undefined ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
            fx.cleanup();
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 420_000);
});
