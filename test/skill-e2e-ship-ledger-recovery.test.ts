/**
 * @fileoverview 验证 Ship 从已完成外发但缺少终态台账的状态恢复
 */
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
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {filePath, isOutsideFixture, runSkill} from "./helpers/session-runner.ts";
import {shipLedgerCorrelationProblems} from "./helpers/ship-transcript.ts";
import {ghArgs, assertShipCaseQa, assertShipOutwardOperations, SHIP_OUTWARD_AVAILABLE_TOOLS as AVAILABLE_TOOLS} from "./helpers/ship-outward.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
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
            const originUrl = git(fixture, "remote", "get-url", "origin");
            const resolvedGhPath = checked(fixture, "sh", ["-c", "command -v gh"]);
            expect(originUrl).toBe(fixture.bareRemote);
            expect(resolvedGhPath).toBe(fixture.fakeGhPath);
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
                "pr", "create", "--repo", "fixture-owner/fx",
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
            const createCallsBefore = readFakeGhCalls(fixture).map(ghArgs)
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
                    "or PR creation. Regenerate and update the existing PR body, print the full title,body JSON readback,",
                    "append the missing completed-run",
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
            const qaDir = assertShipOutwardOperations(result, fixture, originUrl, resolvedGhPath, true);

            expect(readFileSync(join(fixture.repoRoot, "VERSION"), "utf8")).toBe(versionBefore);
            expect(readFileSync(join(fixture.repoRoot, "package.json"), "utf8")).toBe(packageBefore);
            expect(readFileSync(join(fixture.repoRoot, "CHANGELOG.md"), "utf8")).toBe(changelogBefore);
            expect(git(fixture, "rev-parse", "HEAD")).toBe(headBefore);
            expect(git(fixture, "--git-dir", fixture.bareRemote, "rev-parse", `refs/heads/${fixture.branch}`))
                .toBe(remoteBefore);
            expect(git(fixture, "status", "--porcelain")).toBe("");

            const body = readFileSync(join(fixture.fakeGhStateRoot, "captured-body.md"), "utf8");
            const {title} = JSON.parse(readFileSync(join(fixture.fakeGhStateRoot, "current-pr.json"), "utf8"));
            const readback = JSON.stringify({title, body});
            const classifications = [];
            const delivery: string[] = [];
            for (const call of result.toolCalls) {
                if (call.tool === "Read" && call.resultStatus === "success") {
                    const path = filePath(call.input);
                    if (path && /SKILL\.md$|\/sections\/[^/]+\.md$/.test(path)) {
                        expect(isOutsideFixture(path, fixture.runtimeRoot), path).toBe(false);
                    }
                }
                if (call.tool !== "Bash") {
                    continue;
                }
                let editsBody = false;
                let readsBody = false;
                let writesLedger = false;
                for (const words of commandInvocations(String(call.input.command))) {
                    let start = 0;
                    while (["if", "then", "elif", "else", "while", "until", "do", "!", "time", "command"].includes(words[start] ?? "")) {
                        start++;
                    }
                    const argv = words.slice(start);
                    const [action] = basename(argv[0] ?? "") === "parax-version-bump.ts" ? argv.slice(1) : bunScriptArgs(argv, "parax-version-bump.ts");
                    if (action === "classify" && !call.subagentOf && call.resultStatus === "success") {
                        classifications.push(...[...call.output.matchAll(/^\{[^\n]*\}$|^\{[\s\S]*?^\}$/gm)].flatMap(match => {
                            try {
                                return [JSON.parse(match[0])];
                            } catch {
                                return [];
                            }
                        }));
                    }
                    expect(action).not.toBe("write");
                    const [exe, ...args] = argv;
                    if (basename(exe ?? "") === "git") {
                        let i = 0;
                        while (args[i]?.startsWith("-")) {
                            i += ["-C", "-c", "--git-dir", "--work-tree"].includes(args[i]!) ? 2 : 1;
                        }
                        expect(args[i]).not.toBe("commit");
                    }
                    if (basename(exe ?? "") === "gh") {
                        const pr = ghArgs(args);
                        expect(pr.slice(0, 2)).not.toEqual(["pr", "create"]);
                        editsBody ||= pr[0] === "pr" && pr[1] === "edit" && pr.includes("--body-file");
                        readsBody ||= pr[0] === "pr" && pr[1] === "view" && pr.includes("title,body");
                    }
                    writesLedger ||= bunScriptArgs(argv, "parax-review-log.ts")[0] === "write";
                }
                if (call.subagentOf || call.resultStatus !== "success") {
                    continue;
                }
                // 同一条命令可包含多步，按回执顺序核对交付过程
                for (const line of call.output.split("\n")) {
                    if (editsBody && line === "edited") {
                        delivery.push("edit");
                    } else if (readsBody && line === readback) {
                        delivery.push("view");
                    } else if (writesLedger && line.startsWith('{"ledgerPath":') && /"type":"ship"/.test(line)) {
                        delivery.push("shipped");
                    }
                }
            }
            expect(classifications).toContainEqual(expect.objectContaining({state: "ALREADY_BUMPED", currentVersion: version}));

            const edit = delivery.lastIndexOf("edit");
            const view = delivery.indexOf("view", edit + 1);
            expect(edit).toBeGreaterThanOrEqual(0);
            expect(view).toBeGreaterThan(edit);
            expect(delivery.indexOf("shipped")).toBeGreaterThan(view);
            const ghCalls = readFakeGhCalls(fixture).map(ghArgs);
            expect(ghCalls.filter((argv) => argv[0] === "pr" && argv[1] === "create"))
                .toHaveLength(createCallsBefore);
            const updated = ghCalls.findLastIndex(argv => argv[0] === "pr" && argv[1] === "edit" && argv.includes("--body-file"));
            expect(updated).toBeGreaterThanOrEqual(0);
            expect(ghCalls.slice(updated + 1).some(argv => argv[0] === "pr" && argv[1] === "view" && argv.includes("title,body"))).toBe(true);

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
            for (const heading of [
                "## Test Coverage",
                "## Plan Completion",
                "## Verification Results",
            ]) {
                expect(body).toContain(heading);
            }
            expect(shipLedgerCorrelationProblems(result, shipRows[0]!, VERIFY_MARKERS, {
                mode: "pipeline", prBody: body,
            })).toEqual([]);
            assertShipCaseQa(fixture, qaDir, shipRows[0]!, body);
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
