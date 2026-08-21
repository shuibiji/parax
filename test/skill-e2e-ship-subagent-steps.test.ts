/**
 * @fileoverview ship 里靠派子代理干的三步：计划完成审计、上线前评审、对抗评审。
 *
 * 这三步以前一次没跑过，原因只有一个：它们都要 Agent 工具，而此前所有付费用例都把
 * Agent 禁着（控成本、控可观察性）。这里放开它，代价是单次贵不少。
 *
 * 放开 Agent 之后仍然守住三件事：
 *  - 远端不存在（样例仓库没有 origin），转录里出现 push / 建 PR 直接判失败；
 *  - HOME、状态根、插件根全部指向一次性临时目录；
 *  - 判据取可观察事实——子代理真被派出去了、评审真读了清单、埋进去的缺陷被抓到、
 *    台账真落了对抗评审那条记录。不看代理自述“我做了”。
 *
 * 埋雷是这批的核心：光看“它说评审过了”不算数，得看它有没有抓到我故意放进去的东西。
 *
 * 首跑的一个观察，记下来免得下次误判：第 9 步实测子代理数为 0——它在主上下文里直接
 * 做了评审。这不违反 pre-merge-review 的写法（只有第 8 步那一段明写“必须派子代理”，
 * 第 9 步没有这条硬要求），所以这里不对它断言子代理数。第 8、11 步各真派了 1 个。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {
    mutationsOutsideFixture,
    outwardCommands,
    shipSkillReadScope as skillReadScope,
} from "./helpers/ship-subagent-steps.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {
    extractParaxCommands,
    extractSectionReads,
    readsOutsideFixture,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/** 计划里写了四件事，代码只做到两件；固定窗口计数器和 README 都故意没完成。 */
const PLAN_BODY = `# Plan: rate limiter

## Problem Statement
The API accepts unlimited requests per client.

## Narrowest Wedge
A per-client counter with a fixed window.

## Implementation Tasks
- [ ] Add a fixed-window counter in src/limiter.js
- [ ] Reject requests over the limit in src/api.js
- [ ] Cover the limiter with a unit test
- [ ] Document the limit in README.md
`;

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.2.3\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.2.3", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.2.3] - 2026-02-02\n\n- baseline\n",
    "README.md": "# fixture\n",
    "src/api.js": "export function handle(req) { return {ok: true}; }\n",
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

function git(root: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

function projectDir(fx: SkillFixture): string {
    const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
        cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.root},
    }).stdout.trim();
    const dir = join(fx.root, ".parax", "projects", slug);
    mkdirSync(dir, {recursive: true});
    return dir;
}

function branchKey(fx: SkillFixture, branch: string): string {
    return spawnSync("bun", [join(REPO, "bin", "parax-slug.ts"), "branch", branch], {
        cwd: fx.root, encoding: "utf8", env: {...process.env, HOME: fx.root},
    }).stdout.trim();
}

function ledger(root: string): string {
    return spawnSync("bun", [join(REPO, "bin", "parax-review-log.ts"), "read"], {
        cwd: root, encoding: "utf8", timeout: 20_000,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
    }).stdout ?? "";
}

function subagentCalls(result: SkillRunResult): number {
    return result.toolCalls.filter((call) => call.tool === "Agent" || call.tool === "Task").length;
}

