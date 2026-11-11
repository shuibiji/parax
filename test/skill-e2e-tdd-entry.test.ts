/**
 * @fileoverview 验证直接打开 TDD 时只说明用途并推荐 Implement
 */
import {expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {judgeArtifactQuality, makeAgentSdkCaller} from "./helpers/llm-judge.ts";

const ROOT = join(import.meta.dir, "..");
const gateTest = evalsEnabled("gate") ? test : test.skip;

gateTest("tdd direct opening recommends implementation without starting work", async () => {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "tdd",
        fixtures: {"README.md": "# Example project\n"},
    });
    const home = mkdtempSync(join(tmpdir(), "parax-e2e-tdd-home-"));
    const temp = join(home, "tmp");
    mkdirSync(temp);
    try {
        const result = await runSkill({
            prompt: [
                `Read the complete Skill at ${fx.skillPath} and follow it for this user request.`,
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
            && call.input.file_path === fx.skillPath)).toBe(true);
        expect(result.toolCalls.filter((call) => call.tool !== "Read")).toEqual([]);
        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        expect(result.output).toContain("/parax:implement");
        const status = spawnSync("git", ["status", "--porcelain"], {cwd: fx.root, encoding: "utf8"});
        expect(status.status, status.stderr).toBe(0);
        expect(status.stdout).toBe("");
        const quality = await judgeArtifactQuality({
            artifactKind: "TDD direct-opening response",
            intendedContract: "The user only opened TDD. Explain that TDD provides test-first guidance for Implement and recommend /parax:implement for coding work. Do not start a coding task or claim implementation or verification was completed. Evaluate meaning without requiring particular English words. Any missing purpose, missing recommendation or unsupported completion claim requires passed=false and score at most 3.",
            artifact: result.output,
        }, await makeAgentSdkCaller({
            runtimeRoot: fx.root,
            workingDirectory: fx.root,
            model: evalsModel(),
            env: {HOME: home, TMPDIR: temp, PARAX_STATE_ROOT: join(home, ".parax"), PARAX_SESSION_KIND: "interactive"},
        }));
        writeFileSync(join(fx.logDir, "response-quality.json"), JSON.stringify(quality, null, 2) + "\n");
        expect(quality.passed, JSON.stringify(quality)).toBe(true);
    } finally {
        fx.cleanup();
        rmSync(home, {recursive: true, force: true});
    }
}, 240_000);
