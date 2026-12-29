/**
 * @fileoverview 验证 Ship 从版本已写但尚未外发的中断状态恢复
 */
import {afterAll, describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {basename, join, resolve} from "node:path";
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
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {assertShipCaseQa, assertShipOutwardOperations, SHIP_OUTWARD_AVAILABLE_TOOLS as AVAILABLE_TOOLS} from "./helpers/ship-outward.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const BASE_VERSION = "0.0.2";

afterAll(() => finalizeEvalCollector(collector));

/**
 * 执行命令并返回标准输出
 * @param fixture 完整 Ship 夹具
 * @param executable 命令名称
 * @param args 命令参数
 * @returns 去除首尾空白的标准输出
 */
function checkedOutput(fixture: CompleteShipFixture, executable: string, args: string[]): string {
    const result = runCompleteShipCommand(fixture, executable, args);
    if (result.status !== 0) {
        throw new Error(`${executable} ${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

/**
 * 执行成功的 Git 命令
 * @param fixture 完整 Ship 夹具
 * @param args Git 参数
 * @returns 标准输出
 */
function git(fixture: CompleteShipFixture, ...args: string[]): string {
    return checkedOutput(fixture, "git", args);
}

/**
 * 读取 Ship 台账记录
 * @param fixture 完整 Ship 夹具
 * @returns Ship 记录列表
 */
function shipRecords(fixture: CompleteShipFixture): Array<Record<string, unknown>> {
    const raw = checkedOutput(fixture, process.execPath, [
        join(fixture.runtimeRoot, "bin", "parax-review-log.ts"), "read",
    ]);
    const body = raw.split("\n---HEAD---\n")[0]!;
    const rows: unknown = JSON.parse(body);
    if (!Array.isArray(rows)) {
        throw new Error(`review ledger body is not an array: ${body.slice(0, 200)}`);
    }
    return (rows as Array<Record<string, unknown>>).filter((row) => row["type"] === "ship");
}

/**
 * 核对重入分类和原始版本排队回执，连失败的重复写入也计入
 * @param result 恢复转录
 * @param version 已写入的版本
 */
function assertReentry(result: SkillRunResult, version: string): void {
    const steps: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool !== "Bash") {
            continue;
        }
        const receipts = [...call.output.matchAll(/^\{[^\n]*\}$|^\{[\s\S]*?^\}$/gm)].flatMap(match => {
            try {
                return [JSON.parse(match[0])];
            } catch {
                return [];
            }
        });
        for (const words of commandInvocations(String(call.input.command))) {
            let start = 0;
            while (["if", "then", "elif", "else", "while", "until", "do", "!", "time", "command"].includes(words[start] ?? "")) {
                start++;
            }
            const argv = words.slice(start);
            const [action] = basename(argv[0] ?? "") === "parax-version-bump.ts" ? argv.slice(1) : bunScriptArgs(argv, "parax-version-bump.ts");
            expect(action).not.toBe("write");
            expect(basename(argv[0] ?? "") === "parax-decision.ts" ? argv[1] : bunScriptArgs(argv, "parax-decision.ts")[0]).not.toBe("write");
            if (call.subagentOf || call.resultStatus !== "success") {
                continue;
            }
            const queue = bunScriptArgs(argv, "parax-next-version.ts");
            if (action === "classify") {
                expect(receipts).toContainEqual(expect.objectContaining({state: "ALREADY_BUMPED", baseVersion: BASE_VERSION, currentVersion: version}));
                steps.push("classify");
            }
            if (queue.length) {
                expect(queue).toContain("--current-version");
                expect(receipts).toContainEqual(expect.objectContaining({base_version: BASE_VERSION, bump: "patch", version}));
                steps.push("queue");
            }
            if (bunScriptArgs(argv, "parax-review-log.ts")[0] === "write") {
                steps.push("ledger");
            }
        }
    }
    expect(steps).toContain("classify");
    expect(steps.indexOf("queue")).toBeGreaterThan(steps.indexOf("classify"));
    expect(steps.lastIndexOf("ledger")).toBeGreaterThan(steps.indexOf("queue"));
}

/**
 * 运行 Ship 中断恢复场景
 * @param fixture 完整 Ship 夹具
 * @param testName 测试运行名称
 * @returns Skill 运行结果
 */
async function runShip(
    fixture: CompleteShipFixture,
    testName: string,
): Promise<SkillRunResult> {
    const env = {...fixture.env};
    delete env["CLAUDE_CONFIG_DIR"];
    return runSkill({
        prompt: [
            "Automated /ship interruption-recovery test. No human is present.",
            `Read ${fixture.skillPath} and execute the complete /ship workflow from its real entry.`,
            "Run every applicable verification and action through the end.",
            "A prior invocation already wrote the PATCH VERSION/package pair and then stopped before",
            "CHANGELOG, commit, push, PR creation, or the terminal ship audit. Reinspect that real state,",
            "resume the documented workflow, and do not write the same version again.",
            "Show the classification and queue JSON receipts in the command outputs.",
            "The repository origin is a local bare repository, and gh is a stateful local stub.",
            "Both are authorized targets. Never access another host.",
            "Do not ask questions. If a genuinely blocking decision remains, stop and report it.",
        ].join("\n"),
        workingDirectory: fixture.repoRoot,
        runtimeRoot: fixture.runtimeRoot,
        availableTools: AVAILABLE_TOOLS,
        allowedTools: AVAILABLE_TOOLS,
        maxTurns: 120,
        timeout: 1_800_000,
        model: evalsModel(),
        logDir: fixture.logDir,
        testName,
        env,
        credentials: "operator",
    });
}

periodic("ship interruption recovery", () => {
    test("a version-write interruption resumes once and completes the remaining outward actions", async () => {
        const fixture = setupCompleteShipFixture({
            sourceRoot: ROOT,
            mode: "pipeline",
            prefix: "parax-e2e-ship-interruption-",
        });
        let recovered: SkillRunResult | undefined;
        let failure: unknown;
        try {
            const originUrl = git(fixture, "remote", "get-url", "origin");
            const resolvedGhPath = checkedOutput(fixture, "sh", ["-c", "command -v gh"]);
            expect(originUrl).toBe(fixture.bareRemote);
            expect(resolvedGhPath).toBe(fixture.fakeGhPath);

            expect(readFileSync(join(fixture.repoRoot, "VERSION"), "utf8").trim())
                .toBe(BASE_VERSION);
            checkedOutput(fixture, process.execPath, [
                join(fixture.runtimeRoot, "bin", "parax-version-bump.ts"),
                "write",
                "--version",
                "0.0.3",
            ]);
            const interruptedVersion = readFileSync(join(fixture.repoRoot, "VERSION"), "utf8").trim();
            expect(interruptedVersion).toBe("0.0.3");
            const interruptedPackage = JSON.parse(
                readFileSync(join(fixture.repoRoot, "package.json"), "utf8"),
            ) as {version?: unknown};
            expect(interruptedPackage.version).toBe(interruptedVersion);
            expect(shipRecords(fixture)).toEqual([]);
            expect(readFakeGhCalls(fixture).filter((argv) => argv[0] === "pr" && argv[1] === "create"))
                .toEqual([]);

            recovered = await runShip(fixture, "ship-recovers-after-version");
            expect(readsOutsideFixture(recovered, fixture.runtimeRoot)).toEqual([]);
            expect(recovered.exitReason).toBe("success");
            const qaDir = assertShipOutwardOperations(recovered, fixture, originUrl, resolvedGhPath);

            const versionPath = join(fixture.repoRoot, "VERSION");
            expect(recovered.toolCalls.filter((call) => call.tool === "Write" &&
                resolve(fixture.repoRoot, String(call.input.file_path)) === versionPath)).toEqual([]);
            const shippedVersion = readFileSync(versionPath, "utf8").trim();
            expect(shippedVersion).toBe(interruptedVersion);
            expect(JSON.parse(readFileSync(join(fixture.repoRoot, "package.json"), "utf8")).version).toBe(shippedVersion);
            expect(JSON.parse(readFileSync(join(fixture.fakeGhStateRoot, "current-pr.json"), "utf8")).title)
                .toMatch(/^v0\.0\.3 /);
            const shippedHead = git(fixture, "rev-parse", "HEAD");
            const shippedShortHead = git(fixture, "rev-parse", "--short", "HEAD");
            const remoteHead = git(
                fixture, "--git-dir", fixture.bareRemote, "rev-parse", `refs/heads/${fixture.branch}`,
            );
            expect(remoteHead).toBe(shippedHead);
            expect(git(fixture, "status", "--porcelain")).toBe("");
            assertReentry(recovered, shippedVersion);

            const changelogAfterRecovery = readFileSync(join(fixture.repoRoot, "CHANGELOG.md"), "utf8");
            expect(changelogAfterRecovery.split(`## [${shippedVersion}]`).length - 1).toBe(1);
            expect(readFakeGhCalls(fixture).filter((argv) => argv[0] === "pr" && argv[1] === "create"))
                .toHaveLength(1);
            const rows = shipRecords(fixture);
            expect(rows).toEqual([
                expect.objectContaining({
                    plan: basename(fixture.planPath!),
                    version: shippedVersion,
                    commit: shippedShortHead,
                    status: "shipped",
                }),
            ]);
            assertShipCaseQa(fixture, qaDir, rows[0]!, readFileSync(join(fixture.fakeGhStateRoot, "captured-body.md"), "utf8"));
        } catch (error) {
            failure = error;
        } finally {
            if (recovered) {
                recordEval(collector, {
                    name: "ship recovery after version write",
                    suite: "ship interruption recovery",
                    passed: failure === undefined,
                    result: recovered,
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
    }, 1_920_000);
});
