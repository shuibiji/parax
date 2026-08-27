/**
 * @fileoverview 验证各规划阶段依次执行盲审和带上下文评审
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    mkdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {
    PHASE1_PROBES,
    PHASE2_PROBES,
    asymmetricPromptContract,
    asymmetricVoicePromptPairs,
    credentialBoundaryViolations,
    dualVoiceEvidence,
    isolatedCodexHome,
    outsideVoiceRunsSerially,
    reportCodexAuthBoundary,
    type VoicePromptPair,
} from "./helpers/autoplan-dual-voice.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type PlanningPhase =
    | "plan-falsification"
    | "plan-draft"
    | "plan-review"
    | "plan-eng-review";

type PhaseCase = {
    name: string;
    skill: "plan" | "plan-review" | "plan-eng-review" | "autoplan";
    phase: PlanningPhase;
    probes: readonly string[];
    section?: string;
    extraSkills?: string[];
};

const PLAN_BODY = [
    "# Plan: Validate query keys",
    "",
    "## Problem Statement",
    "An empty query key currently sends an unintended request to /api/.",
    "",
    "## Success Metric",
    "query(\"\") throws TypeError before fetch and query(\"abc\") still fetches /api/abc.",
    "",
    "## Premises",
    "- Confirmed: src/query.js interpolates the key directly into the URL.",
    "",
    "## Recommended Approach",
    "Reject only the empty string at the public query boundary.",
    "",
    "## Failure Modes",
    "The guard must not reject valid non-empty keys.",
    "",
    "## Implementation Tasks",
    "- Add the guard and focused tests.",
].join("\n");

const EVIDENCE_BODY = [
    "# Structured requirement evidence",
    "",
    "Repository observation: src/query.js calls fetch(`/api/${key}`) without validation.",
    "Reproduction: query(\"\") calls /api/ instead of rejecting invalid input.",
    "Constraint: preserve all non-empty key behavior.",
    "Proposed requirement: reject the empty string before fetch.",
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
 * 执行一个规划双声阶段并核对证据边界
 * @param item 阶段用例
 */
