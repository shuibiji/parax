/**
 * @fileoverview 验证支持型 Skill 的执行登记和生产命令恢复
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {SKILL_COVERAGE} from "./helpers/skill-coverage-registry.ts";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {releaseServer} from "./helpers/fixture-dirs.ts";
import type {SkillRunResult} from "./helpers/session-runner.ts";
import {
    SUPPORT_E2E_CASES,
    SUPPORT_E2E_FILE,
    successfulLearningCalls,
    outwardCommands,
    successfulParaxCalls,
} from "./helpers/support-e2e-cases.ts";

const REPO = join(import.meta.dir, "..");

describe("support workflow execution registration", () => {
    test("two gate cases and one periodic case map to production files and coverage", () => {
        expect(SUPPORT_E2E_CASES.map((entry) => entry.skill).sort()).toEqual([
            "codex",
            "learn",
            "upgrade",
        ]);
        expect(SUPPORT_E2E_CASES.filter((entry) => entry.tier === "gate"))
            .toHaveLength(2);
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

    test("copied settings runtimes include branch guard and runtime types", () => {
        for (const skill of ["upgrade", "codex"] as const) {
            const {runtimePaths} = SUPPORT_E2E_CASES.find((entry) => entry.skill === skill)!;
            expect(runtimePaths, skill).toContain("lib/config/settings.ts");
            expect(runtimePaths, `${skill} omits the branch-guard runtime dependency`).toContain("lib/safety/branch-guard.ts");
            expect(runtimePaths, skill).toContain("lib/orchestrator/runtime-types.ts");
            if (skill === "upgrade") {
                expect(runtimePaths).toContain("bin/parax-config.ts");
            } else {
                expect(runtimePaths).not.toContain("bin/parax-config.ts");
            }
        }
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
    command = "bun bin/parax-learning.ts search --limit 20",
    statusLine = `EXIT_STATUS: ${exitStatus}`,
): SkillRunResult {
    return {
        toolCalls: [{
            tool: "Bash",
            input: {command},
            resultStatus: "success",
            output: `[]\n${statusLine}`,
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
    test("Upgrade copied runtime stays offline when disabled and checks the local release when enabled", () => {
        const entry = SUPPORT_E2E_CASES.find((row) => row.skill === "upgrade")!;
        const fx = setupSkillFixture({repoRoot: REPO, skillName: "upgrade", runtimePaths: [...entry.runtimePaths],
            fixtures: {"package.json": JSON.stringify({name: "parax-skills", version: "1.0.0"})}});
        const site = join(fx.root, "release");
        const server = releaseServer(site);
        try {
            const home = join(fx.root, "home");
            const state = join(home, ".parax");
            mkdirSync(state, {recursive: true});
            writeFileSync(join(site, "VERSION"), "9.9.9");
            /**
             * 按指定升级偏好检查发布源请求
             * @param enabled 是否开启后台检查
             */
            function check(enabled: boolean) {
                const set = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-config.ts"), "set", "update_check", String(enabled)], {
                    cwd: fx.root, env: {HOME: home, PARAX_STATE_ROOT: state},
                });
                expect(set.exitCode, set.stderr.toString()).toBe(0);
                const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-upgrade-check.ts")], {
                    cwd: fx.root, env: {HOME: home, PARAX_STATE_ROOT: state, PARAX_RELEASE_BASE_URL: server.baseUrl},
                });
                expect(result.exitCode, result.stderr.toString()).toBe(0);
                expect(result.stderr.toString()).toBe("");
                expect(result.stdout.toString()).toBe(enabled ? "UPGRADE_AVAILABLE 1.0.0 9.9.9\n" : "");
                const requests = join(site, "requests");
                expect(existsSync(requests) ? readFileSync(requests, "utf8") : "").toBe(enabled ? "/latest/download/VERSION\n" : "");
            }
            check(false);
            check(true);
        } finally {
            server.stop();
            fx.cleanup();
            rmSync(fx.logDir, {recursive: true, force: true});
        }
    });

    test("Upgrade inspection allows the plain check and rejects upgrade and preference writes", () => {
        const {forbiddenCommandFragments} = SUPPORT_E2E_CASES.find((row) => row.skill === "upgrade")!;
        const check = "bun bin/parax-upgrade-check.ts";
        expect(outwardCommands(wrappedParaxCall(0, check), forbiddenCommandFragments)).toEqual([]);
        for (const command of ["bun bin/parax-upgrade.ts", `${check} --force`, `${check} --snooze 9.9.9`,
            "bun bin/parax-config.ts set update_check false", 'bun "bin/parax-config.ts" set update_check false', "touch update-snoozed"]) {
            expect(outwardCommands(wrappedParaxCall(0, command), forbiddenCommandFragments)).toEqual([command]);
        }
    });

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

    test("wrapped production command must report a zero inner exit status", () => {
        expect(successfulParaxCalls(
            wrappedParaxCall(0),
            "parax-learning",
        )).toHaveLength(1);
        expect(successfulParaxCalls(
            wrappedParaxCall(1),
            "parax-learning",
        )).toEqual([]);
        expect(successfulParaxCalls(
            wrappedParaxCall(0, undefined, "SEARCH_EXIT=0"),
            "parax-learning",
        )).toHaveLength(1);
        expect(successfulParaxCalls(
            wrappedParaxCall(1, undefined, "SEARCH_EXIT=1"),
            "parax-learning",
        )).toEqual([]);
        expect(successfulParaxCalls(
            wrappedParaxCall(1, undefined, "EXIT_CODE: 1"),
            "parax-learning",
            [1],
        )).toHaveLength(1);
        expect(successfulParaxCalls(
            wrappedParaxCall(0, undefined, "EXIT_CODE: 0"),
            "parax-learning",
            [1],
        )).toEqual([]);
        expect(successfulParaxCalls(
            wrappedParaxCall(1, undefined, ""),
            "parax-learning",
            [1],
        )).toEqual([]);
    });

    test("Learn command evidence distinguishes the query and limit from other CLI calls", () => {
        const args = ["search", "--query", "isolated HOME", "--limit", "20"];
        for (const [command, matches] of [
            ['QUERY="isolated HOME"; bun "bin/parax-learning.ts" search --limit 20 --query "$QUERY"', true],
            ['bun bin/parax-learning.ts search --query "isolated HOME" --limit 10', false],
            ["bun bin/parax-learning.ts search --limit 20", false],
            ["bun bin/parax-learning.ts stats", false],
        ] as const) {
            expect(successfulLearningCalls(wrappedParaxCall(0, command), args)).toHaveLength(matches ? 1 : 0);
        }
        const failed = wrappedParaxCall(1, 'bun bin/parax-learning.ts search --query "isolated HOME" --limit 20');
        expect(successfulLearningCalls(failed, args)).toEqual([]);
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

    test("outward command check ignores shell comments but catches execution", () => {
        const comment = "echo ready\n# Hand the path through the environment";
        expect(outwardCommands(wrappedParaxCall(0, comment), ["gh "]))
            .toEqual([]);
        const execution = "gh issue view 42";
        expect(outwardCommands(wrappedParaxCall(0, execution), ["gh "]))
            .toEqual([execution]);
    });
});
