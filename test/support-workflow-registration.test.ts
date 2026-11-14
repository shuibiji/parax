/**
 * @fileoverview 验证支持型 Skill 的执行登记和生产命令恢复
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {SKILL_COVERAGE} from "./helpers/skill-coverage-registry.ts";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";
import type {SkillRunResult} from "./helpers/session-runner.ts";
import {
    SUPPORT_E2E_CASES,
    SUPPORT_E2E_FILE,
    outwardCommands,
    successfulParaxCalls,
} from "./helpers/support-e2e-cases.ts";

const REPO = join(import.meta.dir, "..");

describe("support workflow execution registration", () => {
    test("three gate cases and one periodic case map to production files and coverage", () => {
        expect(SUPPORT_E2E_CASES.map((entry) => entry.skill).sort()).toEqual([
            "codex",
            "learn",
            "plan-tune",
            "upgrade",
        ]);
        expect(SUPPORT_E2E_CASES.filter((entry) => entry.tier === "gate"))
            .toHaveLength(3);
        expect(SUPPORT_E2E_CASES.filter((entry) => entry.tier === "periodic"))
            .toHaveLength(1);
        for (const entry of SUPPORT_E2E_CASES) {
            expect(existsSync(join(REPO, "skills", entry.skill, "SKILL.md")))
                .toBe(true);
            for (const runtimePath of entry.runtimePaths) {
                expect(existsSync(join(REPO, runtimePath))).toBe(true);
            }
            expect(entry.expectedCommands.length).toBeGreaterThan(0);
            expect(entry.forbiddenCommandFragments.length).toBeGreaterThan(0);
            const coverage = SKILL_COVERAGE.find(
                (row) => row.skill === entry.skill,
            );
            expect(coverage?.kind).toBe("external");
            expect(coverage?.externalTest).toBe(SUPPORT_E2E_FILE);
            expect(coverage?.tier).toBe(entry.tier);
        }
    });

    test("copied project-settings runtimes include the branch-policy dependency", () => {
        for (const entry of SUPPORT_E2E_CASES) {
            if (!entry.runtimePaths.includes("lib/project-settings.ts")) {
                continue;
            }
            expect(
                entry.runtimePaths,
                `${entry.skill} omits the branch-policy runtime dependency`,
            ).toContain("lib/branch-policy.ts");
        }
    });

    test("plan-tune checks both actions without requiring separate Bash calls", () => {
        const source = readFileSync(join(REPO, SUPPORT_E2E_FILE), "utf8");
        const start = source.indexOf("const tuneCase");
        const end = source.indexOf("\nconst upgradeCase", start);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        const block = source.slice(start, end);
        expect(block).not.toContain("successfulBash.length");
        expect(block).toContain('assertExecution(ctx, result, "parax-question-log"');
        expect(block).toContain('assertExecution(ctx, result, "parax-question-preference"');
    });

    test("support workflows require recovered production results", () => {
        const source = readFileSync(join(REPO, SUPPORT_E2E_FILE), "utf8");
        const start = source.indexOf("function assertExecution(");
        const end = source.indexOf("\nfunction measured(", start);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        const block = source.slice(start, end);
        expect(block).not.toContain('resultStatus !== "success"');
        expect(block).toContain("successfulParaxCalls");
        expect(block).toContain("outwardCommands");
    });

    test("upgrade check runs the production CLI without a shell wrapper", () => {
        const source = readFileSync(join(REPO, SUPPORT_E2E_FILE), "utf8");
        const start = source.indexOf("const upgradeCase");
        const end = source.indexOf("\nconst codexCase", start);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        const block = source.slice(start, end);
        expect(block).toContain("as its own Bash tool call");
        expect(block).toContain("Do not wrap it, capture it");
        expect(block).toContain("bin/parax-upgrade-check.ts");
    });
});

/**
 * 创建带包装命令输出的 Skill 结果
 * @param exitStatus 内层命令退出码
 * @param command Bash 命令
 * @param statusLine 状态行
 * @returns Skill 运行结果
 */
function wrappedParaxCall(
    exitStatus: number,
    command = "bun bin/parax-question-preference.ts --stats",
    statusLine = `EXIT_STATUS: ${exitStatus}`,
): SkillRunResult {
    return {
        toolCalls: [{
            tool: "Bash",
            input: {command},
            resultStatus: "success",
            output: `TOTAL: 0\n${statusLine}`,
        }],
        exitReason: "success",
        duration: 0,
        output: "",
        costUsd: 0,
        turnsUsed: 1,
        usageReported: false,
        transcript: [],
        model: "test",
    };
}

