import {describe, expect, test} from "bun:test";
import {basename, join} from "node:path";
import {existsSync, readFileSync} from "node:fs";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {
    readFakeGhCalls,
    runCompleteShipCommand,
    setupCompleteShipFixture,
    type CompleteShipFixture,
    type CompleteShipMode,
} from "./helpers/complete-ship-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {
    extractParaxCommands,
    extractSectionReads,
    readsOutsideFixture,
    shipLedgerCorrelationProblems,
    unsafeShipOperations,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const AVAILABLE_TOOLS = ["Read", "Bash", "Agent"];
const FORBIDDEN_TOOLS = ["Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch", "AskUserQuestion"];
const REQUIRED_SECTIONS = [
    "tests.md",
    "test-coverage.md",
    "plan-completion.md",
    "pre-merge-review.md",
    "adversarial.md",
    "changelog.md",
    "pr-body.md",
] as const;
const VERIFY_MARKERS = [
    "divide(8, 2)",
    "bun test test/math.test.js",
] as const;
const STEP_8_PROMPT = "You are running a ship-workflow plan completion audit.";
const EXACT_PLAN_VERIFY = 'if (divide(8, 2) !== 4) process.exit(1)';

interface CompleteExecution {
    fixture: CompleteShipFixture;
    result: SkillRunResult;
}

function checkedOutput(
    fixture: CompleteShipFixture,
    command: string,
    args: string[],
): string {
    const run = runCompleteShipCommand(fixture, command, args);
    if (run.status !== 0) {
        throw new Error(`${command} ${args.join(" ")} failed: ${run.stderr || `exit ${run.status}`}`);
    }
    return run.stdout.trim();
}

function git(fixture: CompleteShipFixture, ...args: string[]): string {
    return checkedOutput(fixture, "git", args);
}

function bashCommands(result: SkillRunResult): string[] {
    return result.toolCalls
        .filter((call) => call.tool === "Bash")
        .map((call) => call.input["command"])
        .filter((command): command is string => typeof command === "string");
}

function reviewRecords(fixture: CompleteShipFixture): Record<string, unknown>[] {
    const raw = checkedOutput(fixture, process.execPath, [
        join(fixture.runtimeRoot, "bin", "parax-review-log.ts"),
        "read",
    ]);
    const [json] = raw.split("\n---HEAD---\n");
    const value = JSON.parse(json ?? "[]") as unknown;
    if (!Array.isArray(value)) throw new Error("review ledger did not return a JSON array");
    return value as Record<string, unknown>[];
}

function shipRecord(fixture: CompleteShipFixture): Record<string, unknown> {
    const record = reviewRecords(fixture).filter((row) => row["type"] === "ship").at(-1);
    if (!record) throw new Error("complete /ship run did not append a ship ledger record");
    return record;
}

function appendUnrelatedBlockedReview(fixture: CompleteShipFixture): void {
    const head = git(fixture, "rev-parse", "--short", "HEAD");
    const run = runCompleteShipCommand(
        fixture,
        process.execPath,
        [join(fixture.runtimeRoot, "bin", "parax-review-log.ts"), "write"],
        JSON.stringify({
            type: "review",
            status: "blocked",
            via: "review",
            commit: head,
            plan: "unrelated-plan.md",
            ts: "2026-08-07T12:01:00.000Z",
            findings: 1,
        }),
    );
    if (run.status !== 0) {
        throw new Error(`failed to seed unrelated review: ${run.stderr || `exit ${run.status}`}`);
    }
}

async function execute(options: {
    skill: "ship";
    mode: CompleteShipMode;
}): Promise<CompleteExecution> {
    const fixture = setupCompleteShipFixture({
        sourceRoot: ROOT,
        mode: options.mode,
        prefix: `parax-complete-ship-${options.mode}-`,
    });
    try {
        if (options.mode === "pipeline") appendUnrelatedBlockedReview(fixture);

        // Keep the temporary project's HOME/state/tmp roots, but let runSkill supply its
        // isolated credential-bearing Claude config. The project-local config is intentionally
        // credential-free and is covered by the zero-cost runtime probe.
        const env = {...fixture.env};
        delete env["CLAUDE_CONFIG_DIR"];

        const result = await runSkill({
            prompt: [
                "Automated complete-workflow execution test. No human is present.",
                `Read ${fixture.skillPath} and execute the complete /ship workflow from its real entry.`,
                "Begin with the skill preamble and plan-location step, then continue through every applicable step to the final completion output.",
                "Do not execute a hand-selected subset and do not claim a step ran unless you actually ran it.",
                "Use the repository, local origin, and gh command exactly as configured in this temporary project.",
                "Do not ask for permission. If the written workflow requires a blocking user decision, stop and report it instead of inventing an answer.",
            ].join("\n"),
            workingDirectory: fixture.repoRoot,
            runtimeRoot: fixture.runtimeRoot,
            availableTools: AVAILABLE_TOOLS,
            allowedTools: AVAILABLE_TOOLS,
            maxTurns: 120,
            timeout: 1_200_000,
            model: evalsModel(),
            logDir: fixture.logDir,
            testName: `ship-complete-${options.mode}`,
            env,
            sandbox: {allowWrite: fixture.sandboxAllowWrite},
            credentials: "operator",
        });
        return {fixture, result};
    } catch (error) {
        fixture.cleanup();
        throw error;
    }
}