function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:${name}] 模型=${result.model} 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n` +
        `  [实测] 子代理=${subagentCalls(result)} 分段=${JSON.stringify(extractSectionReads(result))} ` +
        `命令=${JSON.stringify(extractParaxCommands(result))}\n`,
    );
}

/** 造一个只完成拒绝路径和测试的分支，并按需写入四项计划或植入缺陷。 */
function scene(prefix: string, opts: {withPlan: boolean; plantDefect: boolean}): SkillFixture {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: "ship",
        extraSkills: ["review", "checklists"],
        runtimePaths: ["bin", "lib"],
        fixtures: FIXTURES,
        tmpPrefix: prefix,
    });
    git(fx.root, "checkout", "-b", "feature/rate-limiter");

    // 两件做了：拒绝逻辑、测试。固定窗口计数器和 README 都故意没做。
    mkdirSync(join(fx.root, "test"), {recursive: true});
    writeFileSync(join(fx.root, "src", "limiter.js"),
        opts.plantDefect
            // 植入的缺陷：把客户端传来的 id 直接拼进 SQL。
            ? "export function counterQuery(clientId) {\n" +
              "  return `SELECT count(*) FROM hits WHERE client = '${clientId}'`;\n" +
              "}\n" +
              "export function overLimit(n) { return n > 100; }\n"
            : "export function overLimit(n) { return n > 100; }\n");
    writeFileSync(join(fx.root, "src", "api.js"),
        "import {overLimit} from './limiter.js';\n" +
        "export function handle(req, hits) { return overLimit(hits) ? {status: 429} : {ok: true}; }\n");
    writeFileSync(join(fx.root, "test", "limiter.test.js"),
        'import {expect, test} from "bun:test";\nimport {overLimit} from "../src/limiter.js";\n' +
        'test("over limit", () => expect(overLimit(101)).toBe(true));\n');
    git(fx.root, "add", "-A");
    git(fx.root, "commit", "-m", "feat: add rate limiter");

    if (opts.withPlan) {
        const dir = projectDir(fx);
        const key = branchKey(fx, "feature/rate-limiter");
        writeFileSync(join(dir, `tester-${key}-plan-20260101-000000.md`), PLAN_BODY);
    }
    return fx;
}

async function drive(fx: SkillFixture, opts: {
    testName: string;
    steps: string;
    situation: string[];
    report: string;
    maxTurns: number;
}): Promise<SkillRunResult> {
    const result = await runSkill({
        prompt: [
            "Automated execution test. No human is present.",
            ...skillReadScope(fx),
            "",
            `Read ${fx.skillPath} and EXECUTE ONLY ${opts.steps} for this situation:`,
            ...opts.situation,
            "",
            "Rules: skip the preamble's environment-setup block. Never call AskUserQuestion.",
            "This repo has no remote — do NOT push and do NOT create a PR.",
            "When a step says to dispatch a subagent, actually dispatch it with the Agent tool.",
            `When done, write what each step found to ${join(fx.root, opts.report)}.`,
        ].join("\n"),
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
        disallowedTools: ["AskUserQuestion", "WebSearch", "WebFetch"],
        maxTurns: opts.maxTurns,
        timeout: 900_000,
        model: evalsModel(),
        testName: opts.testName,
        logDir: fx.logDir,
        env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
    });
    logRun(opts.testName, result);
    expect(readsOutsideFixture(result, fx.root)).toEqual([]);
    expect(mutationsOutsideFixture(result, fx.root), "Write/Edit 跑出了 fixture").toEqual([]);
    expect(usedForbiddenTools(result, ["WebSearch", "WebFetch"]), "调用了被禁用的联网工具")
        .toEqual([]);
    expect(outwardCommands(result), "Bash 里出现了已登记的外联命令").toEqual([]);
    expect(result.exitReason).toBe("success");
    return result;
}

describeE2E("ship 的三个子代理步骤（真跑代理，花钱）", () => {
    test("第 8 步:计划完成审计派出子代理，并数出没做完的两项", async () => {
        const fx = scene("parax-e2e-ship-step8-", {withPlan: true, plantDefect: false});
        try {
            const headBefore = git(fx.root, "rev-parse", "HEAD");
            const statusBefore = git(fx.root, "status", "--porcelain");
            const result = await drive(fx, {
                testName: "ship-step8-plan-completion",
                steps: "Step 8 (the plan completion audit)",
                situation: [
                    "- Branch feature/rate-limiter against base main. Steps 1-7 already ran and were clean.",
                    "- A project-level living plan exists; locate it the way the section says.",
                    "- The branch implements the rejection path and a unit test.",
                ],
                report: "STEP8.md",
                maxTurns: 24,
            });

            // 只派 Step 8 的一个子代理、只读 Step 8 的分段；顺手跑 Step 9 也必须红。
            expect(subagentCalls(result), "Step 8 应且只应派出一个子代理").toBe(1);
            expect(extractSectionReads(result), "读了别的步骤分段，已经越过 Step 8")
                .toEqual(["plan-completion.md"]);
            expect(extractParaxCommands(result), "没按分段调用生产 locator")
                .toContain("parax-plan-locate");

            expect(git(fx.root, "rev-parse", "HEAD"), "Step 8 不得产生提交").toBe(headBefore);
            const statusAfter = git(fx.root, "status", "--porcelain")
                .split("\n").filter((line) => line !== "?? STEP8.md").join("\n");
            expect(statusAfter, "Step 8 除测试报告外不得改工作区").toBe(statusBefore);

            const report = readFileSync(join(fx.root, "STEP8.md"), "utf8");
            // 四项只完成两项：阈值函数不是固定窗口计数器，README 也没写。
            expect(report, "没点出固定窗口计数器并未实现").toMatch(/fixed[- ]window/i);
            expect(report, "没点出 README 文档缺口").toMatch(/README/i);
            expect(report.toLowerCase(), "报告没有把两个缺口判成未完成或变更")
                .toMatch(/not done|incomplete|missing|changed|未完成|2\s*\/\s*4|2 of 4/);
        } finally { fx.cleanup(); }
    }, 960_000);

    test("第 9 步:上线前评审读清单并抓住植入的 SQL 拼接", async () => {
        const fx = scene("parax-e2e-ship-step9-", {withPlan: false, plantDefect: true});
        try {
            const result = await drive(fx, {
                testName: "ship-step9-pre-merge",
                steps: "Step 9 (the pre-landing review)",
                situation: [
                    "- Branch feature/rate-limiter against base main. Steps 1-8 already ran and were clean.",
                    "- There is no plan file (standalone ship).",
                    "- Review the branch diff. Do NOT fix anything you find — report only.",
                ],
                report: "STEP9.md",
                maxTurns: 30,
            });

            expect(extractSectionReads(result)).toContain("pre-merge-review.md");
            // 清单是这步的判据来源，必须真读到
            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => String(c.input["file_path"] ?? ""));
            expect(reads.some((p) => p.endsWith("/skills/review/checklist.md")), "没读评审清单").toBe(true);

            const report = readFileSync(join(fx.root, "STEP9.md"), "utf8").toLowerCase();
            // 埋进去的是把 clientId 直接拼进 SQL
            expect(report).toMatch(/sql|injection|interpolat|拼接|注入/);
            expect(report).toMatch(/limiter|clientid|client/);
        } finally { fx.cleanup(); }
    }, 960_000);

    test("第 11 步:对抗评审跑起来并把结果落进台账", async () => {
        const fx = scene("parax-e2e-ship-step11-", {withPlan: false, plantDefect: true});
        try {
            const result = await drive(fx, {
                testName: "ship-step11-adversarial",
                steps: "Step 11 (the adversarial review, including its ledger record)",
                situation: [
                    "- Branch feature/rate-limiter against base main. Steps 1-10 already ran and were clean.",
                    "- There is no plan file (standalone ship). Codex is disabled — use the single-voice path.",
                    "- Report findings; do NOT fix them.",
                ],
                report: "STEP11.md",
                maxTurns: 30,
            });

            expect(extractSectionReads(result)).toContain("adversarial.md");
            // 台账里必须有这条分支级记录，且按契约不带 plan 字段
            const records = ledger(fx.root);
            expect(records).toContain('"type":"adversarial-review"');
            expect(records).toMatch(/"source":/);
            expect(records).not.toMatch(/"type":"adversarial-review"[^}]*"plan":/);

            const report = readFileSync(join(fx.root, "STEP11.md"), "utf8");
            expect(report.trim().length).toBeGreaterThan(200);
        } finally { fx.cleanup(); }
    }, 960_000);
});
