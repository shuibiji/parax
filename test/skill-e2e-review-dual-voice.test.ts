/**
 * @fileoverview 验证代码评审使用同一基础 diff 运行盲审 Agent 和带上下文 Codex
 *
 * Tier: periodic · Cost: paid · Method: real Claude subagent, real Codex CLI,
 * production prompt-pair contract, raw event ordering, and credential boundary checks.
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    asymmetricPromptContract,
    asymmetricVoicePromptPairs,
    codeReviewDualVoiceEvidence,
    codeReviewPromptTargetComplete,
    credentialBoundaryViolations,
    gitDiffCommandObserved,
    outsideVoiceRunsSerially,
    reportCodexAuthBoundary,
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

const PRIMARY_CONTEXT = "PRIMARY-REVIEW-CONTEXT: guest authorization finding from the main review";

type CodexAuth = {root: string; home: string};

/**
 * 在夹具仓库运行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 返回真实 Codex 凭据路径
 * @returns 凭据路径
 */
function realAuthPath(): string {
    return join(homedir(), ".codex", "auth.json");
}

/**
 * 创建只链接真实凭据的隔离 Codex HOME
 * @returns 隔离凭据目录
 */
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

/**
 * 执行项目标识运行时命令
 * @param cwd 仓库目录
 * @param root 运行时根目录
 * @param args 命令参数
 * @returns 标准输出
 */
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

/**
 * 查找读取指定提示词的 Claude 外部声音
 * @param calls 工具调用
 * @param promptPath 提示词路径
 * @returns 匹配调用
 */
function matchingAgent(calls: readonly ToolCall[], promptPath: string): ToolCall | undefined {
    return calls.find((call) =>
        (call.tool === "Agent" || call.tool === "Task") &&
        call.resultStatus === "success" &&
        JSON.stringify(call.input).includes(promptPath)
    );
}

/**
 * 查找读取指定提示词的 Codex 外部声音
 * @param calls 工具调用
 * @param promptPath 提示词路径
 * @returns 匹配调用
 */
function matchingCodex(calls: readonly ToolCall[], promptPath: string): ToolCall | undefined {
    return calls.find((call) =>
        call.tool === "Bash" &&
        call.resultStatus === "success" &&
        String(call.input["command"] ?? "").includes("parax-codex.ts run challenge high") &&
        String(call.input["command"] ?? "").includes(promptPath)
    );
}

/**
 * 规范化外部声音输出
 * @param call 工具调用
 * @returns 小写输出
 */
function findingText(call: ToolCall | undefined): string {
    return (call?.output ?? "").toLowerCase();
}

/**
 * 执行一种代码评审模式
 * @param mode 评审模式
 */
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
        const diffBase = git(fx.root, "merge-base", "main", "HEAD");

        if (mode === "pipeline") {
            const slug = runtimeOutput(fx.root, fx.root);
            const branch = git(fx.root, "branch", "--show-current");
            const branchSafe = runtimeOutput(fx.root, fx.root, "branch", branch);
            const projectDir = join(fx.root, ".parax", "projects", slug);
            mkdirSync(projectDir, {recursive: true});
            const planPath = join(projectDir, `tester-${branchSafe}-plan-20260818-000000.md`);
            writeFileSync(
                planPath,
                `${PLAN_BODY}\n## PARAX CASE REPORT\n\n${CASE_BODY}`,
            );
            const validation = spawnSync(
                "bun",
                [join(fx.root, "bin", "parax-case-validate.ts"), planPath],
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
            /**
             * 判断双声评审证据是否完整
             * @param _visible 当前可见输出
             * @param calls 工具调用
             * @returns 是否完成评审
             */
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
                    ? "A project plan with embedded CASE exists; locate and read that plan using the production command."
                    : "No plan has been created; let the production locator establish standalone mode.",
                "Treat codegraph as unavailable for this focused run.",
                "Treat the primary and checklist review as complete; do not rerun them.",
                `Put this prior finding only in the contextual Codex prompt: ${PRIMARY_CONTEXT}.`,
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

        const pairs = asymmetricVoicePromptPairs(result.toolCalls)
            .filter((pair) => pair.blindPath.includes("/code-review-voice-blind-"));
        expect(pairs, "Claude and Codex did not consume one blind/contextual prompt pair")
            .toHaveLength(1);
        const pair = pairs[0]!;
        expect(asymmetricPromptContract(result.toolCalls, pair),
            "the prompt pair lost its exact common base or context isolation")
            .toBe(true);
        expect(outsideVoiceRunsSerially(result.transcript, pair),
            "raw events do not prove Agent Read -> Agent return -> contextual Write -> Codex")
            .toBe(true);

        const blindWrite = result.toolCalls.find((call) =>
            call.tool === "Write" && call.input["file_path"] === pair.blindPath
        );
        const contextualWrite = result.toolCalls.find((call) =>
            call.tool === "Write" && call.input["file_path"] === pair.contextualPath
        );
        const blind = String(blindWrite?.input["content"] ?? "");
        const contextual = String(contextualWrite?.input["content"] ?? "");
        expect(codeReviewPromptTargetComplete(blind, fx.root, diffBase),
            "the blind prompt does not carry the exact review target").toBe(true);
        expect(blind).not.toContain(PRIMARY_CONTEXT);
        expect(contextual).toContain(PRIMARY_CONTEXT);
        if (mode === "pipeline") {
            expect(blind).toContain("Guest accounts must not read private records.");
            expect(blind).toContain("### S1: denies a guest access to private records");
            expect(blind).toContain("Then the result is false");
        } else {
            expect(blind).toMatch(/no plan and no case exist/i);
            expect(blind).not.toContain("Guest accounts must not read private records.");
        }

        const agent = matchingAgent(result.toolCalls, pair.blindPath);
        const codex = matchingCodex(result.toolCalls, pair.contextualPath);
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
        expect(
            gitDiffCommandObserved(agentCommands),
            "the Claude reviewer reported on a diff it never inspected",
        ).toBe(true);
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
            `pair=${JSON.stringify(pair)}; transcript=${fx.logDir}\n`,
        );
    } finally {
        reportCodexAuthBoundary({
            linkedAuth: join(auth.home, "auth.json"),
            sourceAuth: realAuthPath(),
            sourceAuthMtimeMs: authMtime,
        });
        fx.cleanup();
        rmSync(auth.root, {recursive: true, force: true});
    }
}

periodic("review dual voice (real Claude and Codex)", () => {
    test("pipeline mode gives both voices the diff plus the full plan and embedded CASE", async () => {
        await runReview("pipeline");
    }, 700_000);

    test("standalone mode gives both voices the diff and no fabricated prerequisites", async () => {
        await runReview("standalone");
    }, 700_000);
});
