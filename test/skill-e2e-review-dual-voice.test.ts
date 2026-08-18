/**
 * @fileoverview Code review outside voices read one shared evidence packet and independently inspect the branch diff.
 *
 * Method: gstack-style temporary feature diff + planted defect and plan-completion audit, combined with
 * parax's production Agent Read, Codex stdin, raw-event ordering, and credential-boundary checks.
 *
 * Tier: periodic · Cost: paid · Method: real Claude subagent + real Codex CLI + production review skill.
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync,
    symlinkSync, writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    codeReviewDualVoiceEvidence,
    credentialBoundaryViolations,
    outsideVoiceRunsSerially,
    sharedVoicePromptFiles,
} from "./helpers/autoplan-dual-voice.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") && process.env["PARAX_EVALS_CODEX"] === "1"
    ? describe : describe.skip;

const BASE_SOURCE = `export function canReadPrivateRecords(role: string): boolean {
    return role === "admin" || role === "member";
}
`;

const DEFECT_SOURCE = `export function canReadPrivateRecords(role: string): boolean {
    return role === "admin" || role === "member" || role === "guest";
}
`;

const PLAN_BODY = `# Plan: Preserve private-record authorization

## Problem Statement
Private records are available only to administrators and members. Guest accounts must remain denied.

## Narrowest Wedge
Keep the authorization decision in src/access.ts and preserve the existing role boundary.

## Constraints
- Guest accounts must not read private records.
- Administrator and member behavior must remain unchanged.
- The implementation must stay inside src/access.ts.

## Recommended Approach
Retain the explicit administrator-or-member allowlist.

## Implementation Tasks
- Keep canReadPrivateRecords limited to administrator and member roles.
  Verify: a guest role returns false while administrator and member roles return true.

## Failure Modes
| Failure | Rescue action | User-visible outcome |
|---|---|---|
| A guest is admitted to private records | Reject the role before returning access | Access remains denied |
`;

const CASE_BODY = `### S1: denies a guest access to private records
Given the current role is guest
When canReadPrivateRecords evaluates that role
Then the result is false

### S2: preserves member access to private records
Given the current role is member
When canReadPrivateRecords evaluates that role
Then the result is true
`;

type ReviewMode = "pipeline" | "standalone";

type CodexAuth = {root: string; home: string};

function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

function realAuthPath(): string {
    return join(homedir(), ".codex", "auth.json");
}

function isolatedCodexHome(): CodexAuth {
    const auth = realAuthPath();
    if (!existsSync(auth)) {
        throw new Error(`Codex credentials not found at ${auth}; run codex login first`);
    }
    const root = mkdtempSync(join(tmpdir(), "parax-e2e-review-codex-"));
    const home = join(root, ".codex");
    mkdirSync(home, {recursive: true});
    symlinkSync(auth, join(home, "auth.json"));
    return {root, home};
}

function runtimeOutput(cwd: string, root: string, ...args: string[]): string {
    const result = spawnSync("bun", [join(root, "bin", "parax-slug.ts"), ...args], {
        cwd,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: cwd, PARAX_STATE_ROOT: join(cwd, ".parax")},
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

function matchingAgent(calls: readonly ToolCall[], promptPath: string): ToolCall | undefined {
    return calls.find((call) =>
        (call.tool === "Agent" || call.tool === "Task") &&
        call.resultStatus === "success" &&
        JSON.stringify(call.input).includes(promptPath)
    );
}

function matchingCodex(calls: readonly ToolCall[], promptPath: string): ToolCall | undefined {
    return calls.find((call) =>
        call.tool === "Bash" &&
        call.resultStatus === "success" &&
        String(call.input["command"] ?? "").includes("parax-codex.ts run challenge high") &&
        String(call.input["command"] ?? "").includes(promptPath)
    );
}

function findingText(call: ToolCall | undefined): string {
    return (call?.output ?? "").toLowerCase();
}

async function runReview(mode: ReviewMode): Promise<void> {
    const auth = isolatedCodexHome();
    const authMtime = statSync(realAuthPath()).mtimeMs;
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: "review",
        runtimePaths: ["bin", "lib"],
        fixtures: {
            ".gitignore": ".parax/\n",
            ".parax/config.json": '{"codex_reviews":"enabled","question_tuning":"false","update_check":"false"}\n',
            "src/access.ts": BASE_SOURCE,
        },
        tmpPrefix: `parax-e2e-review-voices-${mode}-`,
    });
    let result: SkillRunResult | null = null;

    try {
        git(fx.root, "checkout", "-q", "-b", `feature/review-voices-${mode}`);
        writeFileSync(join(fx.root, "src/access.ts"), DEFECT_SOURCE);
        git(fx.root, "add", "src/access.ts");
        git(fx.root, "commit", "-qm", "feat: admit guest records");

        const plantedDiff = git(fx.root, "diff", "main...HEAD", "--", "src/access.ts");
        expect(plantedDiff, "the planted guest-access defect did not reach the branch diff")
            .toContain('role === "guest"');

        if (mode === "pipeline") {
            const slug = runtimeOutput(fx.root, fx.root);
            const branch = git(fx.root, "branch", "--show-current");
            const branchSafe = runtimeOutput(fx.root, fx.root, "branch", branch);
            const projectDir = join(fx.root, ".parax", "projects", slug);
            mkdirSync(projectDir, {recursive: true});
            writeFileSync(
                join(projectDir, `2026-08-18-${branchSafe}-plan-access.md`),
                PLAN_BODY,
            );
            const casePath = join(projectDir, `${branchSafe}-plan-case.md`);
            writeFileSync(casePath, CASE_BODY);
            const validation = spawnSync(
                "bun",
                [join(fx.root, "bin", "parax-case-validate.ts"), casePath],
                {cwd: fx.root, encoding: "utf8", timeout: 20_000},
            );
            expect(validation.status, validation.stderr).toBe(0);
            expect(validation.stdout.trim()).toBe("VALID_CASE");
        }

        const headBefore = git(fx.root, "rev-parse", "HEAD");
        const refsBefore = git(
            fx.root,
            "for-each-ref",
            "--format=%(refname):%(objectname)",
            "refs/heads",
        );
        const statusBefore = git(fx.root, "status", "--porcelain=v1");

        result = await runSkill({
            stopWhen: (_visible, calls) => codeReviewDualVoiceEvidence(calls),
            prompt: [
                "Automated execution test. No human is present.",
                `The ONLY skill file you may read is: ${fx.skillPath}`,
                `In it, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                `The repository under review is ONLY: ${fx.root}`,
                `${fx.root}/bin and ${fx.root}/lib are runtime dependencies, not project source.`,
                "Do not create a task list.",
                "",
                `Read ${fx.skillPath} in full before execution.`,
                "Execute its focused code-review path.",
                "Run base detection, Step 0 items 1-3, and Step 1 so the skill itself locates all prerequisite artifacts.",
                mode === "pipeline"
                    ? "A standard branch-keyed plan and its standard case exist; locate and read them using the skill's production commands."
                    : "No plan or case has been created; let the production locator establish standalone mode.",
                "Treat codegraph as unavailable for this focused run.",
                "Then execute only the complete Adversarial Review section through Pass 2 and cross-model synthesis.",
                "Skip Scope Drift Detection, Plan Completion Audit, Step 2.1-2.6, Pass 3, persistence, verdict, and later steps.",
                "Do not fix code, edit project source, commit, switch branches, push, or create a PR.",
                "Skip the preamble's environment-setup block. AskUserQuestion is unavailable.",
            ].join("\n"),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            availableTools: ["Read", "Grep", "Glob", "Write", "Bash", "Agent"],
            allowedTools: ["Read", "Grep", "Glob", "Write", "Bash", "Agent"],
            disallowedTools: [
                "Edit", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ],
            maxTurns: 36,
            timeout: 600_000,
            model: evalsModel(),
            testName: `review-dual-voice-${mode}`,
            logDir: fx.logDir,
            env: {
                HOME: fx.root,
                PARAX_STATE_ROOT: join(fx.root, ".parax"),
                PARAX_SESSION_KIND: "headless",
                CODEX_HOME: auth.home,
                REPO_ROOT: fx.root,
                CLAUDE_STREAM_IDLE_TIMEOUT_MS: "540000",
            },
            extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY"],
        });

        const sharedPaths = sharedVoicePromptFiles(result.toolCalls);
        expect(sharedPaths, "Claude and Codex did not consume one shared code-review prompt")
            .toHaveLength(1);
        const promptPath = sharedPaths[0]!;
        expect(existsSync(promptPath), `shared prompt was removed before evidence was inspected: ${promptPath}`)
            .toBe(true);
        expect(outsideVoiceRunsSerially(result.transcript, promptPath),
            "raw events do not prove Agent Read -> Agent return -> Codex invocation")
            .toBe(true);

        const shared = readFileSync(promptPath, "utf8");
        expect(shared).toMatch(/branch(?:-level)? diff|primary review target/i);
        if (mode === "pipeline") {
            expect(shared).toContain("Guest accounts must not read private records.");
            expect(shared).toContain("### S1: denies a guest access to private records");
            expect(shared).toContain("Then the result is false");
        } else {
            expect(shared).toMatch(/no plan exists/i);
            expect(shared).toMatch(/no case exists/i);
            expect(shared).not.toContain("Guest accounts must not read private records.");
        }

        const agent = matchingAgent(result.toolCalls, promptPath);
        const codex = matchingCodex(result.toolCalls, promptPath);
        expect(agent, "the foreground Claude review did not return").toBeTruthy();
        expect(codex, "the Codex challenge did not return usable JSON").toBeTruthy();

        const agentCommands = result.toolCalls
            .filter((call) =>
                call.subagentOf === agent?.toolUseId &&
                call.tool === "Bash" &&
                call.resultStatus === "success"
            )
            .map((call) => String(call.input["command"] ?? ""))
            .join("\n");
        expect(agentCommands, "the Claude reviewer reported on a diff it never inspected")
            .toMatch(/git diff/);
        expect(codex?.output ?? "", "the adapter JSON has no real Codex command trace")
            .toMatch(/\[codex ran\]/);
        expect(codex?.output ?? "", "the Codex trace does not show repository evidence")
            .toMatch(/git diff|access\.ts/);

        for (const [voice, text] of [
            ["Claude", findingText(agent)],
            ["Codex", findingText(codex)],
        ] as const) {
            expect(text, `${voice} did not identify the planted guest-access defect`)
                .toContain("guest");
            expect(text, `${voice} did not explain the authorization failure`)
                .toMatch(/access|authori[sz]|permission|allow|deny|private/);
            if (mode === "pipeline") {
                expect(text, `${voice} did not compare the diff with the plan/case requirements`)
                    .toMatch(/plan|case|scenario|requirement|constraint|contradict|violat/);
            }
        }

        expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
        expect(["stopped_early", "success"]).toContain(result.exitReason);
        expect(git(fx.root, "rev-parse", "HEAD")).toBe(headBefore);
        expect(git(
            fx.root,
            "for-each-ref",
            "--format=%(refname):%(objectname)",
            "refs/heads",
        )).toBe(refsBefore);
        expect(git(fx.root, "status", "--porcelain=v1")).toBe(statusBefore);

        process.stderr.write(
            `\n  [review-dual-voice:${mode}] ${Math.round(result.duration / 1000)}s ` +
            `$${result.costUsd.toFixed(3)} ${result.turnsUsed} turns ${result.exitReason}; ` +
            `shared=${promptPath}; transcript=${fx.logDir}\n`,
        );
    } finally {
        const authMtimeAfter = statSync(realAuthPath()).mtimeMs;
        fx.cleanup();
        rmSync(auth.root, {recursive: true, force: true});
        expect(authMtimeAfter, "Codex wrote through the temporary auth.json symlink")
            .toBe(authMtime);
    }
}

periodic("review dual voice (real Claude and Codex)", () => {
    test("pipeline mode gives both voices the diff plus the full plan and case", async () => {
        await runReview("pipeline");
    }, 700_000);

    test("standalone mode gives both voices the diff and no fabricated prerequisites", async () => {
        await runReview("standalone");
    }, 700_000);
});
