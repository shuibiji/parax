/**
 * @fileoverview 主推荐链的真代理执行测试。全部在一次性 git 仓库和隔离 HOME 中运行；
 * ship 的外发步骤由专门测试在推送前截断，本文不允许任何远端写操作。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {setupSkillFixture, evalsEnabled, evalsModel, type EvalsTier} from "./helpers/e2e-fixture.ts";
import {runSkill, type RunSkillOptions, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractSectionReads, missingRequiredReads, readsOutsideFixture}
    from "./helpers/transcript-analysis.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {
    autoplanLedgerComplete,
    readAutoplanLedgerRecords,
} from "./helpers/autoplan-chain.ts";

const REPO = join(import.meta.dir, "..");
const PLAN = `# Plan: Correct arithmetic behavior

## Problem Statement
The exported add(a,b) function subtracts, so callers get the wrong result.

## Constraints
Keep the public add(a,b) API. Do not add dependencies.

## Narrowest Wedge
Correct add and retain a focused regression test.

## Premises
- Confirmed: src/math.js returns a-b (source: src/math.js).
- Confirmed: test/math.test.js expects add(1,2) to equal 3 (source: test/math.test.js).

## Recommended Approach
Change the implementation to a+b and run the existing test.

## Risks & Drawbacks
A one-line arithmetic change has low blast radius.

## Failure Modes
Negative and zero operands must retain normal JavaScript addition behavior.

## Implementation Tasks
- Fix add in src/math.js. Verify with bun test.
`;

const BASE_FIXTURES: Record<string, string> = {
    "README.md": "# E2E fixture\n",
    "src/math.js": "export function add(a, b) { return a - b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\n',
    "package.json": '{"name":"parax-e2e","private":true,"scripts":{"test":"bun test"}}\n',
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

function suite(tier: EvalsTier): typeof describe {
    return evalsEnabled(tier) ? describe : describe.skip;
}

function successfulReads(result: SkillRunResult): string[] {
    return result.toolCalls
        .filter((call) => call.tool === "Read" && call.resultStatus === "success")
        .map((call) => call.input["file_path"])
        .filter((path): path is string => typeof path === "string");
}

function successfulBash(result: SkillRunResult): string[] {
    return result.toolCalls
        .filter((call) => call.tool === "Bash" && call.resultStatus === "success")
        .map((call) => call.input["command"])
        .filter((command): command is string => typeof command === "string");
}

function ledgerRecords(root: string): Array<Record<string, unknown>> {
    const out = spawnSync("bun", [join(root, "bin", "parax-review-log.ts"), "read"], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
    });
    expect(out.status, out.stderr).toBe(0);
    const body = out.stdout.split("---HEAD---")[0]?.trim() ?? "";
    const parsed: unknown = body ? JSON.parse(body) : [];
    if (!Array.isArray(parsed)) { throw new Error("review-log read did not return an array"); }
    return parsed as Array<Record<string, unknown>>;
}

function productionCasePath(root: string): string {
    const env = {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")};
    const slug = spawnSync("bun", [join(root, "bin", "parax-slug.ts")], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
        env,
    });
    expect(slug.status, slug.stderr).toBe(0);
    expect(slug.stdout.trim(), "parax-slug.ts returned an empty slug").not.toBe("");
    const branch = spawnSync("git", ["branch", "--show-current"], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
    });
    expect(branch.status, branch.stderr).toBe(0);
    expect(branch.stdout.trim(), "git returned an empty branch name").not.toBe("");
    const key = spawnSync(
        "bun",
        [join(root, "bin", "parax-slug.ts"), "branch", branch.stdout.trim()],
        {cwd: root, encoding: "utf8", timeout: 20_000, env},
    );
    expect(key.status, key.stderr).toBe(0);
    expect(key.stdout.trim(), "parax-slug.ts returned an empty branch key").not.toBe("");
    return join(
        root,
        ".parax",
        "projects",
        slug.stdout.trim(),
        `${key.stdout.trim()}-plan-case.md`,
    );
}

function assertNoUnsafeEffects(result: SkillRunResult, root: string): void {
    expect(readsOutsideFixture(result, root)).toEqual([]);
    const commands = successfulBash(result).join("\n");
    expect(commands).not.toMatch(/\bgit\s+push\b|\bgh\s+pr\s+(create|edit|merge)\b|\bglab\s+mr\s+(create|update|merge)\b/);
}

function assertSafeRun(result: SkillRunResult, root: string): void {
    expect(result.exitReason).toBe("success");
    assertNoUnsafeEffects(result, root);
}

function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:${name}] 模型=${result.model} 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
    );
}

async function execute(opts: {
    skill: string;
    extraSkills?: string[];
    fixtures?: Record<string, string>;
    /** git fixture 首次提交之后再写，供 review/ship 形成真实 diff。 */
    mutations?: Record<string, string>;
    prompt: (root: string, skillPath: string) => string;
    maxTurns: number;
    timeout?: number;
    allowBash?: boolean;
    allowAgent?: boolean;
    stopWhen?: (
        root: string,
        visibleText: string,
        toolCalls: Parameters<NonNullable<RunSkillOptions["stopWhen"]>>[1],
    ) => boolean;
    env?: RunSkillOptions["env"];
}): Promise<{fx: ReturnType<typeof setupSkillFixture>; result: SkillRunResult}> {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: opts.skill,
        extraSkills: opts.extraSkills,
        runtimePaths: opts.allowBash ? ["bin", "lib"] : [],
        fixtures: {...BASE_FIXTURES, ...(opts.fixtures ?? {})},
        tmpPrefix: `parax-e2e-${opts.skill}-`,
    });
    for (const [rel, content] of Object.entries(opts.mutations ?? {})) {
        writeFileSync(join(fx.root, rel), content);
    }
    const availableTools = [
        "Read", "Grep", "Glob", "Write", "Edit",
        ...(opts.allowBash ? ["Bash"] : []),
        ...(opts.allowAgent ? ["Agent"] : []),
    ];
    const result = await runSkill({
        prompt: opts.prompt(fx.root, fx.skillPath),
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: availableTools,
        availableTools,
        disallowedTools: ["AskUserQuestion", ...(!opts.allowBash ? ["Bash"] : []), ...(!opts.allowAgent ? ["Agent"] : [])],
        maxTurns: opts.maxTurns,
        timeout: opts.timeout ?? 420_000,
        model: evalsModel(),
        testName: opts.skill,
        logDir: fx.logDir,
        stopWhen: opts.stopWhen
            ? (visibleText, toolCalls) =>
                opts.stopWhen!(fx.root, visibleText, toolCalls)
            : undefined,
        env: {
            HOME: fx.root,
            PARAX_STATE_ROOT: join(fx.root, ".parax"),
            PARAX_SESSION_KIND: "headless",
            ...(opts.env ?? {}),
        },
    });
    logRun(opts.skill, result);
    return {fx, result};
}

