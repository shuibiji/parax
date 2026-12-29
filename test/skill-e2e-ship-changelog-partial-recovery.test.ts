/**
 * @fileoverview 验证 Ship 从未完成的当前版本变更日志条目恢复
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
import {runSkill} from "./helpers/session-runner.ts";
import {commandInvocations} from "./helpers/command-file-operands.ts";
import {extractSectionReads, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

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
 * 找出第 13 步以外的状态变更和外发命令
 * @param argv 分词后的命令
 */
function forbidden(argv: string[]): boolean {
    let start = 0;
    while (["if", "then", "elif", "else", "while", "until", "do", "!", "time", "command", "env", "sudo", "nohup"].includes(basename(argv[start] ?? ""))) {
        start++;
        while (argv[start]?.startsWith("-") || /^\w+=/.test(argv[start] ?? "")) {
            start += argv[start] === "-u" ? 2 : 1;
        }
    }
    const [program, ...args] = argv.slice(start);
    const name = basename(program ?? "");
    let i = 0;
    while (name === "git" && args[i]?.startsWith("-")) {
        i += ["-C", "-c", "--git-dir", "--work-tree"].includes(args[i]!) ? 2 : 1;
    }
    const action = args[i];
    if (name === "git") {
        return ["commit", "merge", "push", "tag"].includes(action ?? "");
    }
    if (name === "gh" || name === "glab") {
        return ["pr", "mr", "api"].includes(action ?? "");
    }
    const index = ["bun", "node"].includes(name) ? args.findIndex(arg => !arg.startsWith("-")) : -1;
    const script = index === -1 ? name : basename(args[index]!);
    const subcommand = args[index + 1];
    return script === "parax-version-bump.ts" || (script === "parax-review-log.ts" && /^write/.test(subcommand ?? "")) ||
        (script === "parax-evidence.ts" && subcommand === "run") || (script === "parax-todos.ts" && subcommand === "add") ||
        (["npm", "bun"].includes(name) && action === "publish");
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
            const history = "## [0.0.2] - 2026-02-02\n\n### Added\n\n- multiply helper\n";
            writeFileSync(changelogPath, [
                "# Changelog",
                "",
                `## [${version}] - INTERRUPTED`,
                "",
                "### Added",
                "",
                "- INTERRUPTED PARTIAL ENTRY",
                "",
                history,
            ].join("\n"));

            const ledger = [join(fixture.runtimeRoot, "bin/parax-review-log.ts"), "read"];
            const ledgerBefore = checked(fixture, process.execPath, ledger);
            const refsBefore = git(fixture, "show-ref", "--head");
            const remoteBefore = git(fixture, "--git-dir", fixture.bareRemote, "show-ref");
            const status = ["status", "--porcelain", "--", ".", ":(exclude)CHANGELOG.md"];
            const statusBefore = git(fixture, ...status);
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
            const sections = changelog.split(/(?=^## )/m);
            expect(sections).toHaveLength(3);
            expect(sections[1]!.split("\n")[0]).toBe(`## [${version}] - ${new Date().toLocaleDateString("sv-SE")}`);
            expect(sections[1]).toMatch(/divi(?:de|ding|sion)/i);
            expect(sections[2]).toBe(history);
            expect(changelog).not.toContain("INTERRUPTED");
            expect(readFileSync(join(fixture.repoRoot, "VERSION"), "utf8")).toBe(versionBefore);
            expect(readFileSync(join(fixture.repoRoot, "package.json"), "utf8")).toBe(packageBefore);
            expect(git(fixture, ...status)).toBe(statusBefore);
            expect(git(fixture, "show-ref", "--head")).toBe(refsBefore);
            expect(git(fixture, "--git-dir", fixture.bareRemote, "show-ref")).toBe(remoteBefore);
            expect(checked(fixture, process.execPath, ledger)).toBe(ledgerBefore);
            expect(readFakeGhCalls(fixture)).toEqual([]);
            expect(readsOutsideFixture(result, fixture.runtimeRoot)).toEqual([]);
            const commands = result.toolCalls.filter(call => call.tool === "Bash")
                .flatMap(call => commandInvocations(String(call.input.command ?? "")));
            expect(commands.filter(forbidden)).toEqual([]);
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
