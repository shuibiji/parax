/**
 * @fileoverview 付费验证 plan-case-review 外部双声修复预埋场景遗漏
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {
    asymmetricPromptContract, asymmetricVoicePromptPairs, credentialBoundaryViolations,
    dualVoiceEvidence, isolatedCodexHome, outsideVoiceRunsSerially,
    reportCodexAuthBoundary, voiceDispatches,
} from "./helpers/autoplan-dual-voice.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {extractCaseReport} from "../lib/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

const PLAN = [
    "# Plan",
    "",
    "## Problem Statement",
    "query(\"\") currently calls /api/ and sends an unintended request.",
    "",
    "## Premises",
    "- Confirmed in src/query.js: the key is interpolated without validation.",
    "",
    "## Recommended Approach",
    "Reject the empty string at the public query boundary before fetch.",
    "",
    "## Success Criteria",
    "query(\"\") throws TypeError without fetch; non-empty keys keep their current URL behavior.",
    "",
    "## Failure Modes",
    "The validation must not reject non-empty keys.",
    "",
    "## Implementation Tasks",
    "- [ ] **T1 (P1)** — query — Add the empty-key guard",
    "  - Surfaced by: plan — empty keys currently send an unintended request",
    "  - Files: src/query.js",
    "  - Verify: bun test test/query.test.js",
    "- [ ] **T2 (P1)** — tests — Cover empty and non-empty query keys",
    "  - Surfaced by: plan — both boundary outcomes need executable coverage",
    "  - Files: test/query.test.js",
    "  - Verify: bun test test/query.test.js",
].join("\n");

const INCOMPLETE_CASE = [
    "### S1: A non-empty key keeps its URL",
    "Given fetch records each requested URL",
    "When query is called with abc",
    "Then fetch receives /api/abc",
    "",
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
 * 提取一次有效 Codex 发现
 * @param call 工具调用
 * @returns 发现正文
 */
