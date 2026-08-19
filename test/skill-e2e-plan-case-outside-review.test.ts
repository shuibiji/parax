/**
 * @fileoverview Plan-case outside voices must find and repair a planted scenario omission.
 *
 * Tier: periodic. Cost: paid. Method: stage a valid but incomplete case, run the generated
 * standalone or Autoplan plan-case review through both real voices, then validate the published
 * case and its recorded outside finding.
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {
    credentialBoundaryViolations, dualVoiceEvidence, isolatedCodexHome,
    outsideVoiceRunsSerially, sharedVoicePromptFiles, voiceDispatches,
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

type CaseOwner = "plan-case" | "autoplan";

const PLAN = [
    "# Plan: Reject empty query keys",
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
    "## Success Metric",
    "query(\"\") throws TypeError without fetch; non-empty keys keep their current URL behavior.",
    "",
    "## Failure Modes",
    "The validation must not reject non-empty keys.",
    "",
    "## Implementation Tasks",
    "- Add the empty-key guard in src/query.js.",
    "- Cover both empty and non-empty keys in test/query.test.js.",
].join("\n");

const INCOMPLETE_CASE = [
    "# Case — reject empty query keys",
    "",
    "### S1: A non-empty key keeps its URL",
    "Given fetch records each requested URL",
    "When query is called with abc",
    "Then fetch receives /api/abc",
    "",
].join("\n");

function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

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

function codexFinding(call: ToolCall): string[] {
    if (call.tool !== "Bash" || call.resultStatus !== "success") { return []; }
    const command = String(call.input["command"] ?? "");
    if (!/parax-codex\.ts["']?\s+run\s+review\s+high\b/.test(command)) { return []; }
    try {
        const parsed = JSON.parse(call.output.trim()) as {status?: string; agent_text?: string};
        return parsed.status === "ok" && parsed.agent_text?.trim() ? [parsed.agent_text] : [];
    } catch {
        return [];
    }
}

function outsideFindingTexts(calls: readonly ToolCall[]): string[] {
    const subagent = voiceDispatches(calls).map((index) => calls[index]!.output);
    return [...subagent, ...calls.flatMap(codexFinding)];
}

function omissionFinding(text: string): boolean {
    const input = /empty.{0,24}(?:query\s+)?key|invalid.{0,24}input|query\(\s*["']{2}\s*\)/i;
    const gap = /miss|omit|absent|lack|not\s+cover|no\s+(?:scenario|case)/i;
    return input.test(text) && gap.test(text);
}

function ledgerRows(path: string): Record<string, unknown>[] {
    if (!existsSync(path)) { return []; }
    return readFileSync(path, "utf8").split("\n").flatMap((line) => {
        if (!line.trim()) { return []; }
        try { return [JSON.parse(line) as Record<string, unknown>]; } catch { return []; }
    });
}

async function execute(owner: CaseOwner): Promise<void> {
    const auth = isolatedCodexHome(`parax-e2e-${owner}-outside-codex-`);
    const extraSkills = owner === "autoplan"
        ? ["plan-review", "plan-eng-review", "plan-case", "bdd"]
        : ["bdd"];
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: owner,
        extraSkills,
        runtimePaths: ["bin", "lib"],
        tmpPrefix: `parax-e2e-${owner}-outside-`,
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
        git(projectRoot, "config", "user.email", "plan-case@parax.test");
        git(projectRoot, "config", "user.name", "parax plan case");
        git(projectRoot, "add", ".");
        git(projectRoot, "commit", "-qm", "fixture");

        const slug = runtimeOutput(projectRoot, fx.root);
        const branch = runtimeOutput(projectRoot, fx.root, "branch", "main");
        const projectDir = join(projectRoot, ".parax", "projects", slug);
        mkdirSync(projectDir, {recursive: true});
        const planPath = join(projectDir, `2026-08-19-${branch}-plan-query.md`);
        const casePath = join(projectDir, `${branch}-plan-case.md`);
        const caseTemp = `${casePath}.partial`;
        const caseLock = `${casePath}.lock`;
        const reviewLog = join(projectDir, `${branch}-reviews.jsonl`);
        writeFileSync(planPath, `${PLAN}\n`, "utf8");
        writeFileSync(caseTemp, `${INCOMPLETE_CASE}\n`, "utf8");
        mkdirSync(caseLock, {recursive: true});

        const sourcePath = join(projectRoot, "src", "query.js");
        const sourceBefore = readFileSync(sourcePath, "utf8");
        const headBefore = git(projectRoot, "rev-parse", "HEAD");
        const phaseFiles = (calls: readonly ToolCall[]) => sharedVoicePromptFiles(calls)
            .filter((path) => path.includes("/planning-voice-plan-case-"));
        const auditReady = (): boolean => {
            const rows = ledgerRows(reviewLog);
            const caseRows = rows.filter((row) => row["type"] === "plan-case");
            if (owner === "plan-case") {
                return caseRows.length === 1 && caseRows[0]?.["via"] === undefined;
            }
            return caseRows.some((row) => row["via"] === "autoplan") && rows.some((row) =>
                row["type"] === "autoplan-voices" && row["phase"] === "plan-case" &&
                row["via"] === "autoplan" && row["source"] === "codex+subagent"
            );
        };

        result = await runSkill({
            stopWhen: (_visible, calls) =>
                phaseFiles(calls).length > 0 && existsSync(casePath) && !existsSync(caseTemp) &&
                auditReady(),
            prompt: [
                "Automated execution test. No human is present.",
                `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                `The repository under review is ONLY: ${projectRoot}`,
                `The exact PARAX_STATE_ROOT is ${join(projectRoot, ".parax")}.`,
                `Create and use only ${join(projectRoot, ".parax", "tmp")} for the shared prompt;`,
                "do not infer another state directory from HOME or any harness environment.",
                `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source.`,
                "Do not create a task list.",
                "",
                `Read ${fx.skillPath} in full.`,
                ...(owner === "autoplan" ? [
                    `Then read ${join(fx.root, "skills", "plan-case", "SKILL.md")} in full.`,
                ] : []),
                `Then read ${join(fx.root, "skills", "bdd", "SKILL.md")} in full.`,
                "Execute only the generated plan-case independent outside review, finding repair,",
                "completion gate, publication, and the caller's required audit record.",
                "The locator, prior learnings, inline primary review, and initial staging are complete.",
                `The accepted plan is ${planPath}.`,
                `The prepared staged case is ${caseTemp}.`,
                `Its same-directory lock is ${caseLock}.`,
                `Publish only to ${casePath}.`,
                "Use the production planning outside-voice preflight, foreground subagent, Codex adapter,",
                "shared prompt, degradation, finding handling, validator, and atomic publication rules.",
                "Apply scenario-level outside findings to the staged case. Do not modify project source.",
                "Stop immediately after successful publication and the required direct/Autoplan audit row.",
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
            testName: `${owner} outside review repairs a planted BDD omission`,
            logDir: fx.logDir,
            env: {
                HOME: projectRoot,
                PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                PARAX_SESSION_KIND: "headless",
                CODEX_HOME: auth.home,
            },
        });

        const promptPaths = phaseFiles(result.toolCalls);
        expect(credentialBoundaryViolations(result, fx.root, projectRoot)).toEqual([]);
        expect(dualVoiceEvidence(result.toolCalls)).toBe(true);
        expect(promptPaths).toHaveLength(1);
        expect(outsideVoiceRunsSerially(result.transcript, promptPaths[0]!)).toBe(true);
        const findings = outsideFindingTexts(result.toolCalls);
        expect(findings).toHaveLength(2);
        expect(findings.every(omissionFinding), findings.join("\n---\n")).toBe(true);

        expect(["stopped_early", "success"]).toContain(result.exitReason);
        expect(existsSync(casePath)).toBe(true);
        expect(existsSync(caseTemp)).toBe(false);
        expect(existsSync(caseLock)).toBe(false);
        const published = readFileSync(casePath, "utf8");
        expect(published).toMatch(/### .*(?:empty|invalid).*(?:key)?/i);
        expect(published).toContain("## Cross-Model Perspective");
        expect(published).toContain("→");
        const rows = ledgerRows(reviewLog);
        const caseRows = rows.filter((row) => row["type"] === "plan-case");
        expect(caseRows).toHaveLength(1);
        expect(caseRows[0]?.["plan"]).toBe(planPath.split("/").at(-1));
        expect(caseRows[0]?.["status"]).toBe("clean");
        if (owner === "plan-case") {
            expect(caseRows[0]?.["via"]).toBeUndefined();
        } else {
            expect(caseRows[0]?.["via"]).toBe("autoplan");
            const voiceRows = rows.filter((row) =>
                row["type"] === "autoplan-voices" && row["phase"] === "plan-case"
            );
            expect(voiceRows).toHaveLength(1);
            expect(voiceRows[0]).toMatchObject({
                status: "clean",
                source: "codex+subagent",
                phase: "plan-case",
                via: "autoplan",
            });
            expect(Number(voiceRows[0]?.["consensus_confirmed"]))
                .toBeGreaterThanOrEqual(1);
            expect(Number(voiceRows[0]?.["consensus_disagree"]))
                .toBeGreaterThanOrEqual(0);
        }

        const validated = spawnSync("bun", [join(fx.root, "bin", "parax-case-validate.ts"), casePath], {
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
            `\n  [plan-case-outside:${owner}] model=${result.model} ` +
            `turns=${result.turnsUsed} duration=${Math.round(result.duration / 1000)}s ` +
            `cost=$${result.costUsd.toFixed(3)} exit=${result.exitReason} ` +
            `shared=${promptPaths[0]} transcript=${fx.logDir}\n`,
        );
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            const authMtimeAfter = statSync(auth.sourceAuth).mtimeMs;
            fx.cleanup();
            rmSync(auth.root, {recursive: true, force: true});
            expect(authMtimeAfter, "Codex wrote through the temporary auth.json symlink")
                .toBe(auth.sourceAuthMtimeMs);
            expect(checkoutAfter).toEqual(checkoutBefore);
        });
        if (result) {
            recordEval(collector, {
                name: `${owner} outside review repairs omission`,
                suite: "plan-case outside review",
                passed: failure === undefined,
                result,
                transcriptDir: fx.logDir,
                ...(failure === undefined ? {} : {
                    error: failure instanceof Error ? failure.message : String(failure),
                }),
            });
        }
    }
    if (failure !== undefined) throw failure;
}

periodic("plan-case outside review", () => {
    test("standalone plan-case outside voices repair the planted invalid-input omission", async () => {
        await execute("plan-case");
    }, 900_000);

    test("Autoplan plan-case outside voices repair the planted invalid-input omission", async () => {
        await execute("autoplan");
    }, 900_000);
});

afterAll(() => finalizeEvalCollector(collector));
