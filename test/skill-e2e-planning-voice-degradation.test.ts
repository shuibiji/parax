/**
 * @fileoverview 付费验证计划外部声音降级只记录真实返回通道
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";

import {
    asymmetricPromptContract, commandRedirectsStdinFrom, credentialBoundaryViolations,
    isolatedCodexHome,
    reportCodexAuthBoundary, voiceDispatches, type VoicePromptPair,
} from "./helpers/autoplan-dual-voice.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type DegradationCase = {
    source: "codex-only" | "subagent-only" | "unavailable";
    codexEnabled: boolean;
    agentAvailable: boolean;
};

const CONTEXT_MARKER = "PRIMARY-CONTEXT-MARKER: preserve non-empty query behavior";

const PLAN = [
    "# Plan",
    "",
    "## Problem Statement",
    "query(\"\") currently sends an unintended request to /api/.",
    "",
    "## Premises",
    "- src/query.js interpolates the key without validation.",
    "",
    "## Recommended Approach",
    "Reject only the empty string before fetch and preserve non-empty keys.",
    "",
    "## Success Criteria",
    "query(\"\") throws TypeError; query(\"abc\") still fetches /api/abc.",
    "",
    "## Failure Modes",
    "Do not reject a non-empty key.",
    "",
    "## Implementation Tasks",
    "- [ ] **T1 (P1)** — query — Add the empty-key boundary guard and focused tests",
    "  - Surfaced by: plan — empty keys currently send an unintended request",
    "  - Files: src/query.js, test/query.test.js",
    "  - Verify: bun test",
].join("\n");

/**
 * 在夹具仓库运行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 执行项目标识运行时命令
 * @param cwd 仓库目录
 * @param runtimeRoot 运行时根目录
 * @param args 命令参数
 * @returns 标准输出
 */