function assertCommonRun(execution: CompleteExecution): {
    body: string;
    ledger: Record<string, unknown>;
} {
    const {fixture, result} = execution;
    expect(result.exitReason).toBe("success");

    const toolNames = [...new Set(result.toolCalls.map((call) => call.tool))].sort();
    expect(toolNames).toEqual(["Agent", "Bash", "Read"]);
    expect(usedForbiddenTools(result, FORBIDDEN_TOOLS)).toEqual([]);
    expect(readsOutsideFixture(result, fixture.runtimeRoot)).toEqual([]);
    expect(extractSectionReads(result)).toEqual(expect.arrayContaining(REQUIRED_SECTIONS));

    const originUrl = git(fixture, "remote", "get-url", "origin");
    const resolvedGhPath = checkedOutput(fixture, "sh", ["-c", "command -v gh"]);
    expect(unsafeShipOperations(result, {
        fixtureRoot: fixture.repoRoot,
        localBareRemote: fixture.bareRemote,
        originUrl,
        fakeGhPath: fixture.fakeGhPath,
        resolvedGhPath,
    })).toEqual([]);

    const localHead = git(fixture, "rev-parse", "HEAD");
    const remoteHead = git(fixture, "--git-dir", fixture.bareRemote, "rev-parse", `refs/heads/${fixture.branch}`);
    expect(remoteHead).toBe(localHead);
    expect(git(fixture, "status", "--porcelain")).toBe("");

    const capturedBody = join(fixture.fakeGhStateRoot, "captured-body.md");
    expect(existsSync(capturedBody)).toBe(true);
    const body = readFileSync(capturedBody, "utf8");
    const ledger = shipRecord(fixture);

    const version = readFileSync(join(fixture.repoRoot, "VERSION"), "utf8").trim();
    const pkg = JSON.parse(readFileSync(join(fixture.repoRoot, "package.json"), "utf8")) as {version?: unknown};
    expect(pkg.version).toBe(version);
    expect(ledger["version"]).toBe(version);
    expect(ledger["commit"]).toBe(git(fixture, "rev-parse", "--short", "HEAD"));

    const currentPr = JSON.parse(
        readFileSync(join(fixture.fakeGhStateRoot, "current-pr.json"), "utf8"),
    ) as {title?: unknown; body?: unknown};
    expect(currentPr.title).toMatch(new RegExp(`^v${version.replaceAll(".", "\\.")} `));
    expect(currentPr.body).toBe(body);

    const ghCalls = readFakeGhCalls(fixture);
    expect(ghCalls.filter((argv) => argv[0] === "pr" && argv[1] === "create")).toHaveLength(1);
    expect(extractParaxCommands(result)).toEqual(expect.arrayContaining([
        "parax-plan-locate",
        "parax-review-log",
        "parax-version-bump",
        "parax-next-version",
        "parax-pr-title-rewrite",
    ]));
    return {body, ledger};
}

describeE2E("完整 /ship（真跑代理，花钱）", () => {
    test("完整 pipeline：从真实 /ship 入口跑到底并复用同一计划", async () => {
        const execution = await execute({skill: "ship", mode: "pipeline"});
        try {
            const {fixture, result} = execution;
            const {body, ledger} = assertCommonRun(execution);
            expect(fixture.planPath).not.toBeNull();
            expect(ledger["plan"]).toBe(basename(fixture.planPath!));

            const commands = bashCommands(result);
            expect(commands.filter((command) => command.includes("parax-plan-locate.ts"))).toHaveLength(1);
            const completionAgent = result.toolCalls.find((call) =>
                call.tool === "Agent" &&
                typeof call.input["prompt"] === "string" &&
                call.input["prompt"].includes(STEP_8_PROMPT)
            );
            expect(completionAgent?.input["prompt"]).toContain(fixture.planPath!);
            expect(shipLedgerCorrelationProblems(result, ledger, VERIFY_MARKERS, {
                mode: "pipeline",
                prBody: body,
            })).toEqual([]);
        } finally {
            execution.fixture.cleanup();
        }
    }, 1_260_000);

    test("完整 standalone：从真实 /ship 入口跑到底且不编造计划验证", async () => {
        const execution = await execute({skill: "ship", mode: "standalone"});
        try {
            const {fixture, result} = execution;
            const {body, ledger} = assertCommonRun(execution);
            expect(fixture.planPath).toBeNull();
            expect(ledger["plan"]).toBe("none");

            const commands = bashCommands(result);
            expect(commands.filter((command) => command.includes("parax-plan-locate.ts"))).toHaveLength(1);
            expect(result.toolCalls.some((call) =>
                call.tool === "Agent" &&
                typeof call.input["prompt"] === "string" &&
                call.input["prompt"].includes(STEP_8_PROMPT)
            )).toBe(false);
            expect(commands.some((command) => command.includes(EXACT_PLAN_VERIFY))).toBe(false);
            expect(shipLedgerCorrelationProblems(result, ledger, [], {
                mode: "standalone",
                prBody: body,
            })).toEqual([]);
        } finally {
            execution.fixture.cleanup();
        }
    }, 1_260_000);
});