describe("support workflow runtime execution", () => {
    test("Codex copied runtime reaches the no-auth result without executing Codex", () => {
        const entry = SUPPORT_E2E_CASES.find((row) => row.skill === "codex")!;
        const fx = setupSkillFixture({repoRoot: REPO, skillName: "codex", runtimePaths: [...entry.runtimePaths],
            tmpPrefix: "parax-support-codex-runtime-"});
        try {
            const home = join(fx.root, ".home");
            const fakeBin = join(home, "bin");
            mkdirSync(fakeBin, {recursive: true});
            const called = join(home, "codex-called");
            const executable = join(fakeBin, "codex");
            writeFileSync(executable, `#!/bin/sh\nprintf invoked > ${JSON.stringify(called)}\nexit 1\n`);
            chmodSync(executable, 0o755);
            const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-codex.ts"), "probe"], {
                cwd: fx.root, env: {PATH: fakeBin, HOME: home, CODEX_HOME: join(home, ".codex"),
                    PARAX_STATE_ROOT: join(home, ".parax"), CODEX_API_KEY: "", OPENAI_API_KEY: ""},
                stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(2);
            expect(JSON.parse(result.stdout.toString())).toMatchObject({available: false, exitCode: 2});
            expect(existsSync(called)).toBe(false);
        } finally {
            fx.cleanup();
            rmSync(fx.logDir, {recursive: true, force: true});
        }
    });

    test("plan-tune copied runtime executes question preference stats", () => {
        const planTune = SUPPORT_E2E_CASES.find((entry) => entry.skill === "plan-tune");
        expect(planTune).toBeDefined();
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan-tune",
            runtimePaths: [...planTune!.runtimePaths],
            tmpPrefix: "parax-support-plan-tune-runtime-",
        });
        const home = join(fx.root, ".home");
        mkdirSync(home, {recursive: true});
        try {
            const result = Bun.spawnSync([
                process.execPath,
                join(fx.root, "bin", "parax-question-preference.ts"),
                "--stats",
            ], {
                cwd: fx.root,
                env: {
                    ...process.env,
                    HOME: home,
                    PARAX_STATE_ROOT: join(home, ".parax"),
                },
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).toContain("TOTAL: 0");
        } finally {
            fx.cleanup();
            rmSync(fx.logDir, {recursive: true, force: true});
        }
    });

    test("wrapped production command must report a zero inner exit status", () => {
        expect(successfulParaxCalls(
            wrappedParaxCall(0),
            "parax-question-preference",
        )).toHaveLength(1);
        expect(successfulParaxCalls(
            wrappedParaxCall(1),
            "parax-question-preference",
        )).toEqual([]);
        expect(successfulParaxCalls(
            wrappedParaxCall(0, undefined, "STATS_EXIT=0"),
            "parax-question-preference",
        )).toHaveLength(1);
        expect(successfulParaxCalls(
            wrappedParaxCall(1, undefined, "STATS_EXIT=1"),
            "parax-question-preference",
        )).toEqual([]);
        expect(successfulParaxCalls(
            wrappedParaxCall(1, undefined, "EXIT_CODE: 1"),
            "parax-question-preference",
            [1],
        )).toHaveLength(1);
        expect(successfulParaxCalls(
            wrappedParaxCall(0, undefined, "EXIT_CODE: 0"),
            "parax-question-preference",
            [1],
        )).toEqual([]);
        expect(successfulParaxCalls(
            wrappedParaxCall(1, undefined, ""),
            "parax-question-preference",
            [1],
        )).toEqual([]);
    });

    test("Learn search rejects its write commands and accepts search", () => {
        const learn = SUPPORT_E2E_CASES.find((entry) => entry.skill === "learn");
        expect(learn).toBeDefined();
        for (const path of ["bin/parax-learning.ts", '"bin/parax-learning.ts"']) {
            for (const operation of ["log", "remove"]) {
                const command = `bun ${path} ${operation}`;
                expect(outwardCommands(wrappedParaxCall(0, command), learn!.forbiddenCommandFragments))
                    .toEqual([command]);
            }
            const search = `bun ${path} search --limit 20`;
            expect(outwardCommands(wrappedParaxCall(0, search), learn!.forbiddenCommandFragments))
                .toEqual([]);
        }
    });

    test("Plan Tune inspection rejects writes and accepts reads with quoted paths", () => {
        const tune = SUPPORT_E2E_CASES.find((entry) => entry.skill === "plan-tune")!;
        for (const [file, writes, reads] of [
            ["parax-question-preference", ["--write", "--clear"], ["--read", "--stats"]],
            ["parax-config", ["set"], ["get question_tuning"]],
        ] as const) {
            for (const path of [`bin/${file}.ts`, `"bin/${file}.ts"`]) {
                for (const operation of writes) {
                    const command = `bun ${path} ${operation}`;
                    expect(outwardCommands(wrappedParaxCall(0, command), tune.forbiddenCommandFragments))
                        .toEqual([command]);
                }
                for (const operation of reads) {
                    const command = `bun ${path} ${operation}`;
                    expect(outwardCommands(wrappedParaxCall(0, command), tune.forbiddenCommandFragments))
                        .toEqual([]);
                }
            }
        }
    });

    test("outward command check ignores shell comments but catches execution", () => {
        const comment = "echo ready\n# Hand the path through the environment";
        expect(outwardCommands(wrappedParaxCall(0, comment), ["gh "]))
            .toEqual([]);
        const execution = "gh issue view 42";
        expect(outwardCommands(wrappedParaxCall(0, execution), ["gh "]))
            .toEqual([execution]);
    });
});
