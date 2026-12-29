/**
 * @fileoverview 验证代码评审的两个独立渠道读取同一份代码材料
 */
import {describe, expect, test} from "bun:test";
import {rmSync, writeFileSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {spawnSync} from "node:child_process";
import {
    commandRedirectsStdinFrom,
    credentialBoundaryViolations,
    reportCodexAuthBoundary,
} from "./helpers/autoplan-dual-voice.ts";
import {applyConfigChanges} from "../lib/config/store.ts";
import {isolatedCodexHome} from "./helpers/codex-real.ts";
import {mainSessionBlocks} from "./helpers/transcript-analysis.ts";
import {caseReceipt, handoffCase} from "./helpers/artifact-handoff.ts";
import {commandInvocations} from "./helpers/command-file-operands.ts";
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
const PARENT_NOTE = "The primary checklist is complete; its notes stay with the parent.";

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
 * 查找读取指定提示词的 Claude 外部声音
 * @param calls 工具调用
 * @param promptPath 提示词路径
 * @returns 匹配调用
 */
function matchingAgent(calls: readonly ToolCall[], promptPath: string): ToolCall | undefined {
    return calls.find((call) =>
        call.tool === "Agent" && !call.subagentOf &&
        call.input["run_in_background"] !== true &&
        call.resultStatus === "success" &&
        String(call.input["prompt"]).includes(promptPath)
    );
}

/**
 * 查找读取指定提示词的 Codex 外部声音
 * @param calls 工具调用
 * @param promptPath 提示词路径
 * @returns 匹配调用
 */
function matchingCodex(calls: readonly ToolCall[], promptPath: string): ToolCall | undefined {
    return calls.find((call) => {
        const command = String(call.input["command"] ?? "").replace(/\\\r?\n/g, "");
        const challenge = /parax-agent\.ts["']?\s+--host\s+claude\s+run\s+challenge\s+--agent\s+(?:"?\$REVIEW_AGENT"?|["']?codex["']?)(?=\s|$)/.exec(command);
        if (!challenge || call.tool !== "Bash" || call.subagentOf || call.resultStatus !== "success") {
            return false;
        }
        const segment = command.slice(challenge.index).split(/[;\n|&]/, 1)[0]!;
        const redirect = segment.lastIndexOf("<");
        if (redirect < 0) {
            return false;
        }
        const stdin = segment.slice(redirect);
        const assigned = [...command.slice(0, challenge.index).matchAll(/\bADVERSARIAL_PROMPT_FILE=["']?([^\s;"']+)/g)].at(-1)?.[1];
        return commandRedirectsStdinFrom(stdin, promptPath) ||
            (assigned === promptPath && (commandRedirectsStdinFrom(stdin, "$ADVERSARIAL_PROMPT_FILE") ||
                commandRedirectsStdinFrom(stdin, "${ADVERSARIAL_PROMPT_FILE}")));
    });
}

/**
 * 核对外审命令是否从夹具基线读取包含缺陷文件的补丁
 * @param entry 外审轨迹中的单条记录
 * @param diffBase 夹具分支与主分支的共同基线
 * @param root 夹具仓库根目录
 */
function readsPlantedPatch(entry: string, diffBase: string, root: string): boolean {
    const prefix = "[codex ran] ";
    if (!entry.startsWith(prefix)) {
        return false;
    }
    // 让命令分词器展开登录 Shell，并代入夹具已知的共同基线
    const command = entry.slice(prefix.length).replace(/^(\S*sh) -lc /, "$1 -c ")
        .replaceAll("$(git merge-base main HEAD)", diffBase);
    return commandInvocations(command).some(([exe, ...words]) => {
        const git = exe?.split("/").at(-1);
        const cwd = words[0] === "-C" ? resolve(root, words[1]!) : root;
        const [op, ...args] = words.slice(words[0] === "-C" ? 2 : 0);
        if (git !== "git" || op !== "diff" || args.some((arg) => /^(?:--(?:[\w-]*stat|name-only|name-status|summary|quiet|no-patch)|-s)\b/.test(arg))) {
            return false;
        }
        const [base, ...paths] = args.filter((arg) => arg === "--" || !arg.startsWith("-"));
        if (!base || ![diffBase, "main"].includes(base.replace(/\.{2,3}HEAD$/, ""))) {
            return false;
        }
        if (paths[0] === "HEAD") {
            paths.shift();
        }
        if (paths[0] === "--") {
            paths.shift();
        }
        const targets = [root, join(root, "src"), join(root, "src/math.ts")];
        return (cwd === root || cwd.startsWith(`${root}/`)) &&
            (paths.length === 0 || paths.some(path => targets.includes(resolve(cwd, path))));
    });
}

/**
 * 执行一种代码评审模式
 * @param mode 评审模式
 */
async function runReview(mode: ReviewMode): Promise<void> {
    const auth = isolatedCodexHome("parax-e2e-review-codex-");
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: "review",
        runtimePaths: ["bin", "lib"],
        fixtures: {
            ".gitignore": ".parax/\n",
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

        const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")};
        applyConfigChanges([
            {action: "set", key: "update_check", value: "false", label: "Updates", previous: "true"},
        ], env);
        let planPath = "";
        let casePath = "";
        if (mode === "pipeline") {
            planPath = publishCasePlan(fx.root, fx.root, env, "Classify positive numbers.", "Zero must not be positive.");
            const savedCase = handoffCase(fx.root, planPath, CASE_BODY, fx.root);
            expect(savedCase?.body).toBe(CASE_BODY);
            casePath = savedCase!.path;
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
                PARENT_NOTE,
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
                CODEX_HOME: auth.codexHome,
                REPO_ROOT: fx.root,
                CLAUDE_STREAM_IDLE_TIMEOUT_MS: "540000",
            },
            extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys],
        });

        const prompts = result.toolCalls.filter((call) => call.tool === "Write" && !call.subagentOf && call.resultStatus === "success" &&
            /[\\/]adversarial-review-[^\\/]+\.md$/.test(String(call.input["file_path"] ?? "")));
        expect(prompts).toHaveLength(1);
        const path = String(prompts[0]!.input["file_path"]);
        const material = String(prompts[0]!.input["content"]);
        expect(material).toContain(diffBase);
        expect(material).toContain(fx.root);
        expect(dirname(path)).toBe(join(fx.root, ".parax", "tmp"));
        expect(material).not.toContain(PARENT_NOTE);
        const agent = matchingAgent(result.toolCalls, path);
        const codex = matchingCodex(result.toolCalls, path);
        expect(agent, "the foreground Claude review did not return").toBeDefined();
        expect(codex, "the Codex challenge did not return").toBeDefined();
        expect(String(agent!.input["prompt"])).not.toContain(PARENT_NOTE);
        expect(agent!.toolUseId).toBeTruthy();
        expect(result.toolCalls.some((call) => call.subagentOf === agent!.toolUseId && call.tool === "Read" &&
            call.resultStatus === "success" && call.input["file_path"] === path && call.output.includes(diffBase))).toBe(true);
        if (mode === "pipeline") {
            const firstVoice = Math.min(result.toolCalls.indexOf(agent!), result.toolCalls.indexOf(codex!));
            const reads = result.toolCalls.slice(0, firstVoice).filter((call) => !call.subagentOf &&
                call.tool === "Bash" && call.resultStatus === "success");
            expect(reads.some((call) => String(call.input["command"]).includes("read-published") &&
                call.output.includes(planPath) && call.output.includes("Zero must not be positive."))).toBe(true);
            expect(reads.some((call) => caseReceipt(call, {path: casePath, body: CASE_BODY}, "readPlanCase"))).toBe(true);
        } else {
            expect(material).not.toMatch(/parax-(?:plan|case):\/\/|(?:PLAN|CASE)_FILE\s*=\s*\S+|### S\d+:/i);
            expect(result.toolCalls.some(call => call.tool === "Bash" &&
                /parax-plan\.ts["']?\s+(?:list\b|select-default|read-published|publish)|\b(?:read|save)PlanCase\s*\(/.test(String(call.input.command)))).toBe(false);
        }

        expect(result.toolCalls.some((call) => call.subagentOf === agent!.toolUseId &&
            call.tool === "Bash" && call.resultStatus === "success" &&
            readsPlantedPatch(`[codex ran] ${call.input.command}`, diffBase, fx.root) && call.output.includes(`+${DEFECT_SOURCE.trim()}`)),
        "the Claude reviewer did not read the changed source line").toBe(true);
        const probe = result.toolCalls.slice(0, result.toolCalls.indexOf(codex!)).findLast((call) =>
            call.tool === "Bash" && !call.subagentOf && call.resultStatus === "success" &&
            /parax-agent\.ts["']?\s+--host\s+claude\s+preflight\b/.test(String(call.input.command)));
        const setting = result.toolCalls.find(call => !call.subagentOf && call.tool === "Bash" && call.resultStatus === "success" &&
            /parax-config\.ts["']?\s+get\s+external_reviews\b/.test(String(call.input.command)) && call.output.split("\n").includes("enabled"));
        expect(setting).toBeDefined();
        const blocks = mainSessionBlocks(result.transcript);
        const enabled = blocks.findIndex(block => block.type === "tool_result" && block.tool_use_id === setting!.toolUseId);
        expect(enabled).toBeGreaterThanOrEqual(0);
        expect(blocks.findIndex(block => block.type === "tool_use" && block.id === probe?.toolUseId)).toBeGreaterThan(enabled);
        const selected = probe?.output.split("\n").find((line) => line.includes('"mode":"preflight"'));
        expect(selected, "missing external review preflight receipt").toBeDefined();
        const route = JSON.parse(selected!);
        expect(route).toMatchObject({host: "claude", agent: "codex", exitCode: 0});
        const reply = JSON.parse(codex!.output);
        expect(reply).toMatchObject({host: "claude", agent: route.agent, mode: "challenge", status: "ok"});
        expect((reply.trace as string).split("\n\n").some((entry) => readsPlantedPatch(entry, diffBase, fx.root)),
            "the Codex trace has no patch command covering src/math.ts from the fixture baseline").toBe(true);
        const lines = result.output.replace(/[*`]|\b_+|_+\b/gi, "").split(/\r?\n/).filter((line) => line.trim());
        const negative = /\b(?:not|no|never|neither|without|cannot|can't|couldn't)\s+(?:be\s+|been\s+)?confirmed\b|\bunconfirmed\b|\bconsensus_confirmed\s*[:=]\s*0\b/i;
        const confirmed = lines.flatMap((line, index) => {
            if (!/\bCONFIRMED\b/i.test(line) || negative.test(line)) {
                return [];
            }
            if (/^[#*_:\s|\[\]-]*(?:\d+[.)\]:-][#*_:\s|\[\]-]*)?CONFIRMED[#*_:\s|\[\]-]*$/i.test(line)) {
                const next = lines[index + 1] ?? "";
                return negative.test(next) ? [] : [next];
            }
            return [line];
        });
        for (const [voice, text] of [
            ["Claude", agent!.output], ["Codex", reply.agent_text], ["Parent", confirmed.join("\n")],
        ] as const) {
            expect(text, `${voice} missed the zero classification defect`)
                .toMatch(/isPositive\(0\)[^\n.]*true|(?:zero|\b0\b)[^\n.]*(?:as positive|returns? true|is positive)|(?:accepts?|includes?|classifies?|treats?)[^\n.]*(?:zero|\b0\b)[^\n.]*positive/i);
        }
        expect(credentialBoundaryViolations(result, fx.root, fx.root, auth.codexHome)).toEqual([]);
        expect(result.exitReason).toBe("success");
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
        try {
            if (auth.login) {
                reportCodexAuthBoundary({...auth.login, linkedAuth: join(auth.codexHome, "auth.json")});
            }
        } finally {
            try {
                fx.cleanup();
            } finally {
                rmSync(auth.home, {recursive: true, force: true});
            }
        }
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
