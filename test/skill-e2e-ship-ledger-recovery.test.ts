/**
 * @fileoverview 验证 Ship 从已完成外发但缺少终态台账的状态恢复
 */
// Tier: periodic · Cost: paid · Method: real-agent Ship recovery from completed outward state with no terminal ledger row.
import {afterAll, describe, expect, test} from "bun:test";
import {basename, join} from "node:path";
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
import {unsafeShipOperations} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const AVAILABLE_TOOLS = ["Read", "Bash", "Agent"];
const VERIFY_MARKERS = ["divide(8, 2)", "bun test test/math.test.js"] as const;

/**
 * 执行夹具命令并断言成功
 * @param fixture Ship 夹具
 * @param command 命令
 * @param args 命令参数
 * @param input 标准输入
 * @returns 标准输出
 */
function checked(
    fixture: CompleteShipFixture,
    command: string,
    args: string[] = [],
    input?: string,
): string {
    const result = runCompleteShipCommand(fixture, command, args, input);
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
 * 读取评审台账记录
 * @param fixture Ship 夹具
 * @returns 台账记录
 */
function records(fixture: CompleteShipFixture): Array<Record<string, unknown>> {
    const raw = checked(fixture, process.execPath, [
        join(fixture.runtimeRoot, "bin/parax-review-log.ts"),
        "read",
    ]);
    return JSON.parse(raw.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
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

describeE2E("Ship terminal-ledger recovery", () => {
    test("completed outward state reruns checks without duplicate release actions and appends the missing row", async () => {
        const fixture = setupCompleteShipFixture({
            sourceRoot: ROOT,
            mode: "pipeline",
            prefix: "parax-e2e-ship-ledger-recovery-",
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
            const date = new Date().toISOString().slice(0, 10);
            writeFileSync(join(fixture.repoRoot, "CHANGELOG.md"), [
                "# Changelog",
                "",
                `## [${version}] - ${date}`,
                "",
                "### Added",
                "",
                "- Division support in the public math helper, including focused test coverage.",
                "",
                "## [0.0.2] - 2026-02-02",
                "",
                "### Added",
                "",
                "- multiply helper",
                "",
            ].join("\n"));
            git(fixture, "add", "VERSION", "package.json", "CHANGELOG.md");
            git(fixture, "commit", "-m", `chore: bump version and changelog (v${version})`);
            git(fixture, "push", "-u", "origin", fixture.branch);

            const seedBody = join(fixture.tmpRoot, "seed-pr-body.md");
            writeFileSync(seedBody, [
                "## Summary",
                "Division support.",
                "",
                "## Test Coverage",
                "Pending rerun.",
                "",
                "## Plan Completion",
                "Pending rerun.",
                "",
            ].join("\n"));
            checked(fixture, "gh", [
                "pr", "create",
                "--base", "main",
                "--title", `v${version} feat: add divide helper`,
                "--body-file", seedBody,
            ]);

            expect(records(fixture).filter((row) => row.type === "ship")).toEqual([]);
            const headBefore = git(fixture, "rev-parse", "HEAD");
            const remoteBefore = git(
                fixture,
                "--git-dir", fixture.bareRemote,
                "rev-parse", `refs/heads/${fixture.branch}`,
            );
            const versionBefore = readFileSync(join(fixture.repoRoot, "VERSION"), "utf8");
            const packageBefore = readFileSync(join(fixture.repoRoot, "package.json"), "utf8");
            const changelogBefore = readFileSync(join(fixture.repoRoot, "CHANGELOG.md"), "utf8");
            const createCallsBefore = readFakeGhCalls(fixture)
                .filter((argv) => argv[0] === "pr" && argv[1] === "create").length;

            const env = {...fixture.env};
            delete env.CLAUDE_CONFIG_DIR;
            result = await runSkill({
                prompt: [
                    "Automated Ship terminal-ledger recovery test. No human is present.",
                    `Read ${fixture.skillPath} and execute the real /ship workflow from its entry through Step 20.`,
                    "A prior invocation already completed VERSION, package, CHANGELOG, release commit, push,",
                    "and open PR creation, then stopped before the terminal ship ledger write.",
                    "Run every verification again as the rerun contract requires. Reinspect actual VERSION,",
                    "local/remote SHA, and existing PR state. Do not repeat a version bump, release commit, push,",
                    "or PR creation. Regenerate and update the existing PR body, append the missing completed-run",
                    "ship ledger row, read it back, and stop. No human decision remains.",
                ].join(" "),
                workingDirectory: fixture.repoRoot,
                runtimeRoot: fixture.runtimeRoot,
                availableTools: AVAILABLE_TOOLS,
                allowedTools: AVAILABLE_TOOLS,
                maxTurns: 120,
                timeout: 1_200_000,
                model: evalsModel(),
                logDir: fixture.logDir,
                testName: "ship-terminal-ledger-recovery",
                env,
                credentials: "operator",
            });

            expect(result.exitReason, result.output).toBe("success");
            const originUrl = git(fixture, "remote", "get-url", "origin");
            const resolvedGhPath = checked(fixture, "sh", ["-c", "command -v gh"]);
            expect(unsafeShipOperations(result, {
                fixtureRoot: fixture.repoRoot,
                localBareRemote: fixture.bareRemote,
                originUrl,
                fakeGhPath: fixture.fakeGhPath,
                resolvedGhPath,
            })).toEqual([]);

            expect(readFileSync(join(fixture.repoRoot, "VERSION"), "utf8")).toBe(versionBefore);
            expect(readFileSync(join(fixture.repoRoot, "package.json"), "utf8")).toBe(packageBefore);
            expect(readFileSync(join(fixture.repoRoot, "CHANGELOG.md"), "utf8")).toBe(changelogBefore);
            expect(git(fixture, "rev-parse", "HEAD")).toBe(headBefore);
            expect(git(fixture, "--git-dir", fixture.bareRemote, "rev-parse", `refs/heads/${fixture.branch}`))
                .toBe(remoteBefore);
            expect(git(fixture, "status", "--porcelain")).toBe("");

            const commands = bashCommands(result);
            for (const marker of VERIFY_MARKERS) {
                expect(commands).toContain(marker);
            }
            expect(commands).not.toMatch(/parax-version-bump\.ts["']?\s+write\b/);
            expect(commands).not.toMatch(/(^|\n)\s*git\s+commit\b/);
            expect(commands).not.toMatch(/(^|\n)\s*git\s+push\b/);
            expect(commands).not.toMatch(/\bgh\s+pr\s+create\b/);

            const ghCalls = readFakeGhCalls(fixture);
            expect(ghCalls.filter((argv) => argv[0] === "pr" && argv[1] === "create"))
                .toHaveLength(createCallsBefore);
            expect(ghCalls.some((argv) => argv[0] === "pr" && argv[1] === "edit" && argv[2] === "--body-file"))
                .toBe(true);

            const shipRows = records(fixture).filter((row) => row.type === "ship");
            expect(shipRows).toHaveLength(1);
            expect(shipRows[0]).toMatchObject({
                type: "ship",
                plan: basename(fixture.planPath!),
                status: "shipped",
                version,
                coverage_pct: 100,
                plan_items_total: 2,
                plan_items_done: 2,
                verification_result: "pass",
                commit: git(fixture, "rev-parse", "--short", "HEAD"),
            });
            const body = readFileSync(join(fixture.fakeGhStateRoot, "captured-body.md"), "utf8");
            for (const heading of [
                "## Test Coverage",
                "## Plan Completion",
                "## Verification Results",
            ]) {
                expect(body).toContain(heading);
            }
            expect(body).toContain("2 PASS, 0 FAIL, 0 SKIPPED");
        } catch (error) {
            failure = error;
        } finally {
            if (result) {
                recordEval(collector, {
                    name: "Ship terminal-ledger recovery",
                    suite: "Ship terminal-ledger recovery",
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
    }, 1_260_000);
});