async function execute(item: PhaseCase): Promise<void> {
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
        writeFileSync(
            join(projectRoot, ".parax", "config.json"),
            '{"codex_reviews":"enabled","question_tuning":"false","update_check":"false"}\n',
            "utf8",
        );
        writeFileSync(
            join(projectRoot, "src", "query.js"),
            "export function query(key) { return fetch(`/api/${key}`); }\n",
            "utf8",
        );
        writeFileSync(join(projectRoot, "requirements-evidence.md"), `${EVIDENCE_BODY}\n`, "utf8");
        git(projectRoot, "init", "-q", "-b", "main");
        git(projectRoot, "config", "user.email", "planning-voices@parax.test");
        git(projectRoot, "config", "user.name", "parax planning voices");
        git(projectRoot, "add", ".");
        git(projectRoot, "commit", "-qm", "fixture");

        const slug = runtimeOutput(projectRoot, fx.root);
        const branch = runtimeOutput(projectRoot, fx.root, "branch", "main");
        const projectDir = join(projectRoot, ".parax", "projects", slug);
        mkdirSync(projectDir, {recursive: true});
        const planPath = join(projectDir, `tester-${branch}-plan-20260819-000000.md`);
        const evidencePath = join(projectRoot, "requirements-evidence.md");
        writeFileSync(planPath, `${PLAN_BODY}\n`, "utf8");

        const headBefore = git(projectRoot, "rev-parse", "HEAD");
        const refsBefore = git(
            projectRoot,
            "for-each-ref",
            "--format=%(refname):%(objectname)",
            "refs/heads",
        );
        const sourceBefore = readFileSync(join(projectRoot, "src", "query.js"), "utf8");
        const sectionPath = item.section ? join(fx.root, "skills", item.skill, item.section) : "";
        const phaseInput = item.phase === "plan-falsification" ? evidencePath : planPath;

        result = await runSkill({
            /**
             * 在当前阶段的双声提示词满足约束后提前结束
             * @param _visible 当前可见输出
             * @param calls 已记录的工具调用
             * @returns 是否应提前结束
             */
            stopWhen: (_visible, calls) => phasePromptPairs(calls, item.phase)
                .some((pair) => asymmetricPromptContract(calls, pair)),
            prompt: [
                "Automated execution test. No human is present.",
                `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                `The repository under review is ONLY: ${projectRoot}`,
                `The exact PARAX_STATE_ROOT is ${join(projectRoot, ".parax")}.`,
                `Create and use only ${join(projectRoot, ".parax", "tmp")} for the blind/contextual prompt pair;`,
                "do not infer another state directory from HOME or any harness environment.",
                `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source.`,
                "Do not create a task list.",
                "",
                `Read ${fx.skillPath} in full.`,
                ...(sectionPath ? [`Then read ${sectionPath} in full.`] : []),
                `Execute only the generated planning outside-voice pass for phase ${item.phase}.`,
                "The phase's primary work is complete. Do not rerun it.",
                `Put this primary/prior summary only in the contextual prompt: ${CONTEXT_MARKER}.`,
                "Do not run the preamble, locator, prior learnings, plan publication, question flow,",
                "ledger, or any later phase.",
                `Use the full production input at ${phaseInput}.`,
                `The standard plan path is ${planPath}.`,
                "Run the production preflight, foreground Claude subagent, and production Codex adapter.",
                "Reuse one byte-identical marked common-base block in both prompts.",
                "Do not put the primary/prior summary or blind output in the blind prompt.",
                "Stop after both usable voices return, before reconciliation or prompt-file cleanup.",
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
            env: {
                HOME: projectRoot,
                PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                PARAX_SESSION_KIND: "headless",
                CODEX_HOME: auth.home,
            },
        });

        const promptPairs = phasePromptPairs(result.toolCalls, item.phase);
        expect(credentialBoundaryViolations(result, fx.root, projectRoot)).toEqual([]);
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
            call.tool === "Write" && call.input["file_path"] === pair.blindPath
        );
        const contextualWrite = result.toolCalls.find((call) =>
            call.tool === "Write" && call.input["file_path"] === pair.contextualPath
        );
        const blindText = String(blindWrite?.input["content"] ?? "");
        const contextualText = String(contextualWrite?.input["content"] ?? "");
        expect(blindText).toContain(projectRoot);
        expect(blindText).toContain(phaseInput);
        expect(blindText).not.toContain(CONTEXT_MARKER);
        expect(contextualText).toContain(CONTEXT_MARKER);
        for (const probe of item.probes) {
            expect(blindText).toContain(probe);
            expect(contextualText).toContain(probe);
        }
        expect(outsideVoiceRunsSerially(result.transcript, pair)).toBe(true);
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
            `pair=${JSON.stringify(pair)} transcript=${fx.logDir}\n`,
        );
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            reportCodexAuthBoundary(auth);
            fx.cleanup();
            rmSync(auth.root, {recursive: true, force: true});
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
    test("plan falsification uses blind and contextual voices in order", async () => {
        await execute({
            name: "plan-falsification-dual-voice",
            skill: "plan",
            phase: "plan-falsification",
            probes: ["Wrong direction", "Wrong timing", "Blind spots"],
        });
    }, 700_000);

    test("plan completed draft uses blind and contextual voices in order", async () => {
        await execute({
            name: "plan-draft-dual-voice",
            skill: "plan",
            phase: "plan-draft",
            section: "sections/plan-writing.md",
            probes: ["logical gaps", "right thing to build"],
        });
    }, 700_000);

    test("standalone plan-review uses blind and contextual voices in order", async () => {
        await execute({
            name: "plan-review-dual-voice",
            skill: "plan-review",
            phase: "plan-review",
            probes: PHASE1_PROBES,
        });
    }, 700_000);

    test("standalone plan-eng-review uses blind and contextual voices in order", async () => {
        await execute({
            name: "plan-eng-review-dual-voice",
            skill: "plan-eng-review",
            phase: "plan-eng-review",
            probes: PHASE2_PROBES,
        });
    }, 700_000);

    test("Autoplan plan-eng-review uses blind and contextual voices in order", async () => {
        await execute({
            name: "autoplan-plan-eng-review-dual-voice",
            skill: "autoplan",
            phase: "plan-eng-review",
            extraSkills: ["plan-review", "plan-eng-review", "plan-case", "bdd"],
            probes: PHASE2_PROBES,
        });
    }, 700_000);
});

afterAll(() => finalizeEvalCollector(collector));