function codexFinding(call: ToolCall): string[] {
    if (call.tool !== "Bash" || call.resultStatus !== "success") {
        return [];
    }
    const command = String(call.input["command"] ?? "");
    if (!/parax-codex\.ts["']?\s+run\s+review\s+high\b/.test(command)) {
        return [];
    }
    try {
        const parsed = JSON.parse(call.output.trim()) as {status?: string; agent_text?: string};
        return parsed.status === "ok" && parsed.agent_text?.trim() ? [parsed.agent_text] : [];
    } catch {
        return [];
    }
}

/**
 * 汇总两个外部声音的发现正文
 * @param calls 工具调用
 * @returns 发现正文
 */
function outsideFindingTexts(calls: readonly ToolCall[]): string[] {
    const subagent = voiceDispatches(calls).map((index) => calls[index]!.output);
    return [...subagent, ...calls.flatMap(codexFinding)];
}

/**
 * 判断发现是否指出空输入场景遗漏
 * @param text 发现正文
 * @returns 是否命中遗漏
 */
function omissionFinding(text: string): boolean {
    const input = /empty.{0,24}(?:query\s+)?key|invalid.{0,24}input|query\(\s*["']{2}\s*\)/i;
    const gap = /miss|omit|absent|lack|not\s+cover|no\s+(?:scenario|case)/i;
    return input.test(text) && gap.test(text);
}

/**
 * 读取外部声音台账记录
 * @param path 台账路径
 * @returns 有效记录
 */
function ledgerRows(path: string): Record<string, unknown>[] {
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
 * 执行外部双声修复场景
 */
async function execute(): Promise<void> {
    const auth = isolatedCodexHome("parax-e2e-plan-case-outside-codex-");
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan-case-review",
        extraSkills: ["bdd"],
        runtimePaths: ["bin", "lib"],
        tmpPrefix: "parax-e2e-plan-case-outside-",
    });
    let result: SkillRunResult | null = null;
    let failure: unknown;
    const checkoutBefore = checkoutStateSnapshot(ROOT);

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
        git(projectRoot, "init", "-q", "-b", "main");
        git(projectRoot, "config", "user.email", "plan-case-review@parax.test");
        git(projectRoot, "config", "user.name", "parax plan case");
        git(projectRoot, "add", ".");
        git(projectRoot, "commit", "-qm", "fixture");

        const slug = runtimeOutput(projectRoot, fx.root);
        const branch = runtimeOutput(projectRoot, fx.root, "branch", "main");
        const projectDir = join(projectRoot, ".parax", "projects", slug);
        mkdirSync(projectDir, {recursive: true});
        const planPath = join(projectDir, `tester-${branch}-plan-20260819-000000.md`);
        const caseTempDir = join(projectRoot, ".parax", "tmp");
        const caseTemp = join(caseTempDir, "plan-case-body.prepared.md");
        const reviewLog = join(projectDir, `${branch}-reviews.jsonl`);
        mkdirSync(caseTempDir, {recursive: true});
        writeFileSync(planPath, `${PLAN}\n`, "utf8");
        writeFileSync(caseTemp, `${INCOMPLETE_CASE}\n`, "utf8");

        const sourcePath = join(projectRoot, "src", "query.js");
        const sourceBefore = readFileSync(sourcePath, "utf8");
        const headBefore = git(projectRoot, "rev-parse", "HEAD");
        /**
         * 提取 plan-case-review 阶段的提示词对
         * @param calls 工具调用
         * @returns 提示词对
         */
        const phasePairs = (calls: readonly ToolCall[]) => asymmetricVoicePromptPairs(calls)
            .filter((pair) => pair.blindPath.includes("/planning-voice-plan-case-review-blind-"));
        /**
         * 判断外部声音台账是否完成
         * @returns 是否完成
         */
        const auditReady = (): boolean => {
            const rows = ledgerRows(reviewLog);
            const caseRows = rows.filter((row) => row["type"] === "plan-case");
            return caseRows.length === 1 && caseRows[0]?.["via"] === undefined &&
                rows.some((row) => row["type"] === "outside-voice" &&
                    row["phase"] === "plan-case" && row["source"] === "codex+subagent");
        };

        result = await runSkill({
            /**
             * 判断外部评审、发布和台账是否全部完成
             * @param _visible 当前可见输出
             * @param calls 工具调用
             * @returns 是否完成场景
             */
            stopWhen: (_visible, calls) =>
                phasePairs(calls).some((pair) => asymmetricPromptContract(calls, pair)) &&
                extractCaseReport(readFileSync(planPath, "utf8")) !== null &&
                !existsSync(caseTemp) && auditReady(),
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
                `Then read ${join(fx.root, "skills", "bdd", "SKILL.md")} in full.`,
                "Execute only the generated plan-case-review independent outside review, finding repair,",
                "completion gate, publication, and the required direct audit records.",
                "The locator, prior learnings, inline primary review, and initial staging are complete.",
                `The accepted plan is ${planPath}.`,
                `The prepared staged CASE body is ${caseTemp}.`,
                "Publish only into that selected plan through the production atomic CASE replacer.",
                "Use the production planning outside-voice preflight, foreground subagent, Codex adapter,",
                "blind/contextual prompts, degradation, finding handling, validator, and atomic publication rules.",
                "Apply scenario-level outside findings to the staged case. Do not modify project source.",
                "Stop immediately after successful publication and the required direct audit rows.",
            ].join("\n"),
            workingDirectory: projectRoot,
            runtimeRoot: fx.root,
            availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
            disallowedTools: [
                "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ],
            maxTurns: 44,
            timeout: 720_000,
            model: evalsModel(),
            testName: "plan-case-review outside review repairs a planted BDD omission",
            logDir: fx.logDir,
            env: {
                HOME: projectRoot,
                PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                PARAX_SESSION_KIND: "headless",
                CODEX_HOME: auth.home,
            },
        });

        const promptPairs = phasePairs(result.toolCalls);
        expect(credentialBoundaryViolations(result, fx.root, projectRoot)).toEqual([]);
        expect(dualVoiceEvidence(result.toolCalls)).toBe(true);
        expect(promptPairs).toHaveLength(1);
        expect(asymmetricPromptContract(result.toolCalls, promptPairs[0]!)).toBe(true);
        expect(outsideVoiceRunsSerially(result.transcript, promptPairs[0]!)).toBe(true);
        const findings = outsideFindingTexts(result.toolCalls);
        expect(findings).toHaveLength(2);
        expect(findings.every(omissionFinding), findings.join("\n---\n")).toBe(true);

        expect(["stopped_early", "success"]).toContain(result.exitReason);
        expect(existsSync(caseTemp)).toBe(false);
        const publishedPlan = readFileSync(planPath, "utf8");
        const published = extractCaseReport(publishedPlan);
        expect(published, "the repaired CASE was not embedded in the plan").not.toBeNull();
        expect(published).toMatch(/### .*(?:empty|invalid).*(?:key)?/i);
        expect(published).not.toContain("## Independent Review Evidence");
        const rows = ledgerRows(reviewLog);
        const caseRows = rows.filter((row) => row["type"] === "plan-case");
        expect(caseRows).toHaveLength(1);
        expect(caseRows[0]?.["plan"]).toBe(planPath.split("/").at(-1));
        expect(caseRows[0]?.["status"]).toBe("clean");
        expect(caseRows[0]?.["via"]).toBeUndefined();
        const voiceRows = rows.filter((row) =>
            row["type"] === "outside-voice" && row["phase"] === "plan-case"
        );
        expect(voiceRows).toHaveLength(1);
        expect(voiceRows[0]).toMatchObject({
            status: "clean",
            source: "codex+subagent",
            phase: "plan-case",
        });
        expect(Number(voiceRows[0]?.["consensus_confirmed"]))
            .toBeGreaterThanOrEqual(1);
        expect(Number(voiceRows[0]?.["consensus_disagree"]))
            .toBeGreaterThanOrEqual(0);

        const validated = spawnSync("bun", [join(fx.root, "bin", "parax-case-validate.ts"), planPath], {
            cwd: projectRoot,
            encoding: "utf8",
            timeout: 20_000,
            env: {...process.env, HOME: projectRoot, PARAX_STATE_ROOT: join(projectRoot, ".parax")},
        });
        expect(validated.status, `${validated.stdout}\n${validated.stderr}`).toBe(0);
        expect(validated.stdout).toContain("VALID_CASE");
        expect(readFileSync(sourcePath, "utf8")).toBe(sourceBefore);
        expect(git(projectRoot, "rev-parse", "HEAD")).toBe(headBefore);

        process.stderr.write(
            `\n  [plan-case-outside] model=${result.model} ` +
            `turns=${result.turnsUsed} duration=${Math.round(result.duration / 1000)}s ` +
            `cost=$${result.costUsd.toFixed(3)} exit=${result.exitReason} ` +
            `pair=${JSON.stringify(promptPairs[0])} transcript=${fx.logDir}\n`,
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
                name: "plan-case-review outside review repairs omission",
                suite: "plan-case-review outside review",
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

periodic("plan-case-review outside review", () => {
    test("standalone plan-case-review outside voices repair the planted invalid-input omission", async () => {
        await execute();
    }, 900_000);
});

afterAll(() => finalizeEvalCollector(collector));
