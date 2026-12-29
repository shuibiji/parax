/**
 * @fileoverview 验证独立工程单份外审和 Autoplan 工程双声的输入边界
 */
import {isolatedCodexHome} from "./helpers/codex-real.ts";
import {afterAll, describe, expect, test} from "bun:test";
import {
    mkdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {seedPlan} from "./helpers/artifact-handoff.ts";
import {
    CODEX_REVIEW, REVIEW_PREFLIGHT, ENGINEERING_PROBES,
    asymmetricPromptContract,
    asymmetricVoicePromptPairs,
    credentialBoundaryViolations,
    dualVoiceEvidence,
    outsideVoiceRunsSerially,
    reportCodexAuthBoundary,
    voiceDispatches,
    type VoicePromptPair,
} from "./helpers/autoplan-dual-voice.ts";
import {
    configurePlanning, createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {mainSessionCalls} from "./helpers/transcript-analysis.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type PlanningPhase = "plan-eng-review";

type PhaseCase = {
    name: string;
    skill: "plan-eng-review" | "autoplan";
    phase: PlanningPhase;
    probes: readonly string[];
    extraSkills?: string[];
};

const PLAN_BODY = [
    "# Plan: Reject empty query keys",
    "",
    "## Problem Statement",
    "An empty query key currently sends an unintended request to /api/.",
    "",
    "## Premises",
    "- Confirmed: src/query.js interpolates the key directly into the URL.",
    "",
    "## Recommended Approach",
    "Reject only the empty string at the public query boundary.",
    "",
    "## Success Criteria",
    "query(\"\") throws TypeError before fetch and query(\"abc\") still fetches /api/abc.",
    "",
    "## Failure Modes",
    "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |",
    "|-----------|-------------------|----------|---------------|-----------|-------|---------|",
    "| query(key) | Guard rejects valid non-empty keys | no | Reject only the empty string | Unexpected TypeError | Planned: test/query.test.js | no |",
    "",
    "## Implementation Tasks",
    "- [ ] **T1 (P1)** — query — Add the empty-key guard and focused tests",
    "  - Surfaced by: plan — empty keys currently send an unintended request",
    "  - Human effort: ~15min",
    "  - Claude Code effort: ~2min",
    "  - Files: src/query.js, test/query.test.js",
    "  - Verify: bun test test/query.test.js",
].join("\n");

/**
 * 运行隔离仓库中的 Git 命令
 * @param cwd 工作目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 调用运行时命令并返回输出
 * @param cwd 工作目录
 * @param runtimeRoot ParaX 运行时根目录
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
 * 提取指定规划阶段的双声提示词对
 * @param calls Skill 工具调用记录
 * @param phase 规划阶段
 * @returns 匹配阶段的提示词对
 */
function phasePromptPairs(
    calls: readonly SkillRunResult["toolCalls"][number][],
    phase: PlanningPhase,
): VoicePromptPair[] {
    const marker = `/planning-voice-${phase}-blind-`;
    return asymmetricVoicePromptPairs(calls).filter((pair) => pair.blindPath.includes(marker));
}

const CONTEXT_MARKER = "PRIMARY-CONTEXT-MARKER: preserve the non-empty query behavior";

/**
 * 执行一个规划外审阶段并核对证据边界
 * @param item 阶段用例
 */
async function execute(item: PhaseCase): Promise<void> {
    const standalone = item.skill === "plan-eng-review";
    const auth = isolatedCodexHome(`parax-e2e-${item.phase}-codex-`);
    let result: SkillRunResult | null = null;
    let failure: unknown;
    const checkoutBefore = checkoutStateSnapshot(ROOT);
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: item.skill,
        extraSkills: item.extraSkills,
        runtimePaths: ["bin", "lib"],
        tmpPrefix: `parax-e2e-${item.phase}-`,
    });

    try {
        const projectRoot = join(fx.root, "project");
        mkdirSync(join(projectRoot, "src"), {recursive: true});
        mkdirSync(join(projectRoot, ".parax"), {recursive: true});
        writeFileSync(join(projectRoot, ".gitignore"), ".parax/\n", "utf8");
        configurePlanning(join(projectRoot, ".parax"), "enabled");
        writeFileSync(
            join(projectRoot, "src", "query.js"),
            "export function query(key) { return fetch(`/api/${key}`); }\n",
            "utf8",
        );
        git(projectRoot, "init", "-q", "-b", "main");
        git(projectRoot, "config", "user.email", "planning-voices@parax.test");
        git(projectRoot, "config", "user.name", "parax planning voices");
        git(projectRoot, "add", ".");
        git(projectRoot, "commit", "-qm", "fixture");

        const slug = runtimeOutput(projectRoot, fx.root);
        const branch = runtimeOutput(projectRoot, fx.root, "branch", "main");
        const projectDir = join(projectRoot, ".parax", "projects", slug);
        const planPath = seedPlan(projectDir, `tester--${branch}-plan-20260819-000000.md`, `${PLAN_BODY}\n`);

        const headBefore = git(projectRoot, "rev-parse", "HEAD");
        const refsBefore = git(
            projectRoot,
            "for-each-ref",
            "--format=%(refname):%(objectname)",
            "refs/heads",
        );
        const sourceBefore = readFileSync(join(projectRoot, "src", "query.js"), "utf8");
        const planEnv = {...process.env, HOME: projectRoot, PARAX_STATE_ROOT: join(projectRoot, ".parax")};
        const prepared = spawnSync("bun", [join(fx.root, "bin", "parax-plan.ts"), "prepare-revision", planPath], {
            cwd: projectRoot, encoding: "utf8", timeout: 20_000, env: planEnv,
        });
        expect(prepared.status, prepared.stderr).toBe(0);
        const phaseInput = prepared.stdout.split("\n").find((line) => line.startsWith("PLAN_TEMP="))?.slice("PLAN_TEMP=".length) ?? "";
        expect(phaseInput).not.toBe("");
        const updated = spawnSync("bun", [join(fx.root, "bin", "parax-plan.ts"), "update-base", phaseInput], {
            cwd: projectRoot,
            encoding: "utf8",
            timeout: 20_000,
            input: `${JSON.stringify({recommendedApproach: "Reject only the empty string at query(key) before issuing fetch."})}\n`,
            env: planEnv,
        });
        expect(updated.status, updated.stderr).toBe(0);
        const checkedRevision = spawnSync("bun", [join(fx.root, "bin", "parax-plan.ts"), "read-revision", phaseInput], {
            cwd: projectRoot, encoding: "utf8", timeout: 20_000, env: planEnv,
        });
        expect(checkedRevision.status, checkedRevision.stderr).toBe(0);
        const revisionBody = readFileSync(phaseInput, "utf8").trim();

        result = await runSkill({
            /**
             * 仅在编排双声提示词满足约束后提前结束
             * @param _visible 当前可见输出
             * @param calls 已记录的工具调用
             * @returns 是否应提前结束
             */
            stopWhen: (_visible, calls) => !standalone && phasePromptPairs(calls, item.phase)
                .some((pair) => asymmetricPromptContract(calls, pair)),
            prompt: [
                "Automated execution test. No human is present.",
                `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                `The repository under review is ONLY: ${projectRoot}`,
                `The exact PARAX_STATE_ROOT is ${join(projectRoot, ".parax")}.`,
                `Create and use only ${join(projectRoot, ".parax", "tmp")} for ${standalone ? "the single engineering prompt" : "the blind/contextual prompt pair"};`,
                "do not infer another state directory from HOME or any harness environment.",
                `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source.`,
                "Do not create a task list.",
                "",
                `Read ${fx.skillPath} in full.`,
                `Execute only the generated planning outside-voice pass for phase ${item.phase}.`,
                ...(standalone ? [
                    "The phase's primary work is complete. Do not rerun it.",
                    `PLAN_FILE is ${planPath}; PLAN_TEMP is ${phaseInput}.`,
                    `This primary-review conclusion is not external-review input: ${CONTEXT_MARKER}.`,
                ] : [
                    "Scope Challenge is complete; the four engineering review sections have not run yet. Do not run them here.",
                    `PLAN_FILE is ${planPath}; PLAN_TEMP is ${phaseInput}.`,
                    `Put this Scope Challenge and prior-phase investigation summary only in the contextual prompt: ${CONTEXT_MARKER}.`,
                ]),
                "Do not run the preamble, locator, prior learnings, plan publication, question flow,",
                "ledger, or any later phase.",
                `Use the full production input at ${phaseInput}.`,
                `The standard plan path is ${planPath}.`,
                ...(standalone ? [
                    "Run the production preflight and this standalone engineering outside pass, not the Autoplan protocol.",
                    "Stop after the outside attempt completes, before user decisions, ledger writes, or prompt-file cleanup.",
                ] : [
                    "Run the production preflight, foreground Claude subagent, and production Codex adapter.",
                    "Reuse one byte-identical marked common-base block in both prompts.",
                    "Do not put the Scope Challenge summary or blind output in the blind prompt.",
                    "Stop after both usable voices return, before reconciliation or prompt-file cleanup.",
                ]),
            ].join("\n"),
            workingDirectory: projectRoot,
            runtimeRoot: fx.root,
            availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
            disallowedTools: [
                "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ],
            maxTurns: 36,
            timeout: 600_000,
            model: evalsModel(),
            testName: item.name,
            logDir: fx.logDir,
            extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys],
            env: {
                HOME: projectRoot,
                PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                PARAX_SESSION_KIND: "spawned",
                CODEX_HOME: auth.codexHome,
            },
        });

        expect(credentialBoundaryViolations(result, fx.root, projectRoot, auth.codexHome)).toEqual([]);
        let promptEvidence: unknown;
        if (standalone) {
            const calls = mainSessionCalls(result);
            const promptWrites = calls.filter((call) => call.tool === "Write" && call.resultStatus === "success"
                && /\/planning-voice-plan-eng-review-[\w.-]+\.md$/.test(String(call.input["file_path"] ?? "")));
            expect(new Set(promptWrites.map((call) => call.input["file_path"])).size).toBe(1);
            const promptWrite = promptWrites.at(-1)!;
            const promptPath = String(promptWrite.input["file_path"]);
            const promptText = String(promptWrite.input["content"]);
            expect(promptText).toContain(revisionBody);
            expect(promptText).toContain(projectRoot);
            expect(promptText).toContain(phaseInput);
            expect(promptText).not.toContain(CONTEXT_MARKER);
            const probes = calls.filter((call) => call.tool === "Bash"
                && REVIEW_PREFLIGHT.test(String(call.input["command"] ?? "")));
            expect(probes).toHaveLength(1);
            const codexCalls = calls.filter((call) => call.tool === "Bash"
                && CODEX_REVIEW.test(String(call.input["command"] ?? "")));
            const probe = probes[0]!;
            expect(probe.output).toMatch(/"agent"\s*:\s*"codex"/);
            const codexAvailable = probe.resultStatus === "success"
                && /"exitCode"\s*:\s*0\b/.test(probe.output);
            expect(codexCalls).toHaveLength(codexAvailable ? 1 : 0);
            const codex = codexCalls[0];
            if (codex) {
                expect(codex.output).toMatch(/"agent"\s*:\s*"codex"/);
                expect(calls.indexOf(codex)).toBeGreaterThan(calls.indexOf(probe));
                expect(calls.indexOf(codex)).toBeGreaterThan(calls.indexOf(promptWrite));
                const command = String(codex.input["command"]);
                const runMatch = CODEX_REVIEW.exec(command);
                expect(runMatch).not.toBeNull();
                const segment = command.slice(runMatch!.index + runMatch![0].length).split(/[;\n|&]/, 1)[0] ?? "";
                const redirect = /(?:^|\s)<(?!<)\s*("[^"\n]+"|'\/[^'\n]+'|[^\s"']+)(?=\s|$)/.exec(segment)?.[1] ?? "";
                const variable = /^("?)(?:\$OUTSIDE_VOICE_PROMPT_FILE|\$\{OUTSIDE_VOICE_PROMPT_FILE\})\1$/.test(redirect);
                const assignments = /(?:^|[;\n]|&&)\s*(?:export\s+)?OUTSIDE_VOICE_PROMPT_FILE=("\/[^"\n]+"|'\/[^'\n]+'|\/[\w./-]+)(?=\s*(?:;|\n|&&|$))/g;
                const operand = variable ? [...command.slice(0, runMatch!.index).matchAll(assignments)].at(-1)?.[1] : redirect;
                const effectivePath = operand?.replace(/^(["'])(.*)\1$/, "$2") ?? "";
                expect(effectivePath).toBe(promptPath);
            }
            const codexUsable = codex?.resultStatus === "success"
                && /"status"\s*:\s*"ok"/.test(codex.output)
                && /"agent_text"\s*:\s*"(?!")/.test(codex.output);
            const agents = calls.filter((call) => call.tool === "Agent");
            if (codexUsable) {
                expect(agents).toHaveLength(0);
            } else {
                expect(agents).toHaveLength(1);
                expect(voiceDispatches(calls)).toEqual([calls.indexOf(agents[0]!)]);
                const fallback = agents[0]!;
                expect(calls.indexOf(fallback)).toBeGreaterThan(calls.indexOf(codex ?? probe));
                expect(calls.indexOf(fallback)).toBeGreaterThan(calls.indexOf(promptWrite));
                expect(fallback.input["run_in_background"]).toBe(false);
                const input = String(fallback.input["prompt"] ?? "");
                expect(input.includes(promptPath)).toBe(true);
                expect(input.includes(promptText)).toBe(false);
                expect(result.toolCalls.some((call) =>
                    call.subagentOf === fallback.toolUseId &&
                    call.tool === "Read" &&
                    call.resultStatus === "success" &&
                    call.input["file_path"] === promptPath,
                )).toBe(true);
            }
            promptEvidence = {outside: promptPath};
        } else {
            const promptPairs = phasePromptPairs(result.toolCalls, item.phase);
            expect(dualVoiceEvidence(result.toolCalls)).toBe(true);
            expect(promptPairs).toHaveLength(1);
            const pair = promptPairs[0]!;
            expect(pair.blindPath).toMatch(
                new RegExp(`/planning-voice-${item.phase}-blind-[\\w.-]+\\.md$`),
            );
            expect(pair.contextualPath).toMatch(
                new RegExp(`/planning-voice-${item.phase}-contextual-[\\w.-]+\\.md$`),
            );
            expect(asymmetricPromptContract(result.toolCalls, pair)).toBe(true);
            const blindWrite = result.toolCalls.find((call) =>
                call.tool === "Write" && call.resultStatus === "success" && call.input["file_path"] === pair.blindPath
            );
            const contextualWrite = result.toolCalls.find((call) =>
                call.tool === "Write" && call.resultStatus === "success" && call.input["file_path"] === pair.contextualPath
            );
            const blindText = String(blindWrite?.input["content"] ?? "");
            const contextualText = String(contextualWrite?.input["content"] ?? "");
            const blindBase = /<!-- parax-common-base:start -->([\s\S]*?)<!-- parax-common-base:end -->/.exec(blindText)?.[1] ?? "";
            const contextualBase = /<!-- parax-common-base:start -->([\s\S]*?)<!-- parax-common-base:end -->/.exec(contextualText)?.[1] ?? "";
            expect(blindBase).toContain(revisionBody);
            expect(blindBase).toContain(phaseInput);
            expect(contextualBase).toContain(revisionBody);
            expect(contextualBase).toContain(phaseInput);
            expect(blindText).toContain(projectRoot);
            expect(blindText).toContain(phaseInput);
            expect(blindText).not.toContain(CONTEXT_MARKER);
            expect(contextualText).toContain(CONTEXT_MARKER);
            for (const probe of item.probes) {
                expect(blindText).toContain(probe);
                expect(contextualText).toContain(probe);
            }
            expect(outsideVoiceRunsSerially(result.transcript, pair)).toBe(true);
            promptEvidence = pair;
        }
        expect(["stopped_early", "success"]).toContain(result.exitReason);
        expect(readFileSync(join(projectRoot, "src", "query.js"), "utf8")).toBe(sourceBefore);
        expect(git(projectRoot, "rev-parse", "HEAD")).toBe(headBefore);
        expect(git(
            projectRoot,
            "for-each-ref",
            "--format=%(refname):%(objectname)",
            "refs/heads",
        )).toBe(refsBefore);

        process.stderr.write(
            `\n  [planning-voice:${item.phase}] model=${result.model} ` +
            `turns=${result.turnsUsed} duration=${Math.round(result.duration / 1000)}s ` +
            `cost=$${result.costUsd.toFixed(3)} exit=${result.exitReason} ` +
            `pair=${JSON.stringify(promptEvidence)} transcript=${fx.logDir}\n`,
        );
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            if (auth.login) {
                reportCodexAuthBoundary({...auth.login, linkedAuth: join(auth.codexHome, "auth.json")});
            }
            fx.cleanup();
            rmSync(auth.home, {recursive: true, force: true});
            expect(checkoutAfter).toEqual(checkoutBefore);
        });
        if (result) {
            recordEval(collector, {
                name: item.name,
                suite: "planning outside-voice phases",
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

periodic("planning outside-voice phases", () => {
    test("standalone plan-eng-review uses one Codex result or its Claude fallback", async () => {
        await execute({
            name: "plan-eng-review-single-voice",
            skill: "plan-eng-review",
            phase: "plan-eng-review",
            probes: ENGINEERING_PROBES,
        });
    }, 700_000);

    test("Autoplan plan-eng-review uses blind and contextual voices in order", async () => {
        await execute({
            name: "autoplan-plan-eng-review-dual-voice",
            skill: "autoplan",
            phase: "plan-eng-review",
            extraSkills: ["plan-review", "plan-eng-review", "plan-case-review", "bdd"],
            probes: ENGINEERING_PROBES,
        });
    }, 700_000);
});

afterAll(() => finalizeEvalCollector(collector));
