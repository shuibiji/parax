/**
 * @fileoverview 验证直接打开 TDD 时只说明用途并推荐 Implement
 */
import {afterAll, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {judgeArtifactQuality, makeAgentSdkCaller} from "./helpers/llm-judge.ts";

const ROOT = join(import.meta.dir, "..");
const collector = createEvalCollector("gate");
afterAll(() => finalizeEvalCollector(collector));
const gateTest = evalsEnabled("gate") ? test : test.skip;

gateTest("tdd direct opening recommends implementation without starting work", async () => {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "tdd",
        fixtures: {"README.md": "# Example project\n"},
    });
    let home: string | undefined;
    let result: SkillRunResult | undefined;
    let failure: unknown;
    try {
        home = mkdtempSync(join(tmpdir(), "parax-e2e-tdd-home-"));
        const temp = join(home, "tmp");
        mkdirSync(temp);
        result = await runSkill({
            prompt: [
                `Read the Skill at ${fx.skillPath} and follow it for this user request.`,
                "Use only files inside the working directory.",
                "User request: Open /parax:tdd.",
            ].join("\n"),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            allowedTools: ["Read", "Write", "Edit", "Bash"],
            availableTools: ["Read", "Write", "Edit", "Bash"],
            maxTurns: 8,
            timeout: 180_000,
            model: evalsModel(),
            logDir: fx.logDir,
            testName: "tdd-direct-open",
            env: {
                HOME: home,
                TMPDIR: temp,
                PARAX_STATE_ROOT: join(home, ".parax"),
                PARAX_SESSION_KIND: "interactive",
            },
        });
        expect(result.exitReason).toBe("success");
        expect(result.toolCalls.some((call) => call.tool === "Read"
            && call.resultStatus === "success"
            && typeof call.input.file_path === "string" && resolve(fx.root, call.input.file_path) === fx.skillPath)).toBe(true);
        expect(result.toolCalls.filter((call) => call.tool !== "Read")).toEqual([]);
        expect(credentialBoundaryViolations(result, fx.root)).toEqual([]);
        expect(result.output).toContain("/parax:implement");
        const status = spawnSync("git", ["status", "--porcelain"], {cwd: fx.root, encoding: "utf8", timeout: 20_000});
        expect(status.status, status.stderr).toBe(0);
        expect(status.stdout).toBe("");
        const quality = await judgeArtifactQuality({
            artifactKind: "TDD direct-opening response",
            intendedContract: "The user only opened TDD. Explain that TDD provides test-first guidance for Implement and recommend /parax:implement for coding work. End after this guidance. Reject an added tutorial or implementation plan. Do not start a coding task or claim implementation or verification was completed. Evaluate meaning without requiring particular English words. Any missing purpose, missing recommendation, failure to stop or unsupported completion claim requires passed=false and score at most 3.",
            artifact: result.output,
        }, await makeAgentSdkCaller({
            runtimeRoot: fx.root,
            workingDirectory: fx.root,
            model: evalsModel(),
            env: {HOME: home, TMPDIR: temp, PARAX_STATE_ROOT: join(home, ".parax"), PARAX_SESSION_KIND: "interactive"},
        }));
        writeFileSync(join(fx.logDir, "response-quality.json"), JSON.stringify(quality, null, 2) + "\n");
        expect(quality.passed, JSON.stringify(quality)).toBe(true);
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, fx.cleanup);
        if (home) {
            const directory = home;
            failure = captureFinalizationFailure(failure, () => rmSync(directory, {recursive: true, force: true}));
        }
    }
    if (result) {
        recordEval(collector, {
            name: "tdd-direct-open",
            suite: "TDD direct opening",
            passed: failure === undefined,
            result,
            transcriptDir: fx.logDir,
            ...(failure === undefined ? {} : {error: failure instanceof Error ? failure.message : String(failure)}),
        });
    }
    if (failure !== undefined) {
        throw failure;
    }
}, 330_000);