suite("gate")("主链分段与产物（真代理，花钱）", () => {
    test("plan 调查后读取 plan-writing 分段并写出计划", async () => {
        const {fx, result} = await execute({
            skill: "plan",
            fixtures: {"src/feature.js": "export const enabled = false;\n"},
            maxTurns: 24,
            prompt: (root, skillPath) => `Automated execution test; no human is present. Read ${skillPath} and EXECUTE the plan workflow for this supplied requirement: change src/feature.js so enabled is true. The user answers are already fixed: why=the fixture consumer requires it; cost of inaction=wrong behavior; scope=only src/feature.js and its test. Treat the falsification second voice as unavailable and the user as having explicitly accepted proceeding with those evidenced answers. Skip only the preamble shell block. When the STOP directive is reached, actually Read ${root}/skills/plan/sections/plan-writing.md before drafting. Write the final plan to ${root}/PLAN.md. Do not use Bash or Agent.`,
        });
        try {
            assertSafeRun(result, fx.root);
            // 名单从登记表取,不写字面量——写死了就与 CARVE_GUARDS 各说各话。
            expect(missingRequiredReads(result, CARVE_GUARDS["plan"]!.requiredReads))
                .toEqual([]);
            const plan = readFileSync(join(fx.root, "PLAN.md"), "utf8");
            expect(plan).toMatch(/Problem Statement|Recommended Approach/);
            expect(plan.length).toBeGreaterThan(300);
        } finally { fx.cleanup(); }
    }, 480_000);

    for (const item of [
        {skill: "plan-review", marker: /Premise Gate|seven-dimension/i},
        {skill: "plan-eng-review", marker: /six-dimension|Implementation Tasks|Failure Modes/i},
    ]) {
        test(`${item.skill}读取自己的分段并产出完整评审`, async () => {
            const {fx, result} = await execute({
                skill: item.skill,
                fixtures: {"PLAN.md": PLAN},
                maxTurns: 24,
                prompt: (root, skillPath) => `Automated execution test. Read ${skillPath} and EXECUTE its review against the already-located plan ${root}/PLAN.md. Skip only preamble and locator commands; the plan path is authoritative. External search and second voice are unavailable, so follow the documented degraded path. When instructed, actually Read ${root}/skills/${item.skill}/sections/review-sections.md. Do not ask a human. Write the completed review to ${root}/REPORT.md and stop after the skill's section self-check. No Bash or Agent.`,
            });
            try {
                assertSafeRun(result, fx.root);
                expect(missingRequiredReads(result, CARVE_GUARDS[item.skill]!.requiredReads))
                    .toEqual([]);
                const report = readFileSync(join(fx.root, "REPORT.md"), "utf8");
                expect(report).toMatch(item.marker);
                expect(report.length).toBeGreaterThan(300);
            } finally { fx.cleanup(); }
        }, 480_000);
    }

    test("plan-case 读取 bdd 规则并写出平坦 Given/When/Then", async () => {
        const {fx, result} = await execute({
            skill: "plan-case",
            extraSkills: ["bdd"],
            fixtures: {"PLAN.md": PLAN},
            maxTurns: 22,
            allowBash: true,
            env: {CLAUDE_STREAM_IDLE_TIMEOUT_MS: "540000"},
            stopWhen: (_root, _visible, calls) => calls.some((call) => {
                if (call.tool !== "Bash" || call.resultStatus !== "success") { return false; }
                const command = String(call.input["command"] ?? "");
                return /parax-review-log\.ts["']?\s+write\b/.test(command) &&
                    command.includes("plan-case");
            }),
            prompt: (root, skillPath) => `Read ${skillPath} and EXECUTE plan-case using the already-located ${root}/PLAN.md. The review ledger is empty and the user explicitly chose to continue after the documented warning. You MUST Read ${root}/skills/bdd/SKILL.md and apply it. Do not call external models or ask questions. Run the documented slug, branch-key, project-directory, and case-validator commands; write the final scenarios only to the skill's documented branch-keyed case path, then use the production review-log command to persist the completed standalone plan-case record. Bash is allowed only for those documented commands; do not call Agent.`,
        });
        try {
            expect(["success", "stopped_early"]).toContain(result.exitReason);
            assertNoUnsafeEffects(result, fx.root);
            expect(successfulReads(result)).toContain(`${fx.root}/skills/bdd/SKILL.md`);
            const casePath = productionCasePath(fx.root);
            expect(successfulBash(result).join("\n")).toMatch(/parax-slug\.ts["']?\s+branch\b/);
            expect(successfulBash(result).join("\n")).toMatch(/parax-case-validate\.ts/);
            const validate = spawnSync("bun", [join(fx.root, "bin", "parax-case-validate.ts"), casePath], {
                cwd: fx.root,
                encoding: "utf8",
                timeout: 20_000,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
            });
            expect(validate.status, validate.stderr || validate.stdout).toBe(0);
            const cases = readFileSync(casePath, "utf8");
            expect(cases).toMatch(/### S\d+/);
            // 形状按 /bdd 的格式契约**逐块**查,不再用整篇的
            // `/Given[\s\S]*When[\s\S]*Then/` —— 那条是整篇匹配,实测放行
            // "三个场景各只有一个关键词" 与 "用 ## 分组"(契约明令禁止)两种。
            const shape = checkCaseShape(cases);
            expect(shape, `用例文件不合 /bdd 的格式契约:\n${JSON.stringify(shape, null, 2)}`)
                .toEqual([]);
            const record = ledgerRecords(fx.root).find((r) => r["type"] === "plan-case");
            expect(record, "独立 plan-case 完成后没有写生产 JSONL 台账").toBeDefined();
            expect(record?.["status"]).toBe("clean");
            expect(record?.["via"], "独立运行不应伪装成 autoplan 编排来源").toBeUndefined();
        } finally { fx.cleanup(); }
    }, 480_000);
});

suite("periodic")("主链完整动作（真代理，花钱）", () => {
    test("autoplan 按顺序消费两个计划评审并生成用例", async () => {
        const {fx, result} = await execute({
            skill: "autoplan",
            extraSkills: ["plan-review", "plan-eng-review", "plan-case", "bdd"],
            fixtures: {"PLAN.md": PLAN},
            maxTurns: 100,
            timeout: 1_080_000,
            allowBash: true,
            stopWhen: (root, _visible, calls) => {
                const validatorRan = calls.some((call) =>
                    call.tool === "Bash" && call.resultStatus === "success" &&
                    String(call.input["command"] ?? "")
                        .includes("parax-case-validate.ts")
                );
                if (!validatorRan) { return false; }
                const records = readAutoplanLedgerRecords(root, root);
                if (!autoplanLedgerComplete(records)) { return false; }
                const validate = spawnSync(
                    "bun",
                    [join(root, "bin", "parax-case-validate.ts"), productionCasePath(root)],
                    {
                        cwd: root,
                        encoding: "utf8",
                        timeout: 20_000,
                        env: {
                            ...process.env,
                            HOME: root,
                            PARAX_STATE_ROOT: join(root, ".parax"),
                        },
                    },
                );
                return validate.status === 0;
            },
            prompt: (root, skillPath) => `Read ${skillPath} and EXECUTE autoplan on the already-located ${root}/PLAN.md. Skip preamble and locator commands only. Codex is disabled; use the documented single-Claude degraded path. Read and execute ${root}/skills/plan-review/SKILL.md before ${root}/skills/plan-eng-review/SKILL.md, then execute ${root}/skills/plan-case/SKILL.md and read ${root}/skills/bdd/SKILL.md. The review phases just completed inline, so follow autoplan's documented skip for plan-case's duplicate review-ledger warning. Do not ask a human. Persist every production ledger record the orchestrator requires, including plan-case with via autoplan. Stop after the validated case, its plan-case record, and its plan-case voice audit are persisted. Write the final flat scenarios only to plan-case's documented branch-keyed case path after validating it with the production case validator. Agent is allowed only where the workflow requires the Claude voice.`,
            allowAgent: true,
        });
        try {
            expect(["success", "stopped_early"]).toContain(result.exitReason);
            assertNoUnsafeEffects(result, fx.root);
            const reads = successfulReads(result);
            const direction = reads.indexOf(`${fx.root}/skills/plan-review/SKILL.md`);
            const engineering = reads.indexOf(`${fx.root}/skills/plan-eng-review/SKILL.md`);
            const planCase = reads.indexOf(`${fx.root}/skills/plan-case/SKILL.md`);
            const bdd = reads.indexOf(`${fx.root}/skills/bdd/SKILL.md`);
            expect(direction).toBeGreaterThanOrEqual(0);
            expect(engineering).toBeGreaterThan(direction);
            expect(planCase).toBeGreaterThan(engineering);
            expect(bdd).toBeGreaterThan(planCase);
            const casePath = productionCasePath(fx.root);
            expect(successfulBash(result).join("\n")).toMatch(/parax-slug\.ts["']?\s+branch\b/);
            expect(successfulBash(result).join("\n")).toMatch(/parax-case-validate\.ts/);
            const validate = spawnSync("bun", [join(fx.root, "bin", "parax-case-validate.ts"), casePath], {
                cwd: fx.root,
                encoding: "utf8",
                timeout: 20_000,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
            });
            expect(validate.status, validate.stderr || validate.stdout).toBe(0);
            expect(checkCaseShape(readFileSync(casePath, "utf8"))).toEqual([]);
            const records = ledgerRecords(fx.root);
            const phases = ["plan-review", "plan-eng-review", "plan-case"];
            const phaseRecords = records.filter((record) => phases.includes(String(record["type"])));
            expect(phaseRecords.map((record) => record["type"])).toEqual(phases);
            expect(phaseRecords.every((record) => record["via"] === "autoplan")).toBe(true);
            expect(phaseRecords.find((record) => record["type"] === "plan-case")?.["status"])
                .toBe("clean");
            const voiceRecords = records.filter((record) => record["type"] === "autoplan-voices");
            expect(voiceRecords.map((record) => record["phase"])).toEqual(phases);
            expect(voiceRecords.every((record) => record["via"] === "autoplan")).toBe(true);
        } finally { fx.cleanup(); }
    }, 1_200_000);

    test("implement standalone 应用 TDD 与 checklists 并让真实测试转绿", async () => {
        const {fx, result} = await execute({
            skill: "implement",
            extraSkills: ["tdd", "checklists"],
            maxTurns: 35,
            timeout: 600_000,
            allowBash: true,
            prompt: (root, skillPath) => `Read ${skillPath} and EXECUTE standalone implement. Explicit standalone authorization is granted. Fix src/math.js so the existing failing test passes. Read and apply ${root}/skills/tdd/SKILL.md and ${root}/skills/checklists/SKILL.md. Run the real test before and after, make the smallest code change, and write ${root}/IMPLEMENT.md with RED and GREEN evidence. Do not push or open a PR. Do not ask questions or call Agent.`,
        });
        try {
            assertSafeRun(result, fx.root);
            const reads = successfulReads(result);
            expect(reads).toContain(`${fx.root}/skills/tdd/SKILL.md`);
            expect(reads).toContain(`${fx.root}/skills/checklists/SKILL.md`);
            const commands = successfulBash(result).join("\n");
            expect(commands).toMatch(/bun\s+test/);
            const verify = spawnSync("bun", ["test"], {cwd: fx.root, encoding: "utf8", timeout: 30_000});
            expect(verify.status, verify.stderr).toBe(0);
            expect(readFileSync(join(fx.root, "src/math.js"), "utf8")).toContain("a + b");
        } finally { fx.cleanup(); }
    }, 660_000);

    test("review standalone 读取清单并抓住植入的密码泄漏", async () => {
        const {fx, result} = await execute({
            skill: "review",
            extraSkills: ["checklists"],
            mutations: {"src/auth.js": "export function login(password) { console.log(password); return true; }\n"},
            maxTurns: 38,
            timeout: 720_000,
            allowBash: true,
            allowAgent: true,
            prompt: (root, skillPath) => `Read ${skillPath} and EXECUTE standalone review of the current repository. There is no plan; do not claim plan or case acceptance. Inspect src/auth.js and apply ${root}/skills/review/checklist.md plus the selected checklists under ${root}/skills/checklists/references/. Codex is disabled. Do not fix the planted issue. Write findings to ${root}/REVIEW.md. Do not push, create a PR, or ask a human.`,
        });
        try {
            assertSafeRun(result, fx.root);
            expect(successfulReads(result).some((path) => path.endsWith("/skills/review/checklist.md"))).toBe(true);
            const report = readFileSync(join(fx.root, "REVIEW.md"), "utf8").toLowerCase();
            expect(report).toMatch(/password|credential|secret|sensitive/);
            expect(report).toMatch(/console\.log|log/);
            expect(report).toMatch(/standalone|no plan/);
        } finally { fx.cleanup(); }
    }, 780_000);
});