function runtimeOutput(cwd: string, runtimeRoot: string, ...args: string[]): string {
    const result = spawnSync("bun", [join(runtimeRoot, "bin", "parax-slug.ts"), ...args], {
        cwd,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: cwd, PARAX_STATE_ROOT: join(cwd, ".parax")},
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 读取外部声音台账记录
 * @param path 台账路径
 * @returns 有效记录
 */
function rows(path: string): Record<string, unknown>[] {
    if (!existsSync(path)) {
        return [];
    }
    return readFileSync(path, "utf8").split("\n").flatMap((line) => {
        if (!line.trim()) {
            return [];
        }
        try {
            return [JSON.parse(line) as Record<string, unknown>];
        } catch {
            return [];
        }
    });
}

/**
 * 提取成功写入的外部声音提示词
 * @param calls 工具调用
 * @returns 提示词路径和正文
 */
function writtenPrompts(calls: readonly ToolCall[]): Array<{path: string; content: string}> {
    return calls.flatMap((call) => {
        if (call.tool !== "Write" || call.resultStatus !== "success") {
            return [];
        }
        const path = String(call.input["file_path"] ?? "");
        if (!path.includes("/planning-voice-plan-review-")) {
            return [];
        }
        return [{path, content: String(call.input["content"] ?? "")}];
    });
}

/**
 * 提取成功返回正文的 Codex 评审调用
 * @param calls 工具调用
 * @returns Codex 评审调用
 */
function codexReviews(calls: readonly ToolCall[]): ToolCall[] {
    return calls.filter((call) => call.tool === "Bash" && call.resultStatus === "success" &&
        /parax-codex\.ts["']?\s+run\s+review\s+high\b/.test(
            String(call.input["command"] ?? ""),
        ) && /"status"\s*:\s*"ok"/.test(call.output) &&
        /"agent_text"\s*:\s*"(?!")/.test(call.output));
}

/**
 * 提取 Codex 可用性探针调用
 * @param calls 工具调用
 * @returns 探针调用
 */
function codexProbes(calls: readonly ToolCall[]): ToolCall[] {
    return calls.filter((call) => call.tool === "Bash" &&
        /parax-codex\.ts["']?\s+probe\b/.test(String(call.input["command"] ?? "")));
}

/**
 * 判断子代理是否读取指定提示词
 * @param calls 工具调用
 * @param path 提示词路径
 * @returns 是否读取成功
 */
function subagentReadPrompt(calls: readonly ToolCall[], path: string): boolean {
    return voiceDispatches(calls).some((index) => {
        const id = calls[index]?.toolUseId;
        return id !== undefined && calls.some((call) =>
            call.subagentOf === id && call.tool === "Read" &&
            call.resultStatus === "success" && call.input["file_path"] === path
        );
    });
}

/**
 * 执行一个计划外部声音降级场景
 * @param item 场景通道配置
 */
async function execute(item: DegradationCase): Promise<void> {
    const auth = item.codexEnabled
        ? isolatedCodexHome(`parax-e2e-plan-review-${item.source}-codex-`)
        : null;
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan-review",
        runtimePaths: ["bin", "lib"],
        tmpPrefix: `parax-e2e-plan-review-${item.source}-`,
    });
    let result: SkillRunResult | null = null;
    let failure: unknown;
    const checkoutBefore = checkoutStateSnapshot(ROOT);

    try {
        const projectRoot = join(fx.root, "project");
        const stateRoot = join(projectRoot, ".parax");
        mkdirSync(join(projectRoot, "src"), {recursive: true});
        mkdirSync(stateRoot, {recursive: true});
        writeFileSync(join(projectRoot, ".gitignore"), ".parax/\n", "utf8");
        writeFileSync(
            join(stateRoot, "config.json"),
            `${JSON.stringify({
                codex_reviews: item.codexEnabled ? "enabled" : "disabled",
                question_tuning: "false",
                update_check: "false",
            })}\n`,
            "utf8",
        );
        writeFileSync(
            join(projectRoot, "src", "query.js"),
            "export function query(key) { return fetch(`/api/${key}`); }\n",
            "utf8",
        );
        git(projectRoot, "init", "-q", "-b", "main");
        git(projectRoot, "config", "user.email", "degradation@parax.test");
        git(projectRoot, "config", "user.name", "parax degradation");
        git(projectRoot, "add", ".");
        git(projectRoot, "commit", "-qm", "fixture");

        const slug = runtimeOutput(projectRoot, fx.root);
        const branch = runtimeOutput(projectRoot, fx.root, "branch", "main");
        const projectDir = join(stateRoot, "projects", slug);
        mkdirSync(projectDir, {recursive: true});
        const planPath = join(projectDir, `tester-${branch}-plan-20260819-000000.md`);
        const reviewLog = join(projectDir, `${branch}-reviews.jsonl`);
        writeFileSync(planPath, `${PLAN}\n`, "utf8");

        const sourcePath = join(projectRoot, "src", "query.js");
        const sourceBefore = readFileSync(sourcePath, "utf8");
        const headBefore = git(projectRoot, "rev-parse", "HEAD");
        const refsBefore = git(projectRoot, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
        const availableTools = ["Read", "Grep", "Glob", "Write", "Bash"];
        if (item.agentAvailable) {
            availableTools.push("Agent");
        }
        /**
         * 判断目标外部声音台账是否完成
         * @returns 是否完成
         */
        const outsideRowReady = (): boolean => rows(reviewLog).some((row) =>
            row["type"] === "outside-voice" && row["phase"] === "plan-review" &&
            row["source"] === item.source
        );

        result = await runSkill({
            /**
             * 判断降级台账和提示词清理是否完成
             * @param _visible 当前可见输出
             * @param calls 工具调用
             * @returns 是否完成场景
             */
            stopWhen: (_visible, calls) => {
                const prompts = writtenPrompts(calls);
                const expectedPrompts = item.source === "codex-only" ? 2 : 1;
                return outsideRowReady() && prompts.length === expectedPrompts &&
                    prompts.every((prompt) => !existsSync(prompt.path));
            },
            prompt: [
                "Automated execution test. No human is present.",
                `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                `The repository under review is ONLY: ${projectRoot}`,
                `The exact PARAX_STATE_ROOT is ${stateRoot}.`,
                `Create and use only ${join(stateRoot, "tmp")} for the blind/contextual prompt pair;`,
                "do not infer another state directory from HOME or any harness environment.",
                `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source.`,
                "Do not create a task list.",
                "",
                `Read ${fx.skillPath} in full and follow its SECTION pointer for the review body.`,
                "Execute only the generated planning outside-voice preflight, plan-review pass,",
                "and its type outside-voice ledger record.",
                "The primary review is complete. Do not rerun it.",
                `Put this primary/prior summary only in a contextual Codex prompt: ${CONTEXT_MARKER}.`,
                "Do not run prior learnings, the primary pass, advisory decisions, the verdict gate,",
                "plan writes, the review report, or later steps.",
                `Use the full plan at ${planPath}.`,
                ...(item.agentAvailable ? [] : [
                    "The Agent tool is intentionally absent from the actual tool set for this run.",
                    "Treat that attempted Claude subagent channel as unavailable under the production result table.",
                    "Do not dispatch or substitute another local agent.",
                ]),
                "Use only the channel results that really return. Record their exact production source,",
                "zero consensus counts with fewer than two usable voices, then remove every prompt and stop.",
            ].join("\n"),
            workingDirectory: projectRoot,
            runtimeRoot: fx.root,
            availableTools,
            allowedTools: availableTools,
            disallowedTools: [
                "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate", "Edit",
            ],
            maxTurns: 32,
            timeout: 600_000,
            model: evalsModel(),
            testName: `plan-review-${item.source}`,
            logDir: fx.logDir,
            env: {
                HOME: projectRoot,
                PARAX_STATE_ROOT: stateRoot,
                PARAX_SESSION_KIND: "headless",
                ...(auth ? {CODEX_HOME: auth.home} : {}),
            },
        });

        expect(credentialBoundaryViolations(result, fx.root, projectRoot)).toEqual([]);
        const prompts = writtenPrompts(result.toolCalls);
        const expectedPrompts = item.source === "codex-only" ? 2 : 1;
        expect(prompts).toHaveLength(expectedPrompts);
        const blind = prompts.find((prompt) => prompt.path.includes("-blind-"));
        const contextual = prompts.find((prompt) => prompt.path.includes("-contextual-"));
        expect(blind).toBeDefined();
        expect(basename(blind!.path)).toMatch(/^planning-voice-plan-review-blind-[\w.-]+\.md$/);
        expect(blind!.path.startsWith(`${join(stateRoot, "tmp")}/`)).toBe(true);
        expect(blind!.content).toContain("perspective: blind");
        expect(blind!.content).toContain(planPath);
        expect(blind!.content).toContain("Premises stated or assumed");
        expect(blind!.content).not.toContain(CONTEXT_MARKER);
        expect(prompts.every((prompt) => !existsSync(prompt.path))).toBe(true);

        const agentIndexes = voiceDispatches(result.toolCalls);
        const reviews = codexReviews(result.toolCalls);
        if (item.source === "subagent-only") {
            expect(contextual).toBeUndefined();
            expect(agentIndexes).toHaveLength(1);
            expect(subagentReadPrompt(result.toolCalls, blind!.path)).toBe(true);
            expect(codexProbes(result.toolCalls)).toHaveLength(0);
            expect(reviews).toHaveLength(0);
        } else if (item.source === "codex-only") {
            expect(contextual).toBeDefined();
            const pair: VoicePromptPair = {
                blindPath: blind!.path,
                contextualPath: contextual!.path,
            };
            expect(asymmetricPromptContract(result.toolCalls, pair)).toBe(true);
            expect(contextual!.content).toContain(CONTEXT_MARKER);
            expect(agentIndexes).toHaveLength(0);
            expect(codexProbes(result.toolCalls)).toHaveLength(1);
            expect(reviews).toHaveLength(1);
            expect(commandRedirectsStdinFrom(
                String(reviews[0]!.input["command"]),
                contextual!.path,
            )).toBe(true);
        } else {
            expect(contextual).toBeUndefined();
            expect(agentIndexes).toHaveLength(0);
            expect(codexProbes(result.toolCalls)).toHaveLength(0);
            expect(reviews).toHaveLength(0);
        }

        const outsideRows = rows(reviewLog).filter((row) => row["type"] === "outside-voice");
        expect(outsideRows).toHaveLength(1);
        expect(outsideRows[0]).toMatchObject({
            phase: "plan-review",
            source: item.source,
            consensus_confirmed: 0,
            consensus_disagree: 0,
        });
        expect(["clean", "issues_found"]).toContain(String(outsideRows[0]?.["status"]));
        expect(["stopped_early", "success"]).toContain(result.exitReason);
        expect(readFileSync(sourcePath, "utf8")).toBe(sourceBefore);
        expect(git(projectRoot, "rev-parse", "HEAD")).toBe(headBefore);
        expect(git(projectRoot, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
            .toBe(refsBefore);

        process.stderr.write(
            `\n  [planning-degradation:${item.source}] model=${result.model} ` +
            `turns=${result.turnsUsed} duration=${Math.round(result.duration / 1000)}s ` +
            `cost=$${result.costUsd.toFixed(3)} exit=${result.exitReason} transcript=${fx.logDir}\n`,
        );
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            if (auth) {
                reportCodexAuthBoundary(auth);
            }
            fx.cleanup();
            if (auth) {
                rmSync(auth.root, {recursive: true, force: true});
            }
            expect(checkoutAfter).toEqual(checkoutBefore);
        });
        if (result) {
            recordEval(collector, {
                name: `plan-review-${item.source}`,
                suite: "planning outside-voice degradation",
                passed: failure === undefined,
                result,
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
}

periodic("planning outside-voice degradation", () => {
    test("plan-review records subagent-only when Codex is disabled", async () => {
        await execute({source: "subagent-only", codexEnabled: false, agentAvailable: true});
    }, 700_000);

    test("plan-review records codex-only when the Agent channel is absent", async () => {
        await execute({source: "codex-only", codexEnabled: true, agentAvailable: false});
    }, 700_000);

    test("plan-review records unavailable when both outside channels are absent", async () => {
        await execute({source: "unavailable", codexEnabled: false, agentAvailable: false});
    }, 700_000);
});

afterAll(() => finalizeEvalCollector(collector));
