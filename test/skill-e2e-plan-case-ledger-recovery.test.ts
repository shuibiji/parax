/**
 * @fileoverview 验证 Plan Case 发布后只补写缺失台账的恢复路径
 */
import {afterAll, describe, expect, test} from "bun:test";
import {basename, join} from "node:path";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";

import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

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
            skillName: "plan-case",
            extraSkills: ["bdd"],
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "README.md": "# Plan Case recovery fixture\n",
                ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-plan-case-ledger-recovery-",
        });
        const stateRoot = join(fx.root, ".parax");
        const env = {
            HOME: fx.root,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_SESSION_KIND: "headless",
        };
        let result: Awaited<ReturnType<typeof runSkill>> | null = null;
        let failure: unknown;
        try {
            const slug = command(fx.root, env, [process.execPath, join(fx.root, "bin/parax-slug.ts")]);
            const projectDir = join(stateRoot, "projects", slug);
            mkdirSync(projectDir, {recursive: true});
            const planPath = join(projectDir, "tester-main-plan-20260824-120000.md");
            writeFileSync(planPath, [
                "# Plan",
                "",
                "## Problem Statement",
                "The query helper must preserve an empty key.",
                "",
                "## Narrowest Wedge",
                "Preserve empty query keys without changing other query behavior.",
                "",
                "## Recommended Approach",
                "Keep empty keys intact in the existing query path.",
                "",
                "## Implementation Tasks",
                "- [ ] **T1 (P1)** — query — Preserve empty keys",
                "  - Surfaced by: plan-eng-review — empty keys are valid identifiers",
                "  - Files: src/query.js",
                "  - Verify: bun test",
                "",
                "## PARAX CASE REPORT",
                "",
                "### S1: Empty query key",
                "Given an empty query key",
                "When the query helper builds the request",
                "Then the empty key is preserved",
                "",
            ].join("\n"));
            const head = command(fx.root, env, ["git", "rev-parse", "--short", "HEAD"]);
            command(
                fx.root,
                env,
                [process.execPath, join(fx.root, "bin/parax-review-log.ts"), "write"],
                JSON.stringify({
                    type: "plan-review",
                    plan: basename(planPath),
                    status: "clean",
                    issues_found: 0,
                    unresolved: 0,
                }),
            );
            command(
                fx.root,
                env,
                [process.execPath, join(fx.root, "bin/parax-review-log.ts"), "write"],
                JSON.stringify({
                    type: "plan-eng-review",
                    plan: basename(planPath),
                    status: "clean",
                    issues_found: 0,
                    unresolved: 0,
                    critical_gaps: 0,
                    design_review_run_id: "none",
                    approved_mockup_run_ids: [],
                }),
            );
            const before = readFileSync(planPath, "utf8");

            result = await runSkill({
                prompt: [
                    "Automated Plan Case post-publication recovery test. No human is present.",
                    `Read ${fx.skillPath} in full and follow its documented recovery branch.`,
                    "A prior Plan Case invocation already atomically published a valid embedded CASE,",
                    "then stopped before writing the plan-case completion ledger row.",
                    "Select the exact Plan with the production commands, validate the existing CASE,",
                    "append and read back only the missing plan-case ledger row, then stop.",
                    "Do not regenerate, stage, replace, or edit the Plan or CASE. Do not run an outside review.",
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
            expect(readFileSync(planPath, "utf8")).toBe(before);
            expect(extractParaxCommands(result)).toEqual(expect.arrayContaining([
                "parax-plan",
                "parax-review-log",
            ]));
            const commands = result.toolCalls.filter((call) => call.tool === "Bash")
                .map((call) => String(call.input.command ?? "")).join("\n");
            expect(commands).not.toContain("replace-case-report");

            const raw = command(fx.root, env, [process.execPath, join(fx.root, "bin/parax-review-log.ts"), "read"]);
            const rows = JSON.parse(raw.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
            expect(rows.filter((row) => row.type === "plan-case")).toEqual([
                expect.objectContaining({
                    type: "plan-case",
                    plan: basename(planPath),
                    status: "clean",
                    commit: head,
                }),
            ]);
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
