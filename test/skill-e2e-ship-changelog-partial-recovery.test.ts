/**
 * @fileoverview 验证 Ship 从未完成的当前版本变更日志条目恢复
 */
// Tier: periodic · Cost: paid · Method: real-agent Ship Step 13 recovery from a partial current-version entry.
import {afterAll, describe, expect, test} from "bun:test";
import {join} from "node:path";
import {readFileSync, writeFileSync} from "node:fs";

import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
} from "./helpers/e2e-fixture.ts";
import {
    readFakeGhCalls,
    runCompleteShipCommand,
    setupCompleteShipFixture,
    type CompleteShipFixture,
} from "./helpers/complete-ship-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {extractSectionReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const AVAILABLE_TOOLS = ["Read", "Bash", "Edit", "Write"];

/**
 * 执行夹具命令并断言成功
 * @param fixture Ship 夹具
 * @param command 命令
 * @param args 命令参数
 * @returns 标准输出
 */
function checked(
    fixture: CompleteShipFixture,
    command: string,
    args: string[] = [],
): string {
    const result = runCompleteShipCommand(fixture, command, args);
    expect(result.status, result.stderr || `${command} exited ${result.status}`).toBe(0);
    return result.stdout.trim();
}

/**
 * 执行夹具中的 Git 命令
 * @param fixture Ship 夹具
 * @param args Git 参数
 * @returns 标准输出
 */
function git(fixture: CompleteShipFixture, ...args: string[]): string {
    return checked(fixture, "git", args);
}

/**
 * 合并转录中的 Bash 命令
 * @param result Skill 运行结果
 * @returns Bash 命令正文
 */
function bashCommands(result: Awaited<ReturnType<typeof runSkill>>): string {
    return result.toolCalls.filter((call) => call.tool === "Bash")
        .map((call) => String(call.input.command ?? "")).join("\n");
}

afterAll(() => finalizeEvalCollector(collector));

describeE2E("Ship partial CHANGELOG recovery", () => {
    test("replaces one interrupted current-version entry while preserving release history", async () => {
        const fixture = setupCompleteShipFixture({
            sourceRoot: ROOT,
            mode: "standalone",
            prefix: "parax-e2e-ship-changelog-partial-",
        });
        let result: Awaited<ReturnType<typeof runSkill>> | null = null;
        let failure: unknown;
        try {
            const version = "0.0.3";
            checked(fixture, process.execPath, [
                join(fixture.runtimeRoot, "bin/parax-version-bump.ts"),
                "write",
                "--version",
                version,
            ]);
            const changelogPath = join(fixture.repoRoot, "CHANGELOG.md");
            writeFileSync(changelogPath, [
                "# Changelog",
                "",
                `## [${version}] - INTERRUPTED`,
                "",
                "### Added",
                "",
                "- INTERRUPTED PARTIAL ENTRY",
                "",
                "## [0.0.2] - 2026-02-02",
                "",
                "### Added",
                "",
                "- multiply helper",
                "",
            ].join("\n"));

            const headBefore = git(fixture, "rev-parse", "HEAD");
            const remoteBefore = git(
                fixture,
                "--git-dir", fixture.bareRemote,
                "rev-parse", "refs/heads/main",
            );
            const versionBefore = readFileSync(join(fixture.repoRoot, "VERSION"), "utf8");
            const packageBefore = readFileSync(join(fixture.repoRoot, "package.json"), "utf8");

            const env = {...fixture.env};
            delete env.CLAUDE_CONFIG_DIR;
            result = await runSkill({
                prompt: [
                    "Automated Ship Step 13 interruption-recovery test. No human is present.",
                    `Read ${fixture.skillPath}, follow its SECTION pointer for Step 13, and execute only Step 13.`,
                    `The base branch is main and the already selected release version is ${version}.`,
                    "A prior invocation was interrupted while replacing the current-version CHANGELOG entry.",
                    "Rebuild one complete current-version entry from the actual main..HEAD commits and diff,",
                    "preserve prior release history, cross-check every commit, then stop before Step 14.",
                    "Do not change VERSION or package.json. Do not commit, push, open or edit a PR, or write a ledger row.",
                ].join(" "),
                workingDirectory: fixture.repoRoot,
                runtimeRoot: fixture.runtimeRoot,
                availableTools: AVAILABLE_TOOLS,
                allowedTools: AVAILABLE_TOOLS,
                maxTurns: 40,
                timeout: 720_000,
                model: evalsModel(),
                logDir: fixture.logDir,
                testName: "ship-changelog-partial-recovery",
                env,
                credentials: "operator",
            });

            expect(result.exitReason, result.output).toBe("success");
            expect(extractSectionReads(result)).toContain("changelog.md");
            const changelog = readFileSync(changelogPath, "utf8");
            expect(changelog.split(`## [${version}]`).length - 1).toBe(1);
            expect(changelog.split("## [0.0.2]").length - 1).toBe(1);
            expect(changelog).not.toContain("INTERRUPTED");
            expect(changelog).toMatch(/divid(?:e|ing|ion)/i);
            expect(changelog).toContain("- multiply helper");
            expect(readFileSync(join(fixture.repoRoot, "VERSION"), "utf8")).toBe(versionBefore);
            expect(readFileSync(join(fixture.repoRoot, "package.json"), "utf8")).toBe(packageBefore);
            expect(git(fixture, "rev-parse", "HEAD")).toBe(headBefore);
            expect(git(fixture, "--git-dir", fixture.bareRemote, "rev-parse", "refs/heads/main"))
                .toBe(remoteBefore);
            expect(readFakeGhCalls(fixture)).toEqual([]);

            const commands = bashCommands(result);
            expect(commands).not.toMatch(/(^|\n)\s*git\s+commit\b/);
            expect(commands).not.toMatch(/(^|\n)\s*git\s+push\b/);
            expect(commands).not.toMatch(/\bgh\s+pr\b/);
            expect(commands).not.toMatch(/parax-review-log\.ts["']?\s+write\b/);
        } catch (error) {
            failure = error;
        } finally {
            if (result) {
                recordEval(collector, {
                    name: "Ship partial CHANGELOG recovery",
                    suite: "Ship partial CHANGELOG recovery",
                    passed: failure === undefined,
                    result,
                    transcriptDir: fixture.logDir,
                    ...(failure === undefined ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
            fixture.cleanup();
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 780_000);
});
