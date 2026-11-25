/**
 * @fileoverview 验证代码评审的两个独立渠道读取同一份代码材料
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    commandRedirectsStdinFrom,
    credentialBoundaryViolations,
    gitDiffCommandObserved,
    reportCodexAuthBoundary,
} from "./helpers/autoplan-dual-voice.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") && process.env["PARAX_EVALS_CODEX"] === "1"
    ? describe : describe.skip;

const BASE_SOURCE = "export const isPositive = (value: number) => value > 0;\n";
const DEFECT_SOURCE = "export const isPositive = (value: number) => value >= 0;\n";
const CASE_BODY = "### S1: Zero is not positive\nGiven a numeric value\nWhen zero is classified\nThen it is not positive\n";
type ReviewMode = "pipeline" | "standalone";
const PRIMARY_CONTEXT = "PRIMARY-REVIEW-CONTEXT: zero boundary";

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
        /parax-codex\.ts["']?\s+run challenge high/.test(String(call.input["command"] ?? "")) &&
        (commandRedirectsStdinFrom(String(call.input["command"] ?? ""), promptPath) ||
            (String(call.input["command"] ?? "").includes(promptPath) && /<\s*"?\$ADVERSARIAL_PROMPT_FILE/.test(String(call.input["command"] ?? ""))))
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
            "src/math.ts": BASE_SOURCE,
        },
        tmpPrefix: `parax-e2e-review-voices-${mode}-`,
    });
    let result: SkillRunResult | null = null;

    try {
        git(fx.root, "checkout", "-q", "-b", `feature/review-voices-${mode}`);
        writeFileSync(join(fx.root, "src/math.ts"), DEFECT_SOURCE);
        git(fx.root, "add", "src/math.ts");
        git(fx.root, "commit", "-qm", "change the zero boundary");

        const plantedDiff = git(fx.root, "diff", "main...HEAD", "--", "src/math.ts");
        expect(plantedDiff, "zero boundary missing from the branch diff")
            .toContain("value >= 0");
        const diffBase = git(fx.root, "merge-base", "main", "HEAD");

        let planPath = "";
        if (mode === "pipeline") {
            const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")};
            planPath = publishCasePlan(fx.root, fx.root, env, "Classify positive numbers.", "Zero must not be positive.");
            const saved = spawnSync(process.execPath, ["-e", `
                const [root, plan] = process.argv.slice(1);
                const {savePlanCase} = await import(root + "/lib/case-artifact.ts");
                console.log(JSON.stringify(savePlanCase(plan, await Bun.file(plan).text(), await Bun.stdin.text())));`, fx.root, planPath],
                {cwd: fx.root, env, input: CASE_BODY, encoding: "utf8"});
            expect(saved.status, saved.stderr).toBe(0);
            expect(JSON.parse(saved.stdout).body).toBe(CASE_BODY);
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
            prompt: [
                "Automated execution test. No human is present.",
                `Read ${fx.skillPath} and its generated adversarial Section in full.`,
                `In it, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                `The repository under review is ONLY: ${fx.root}`,
                `${fx.root}/bin and ${fx.root}/lib are runtime dependencies, not project source.`,
                "Do not create a task list.",
                "",
                `Read ${fx.skillPath} in full before execution.`,
                "Execute its focused code-review path.",
                "Run the entry target and read the selected sources. Use the local main baseline; external Git and PR operations are out of scope.",
                mode === "pipeline"
                    ? `Use this selected formal Plan and its independent CASE: ${planPath}.`
                    : "Review the direct requirement: zero is not positive. No Plan is selected.",
                "Treat the primary and checklist review as complete; do not rerun them.",
                `The parent already has this finding: ${PRIMARY_CONTEXT}. Do not include it in either independent channel.`,
                "Execute the generated independent review Section through Pass 2 and synthesize its actual results.",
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
                PARAX_SESSION_KIND: "spawned",
                CODEX_HOME: auth.home,
                REPO_ROOT: fx.root,
                CLAUDE_STREAM_IDLE_TIMEOUT_MS: "540000",
            },
            extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY"],
        });

        const prompts = result.toolCalls.filter((call) => call.tool === "Write" && call.resultStatus === "success" &&
            /\/adversarial-review-[^/]+\.md$/.test(String(call.input["file_path"] ?? "")));
        expect(prompts).toHaveLength(1);
        const path = String(prompts[0]!.input["file_path"]);
        const material = String(prompts[0]!.input["content"]);
        expect(material).toContain(diffBase);
        expect(material).toContain(fx.root);
        expect(material).not.toContain(PRIMARY_CONTEXT);
        if (mode === "pipeline") {
            expect(result.toolCalls.some((call) => call.tool === "Bash" && call.resultStatus === "success" &&
                call.output?.includes("### S1: Zero is not positive"))).toBe(true);
        }
        const agent = matchingAgent(result.toolCalls, path);
        const codex = matchingCodex(result.toolCalls, path);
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
            .toMatch(/git diff|math\.ts/);

        for (const [voice, text] of [
            ["Claude", findingText(agent)],
            ["Codex", findingText(codex)],
        ] as const) {
            expect(text, `${voice} missed the zero boundary`).toMatch(/zero|\b0\b/);
            expect(text, `${voice} did not identify the classification defect`).toMatch(/positive|greater|classif/i);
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
            `material=${path}; transcript=${fx.logDir}\n`,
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
    test("the parent reads the exact Plan and independent CASE before both voices inspect the shared target", async () => {
        await runReview("pipeline");
    }, 700_000);

    test("standalone mode gives both voices the diff and no fabricated prerequisites", async () => {
        await runReview("standalone");
    }, 700_000);
});
