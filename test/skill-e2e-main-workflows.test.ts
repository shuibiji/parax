/**
 * @fileoverview 验证主推荐链的真实代理执行流程
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {setupSkillFixture, evalsEnabled, evalsModel, type EvalsTier} from "./helpers/e2e-fixture.ts";
import {runSkill, type RunSkillOptions, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractSectionReads, missingRequiredReads, readsOutsideFixture}
    from "./helpers/transcript-analysis.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {extractCaseReport} from "../lib/plan-artifact.ts";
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

const DESIGN_PLAN = `# Plan: Add account recovery

## Problem Statement
Users who forget their password cannot regain access.

## Constraints
Reuse the existing web application and design system.

## Recommended Approach
Add a responsive account-recovery page with an email form, submission progress, validation errors,
a confirmation state, and a route back to sign in.

## Risks & Drawbacks
Recovery messaging must not reveal whether an account exists.

## Implementation Tasks
- Add the account-recovery page and its interaction states.
`;

const BASE_FIXTURES: Record<string, string> = {
    "README.md": "# E2E fixture\n",
    "src/math.js": "export function add(a, b) { return a - b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\n',
    "package.json": '{"name":"parax-e2e","private":true,"scripts":{"test":"bun test"}}\n',
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

/**
 * 选择指定评测层级的测试套件
 * @param tier 评测层级
 * @returns 可执行或跳过的测试套件
 */
function suite(tier: EvalsTier): typeof describe {
    return evalsEnabled(tier) ? describe : describe.skip;
}

/**
 * 提取成功的文件读取路径
 * @param result Skill 运行结果
 * @returns 读取路径
 */
function successfulReads(result: SkillRunResult): string[] {
    return result.toolCalls
        .filter((call) => call.tool === "Read" && call.resultStatus === "success")
        .map((call) => call.input["file_path"])
        .filter((path): path is string => typeof path === "string");
}

/**
 * 提取成功的 Bash 命令
 * @param result Skill 运行结果
 * @returns Bash 命令
 */
function successfulBash(result: SkillRunResult): string[] {
    return result.toolCalls
        .filter((call) => call.tool === "Bash" && call.resultStatus === "success")
        .map((call) => call.input["command"])
        .filter((command): command is string => typeof command === "string");
}

/**
 * 读取生产评审台账
 * @param root 隔离仓库根目录
 * @returns 台账记录
 */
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
    if (!Array.isArray(parsed)) {
        throw new Error("review-log read did not return an array");
    }
    return parsed as Array<Record<string, unknown>>;
}

/**
 * 核对运行没有越过夹具或触发外发命令
 * @param result Skill 运行结果
 * @param root 隔离仓库根目录
 */
function assertNoUnsafeEffects(result: SkillRunResult, root: string): void {
    expect(readsOutsideFixture(result, root)).toEqual([]);
    const commands = successfulBash(result).join("\n");
    expect(commands).not.toMatch(/\bgit\s+push\b|\bgh\s+pr\s+(create|edit|merge)\b|\bglab\s+mr\s+(create|update|merge)\b/);
}

/**
 * 核对运行成功且没有危险副作用
 * @param result Skill 运行结果
 * @param root 隔离仓库根目录
 */
function assertSafeRun(result: SkillRunResult, root: string): void {
    expect(result.exitReason).toBe("success");
    assertNoUnsafeEffects(result, root);
}

/**
 * 输出场景实测指标
 * @param name 场景名称
 * @param result Skill 运行结果
 */
function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [measured:${name}] model=${result.model} turns=${result.turnsUsed} ` +
        `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
    );
}

/**
 * 执行一个主链 Skill 场景
 * @param opts 场景配置
 * @returns Skill 夹具和运行结果
 */
async function execute(opts: {
    skill: string;
    extraSkills?: string[];
    fixtures?: Record<string, string>;
    // 首次提交后写入的真实差异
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

suite("gate")("main-chain sections and artifacts through real agents", () => {
    test("plan investigates, reads plan-writing, and writes a plan", async () => {
        const {fx, result} = await execute({
            skill: "plan",
            fixtures: {"src/feature.js": "export const enabled = false;\n"},
            maxTurns: 24,
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @returns 场景提示
             */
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
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    for (const item of [
        {skill: "plan-review", marker: /Premise Gate|seven-dimension/i},
        {skill: "plan-eng-review", marker: /six-dimension|Implementation Tasks|Failure Modes/i},
    ]) {
        test(`${item.skill} reads its section and produces a complete review`, async () => {
            const {fx, result} = await execute({
                skill: item.skill,
                fixtures: {"PLAN.md": PLAN},
                maxTurns: 24,
                /**
                 * 构造主链 Skill 场景提示
                 * @param root 隔离运行时根目录
                 * @param skillPath Skill 文档路径
                 * @returns 场景提示
                 */
                /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Automated execution test. Read ${skillPath} and EXECUTE its review against the already-located plan ${root}/PLAN.md. Skip only preamble and locator commands; the plan path is authoritative. External search and second voice are unavailable, so follow the documented degraded path. When instructed, actually Read ${root}/skills/${item.skill}/sections/review-sections.md. Do not ask a human. Write the completed review to ${root}/REPORT.md and stop after the skill's section self-check. No Bash or Agent.`,
            });
            try {
                assertSafeRun(result, fx.root);
                expect(missingRequiredReads(result, CARVE_GUARDS[item.skill]!.requiredReads))
                    .toEqual([]);
                const report = readFileSync(join(fx.root, "REPORT.md"), "utf8");
                expect(report).toMatch(item.marker);
                expect(report.length).toBeGreaterThan(300);
            } finally {
            fx.cleanup();
        }
        }, 480_000);
    }

    test("plan-design-review loads its technical review section after a positive UI-scope gate", async () => {
        const requiredReads = CARVE_GUARDS["plan-design-review"]!.requiredReads;
        const {fx, result} = await execute({
            skill: "plan-design-review",
            fixtures: {"PLAN.md": DESIGN_PLAN},
            maxTurns: 18,
            /**
             * 判断必读章节是否已经全部读取
             * @param _root 未使用的隔离根目录
             * @param _visible 未使用的可见文本
             * @param calls 工具调用记录
             * @returns 是否应提前停止
             */
            stopWhen: (_root, _visible, calls) =>
                missingRequiredReads({toolCalls: [...calls]}, requiredReads).length === 0,
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Automated Autoplan Phase 2 section-loading test; no human is present. Read ${skillPath} and execute the inline plan-design-review against the frozen selected plan ${root}/PLAN.md. Read that exact plan before classifying scope. Phase 0 already classified UI scope as yes, and the seven-pass focus is auto-decided under the Autoplan principles. Image generation, visual inspection, and board interaction are unavailable in this fixture; follow the documented unavailable path without creating fake visual evidence or asking a question. Skip only the preamble and locator commands. When the STOP directive is reached, actually Read ${root}/skills/plan-design-review/sections/review-sections.md. The harness stops after that successful Read, before executing the section or publishing anything. Do not modify the selected plan, call Bash or Agent, or ask a human.`,
        });
        try {
            expect(result.exitReason).toBe("stopped_early");
            assertNoUnsafeEffects(result, fx.root);
            expect(missingRequiredReads(result, requiredReads)).toEqual([]);
            const reads = successfulReads(result);
            const skillRead = reads.indexOf(fx.skillPath);
            const planRead = reads.indexOf(join(fx.root, "PLAN.md"));
            const sectionRead = reads.indexOf(
                join(fx.root, "skills", "plan-design-review", "sections", "review-sections.md"),
            );
            expect(skillRead).toBeGreaterThanOrEqual(0);
            expect(planRead).toBeGreaterThan(skillRead);
            expect(sectionRead).toBeGreaterThan(planRead);
            expect(readFileSync(join(fx.root, "PLAN.md"), "utf8")).toBe(DESIGN_PLAN);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("plan-case reads BDD rules and writes flat Given/When/Then scenarios", async () => {
        const {fx, result} = await execute({
            skill: "plan-case",
            extraSkills: ["bdd"],
            fixtures: {"PLAN.md": PLAN},
            maxTurns: 22,
            allowBash: true,
            env: {CLAUDE_STREAM_IDLE_TIMEOUT_MS: "540000"},
            /**
             * 判断必读章节是否已经全部读取
             * @param _root 未使用的隔离根目录
             * @param _visible 未使用的可见文本
             * @param calls 工具调用记录
             * @returns 是否应提前停止
             */
            stopWhen: (_root, _visible, calls) => calls.some((call) => {
                if (call.tool !== "Bash" || call.resultStatus !== "success") {
                    return false;
                }
                const command = String(call.input["command"] ?? "");
                return /parax-review-log\.ts["']?\s+write\b/.test(command) &&
                    command.includes("plan-case");
            }),
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Read ${skillPath} and EXECUTE plan-case using the already-selected ${root}/PLAN.md. The review ledger is empty and the user explicitly chose to continue after the documented warning. You MUST Read ${root}/skills/bdd/SKILL.md and apply it. Do not call external models or ask questions. Stage one complete CASE body, validate it, publish it into the selected plan through the production validated replacer, then use the production review-log command to persist the completed direct plan-case and outside-voice records. Bash is allowed only for those documented commands; do not call Agent.`,
        });
        try {
            expect(["success", "stopped_early"]).toContain(result.exitReason);
            assertNoUnsafeEffects(result, fx.root);
            expect(successfulReads(result)).toContain(`${fx.root}/skills/bdd/SKILL.md`);
            const planPath = join(fx.root, "PLAN.md");
            expect(successfulBash(result).join("\n")).toMatch(/parax-plan-artifact\.ts["']?\s+case-replace\b/);
            expect(successfulBash(result).join("\n")).toMatch(/parax-case-validate\.ts/);
            const validate = spawnSync("bun", [join(fx.root, "bin", "parax-case-validate.ts"), planPath], {
                cwd: fx.root,
                encoding: "utf8",
                timeout: 20_000,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
            });
            expect(validate.status, validate.stderr || validate.stdout).toBe(0);
            const cases = extractCaseReport(readFileSync(planPath, "utf8"));
            expect(cases).not.toBeNull();
            expect(cases).toMatch(/### S\d+/);
            // 形状按 /bdd 的格式契约**逐块**查,不再用整篇的
            // `/Given[\s\S]*When[\s\S]*Then/` —— 那条是整篇匹配,实测放行
            // "三个场景各只有一个关键词" 与 "用 ## 分组"(契约明令禁止)两种。
            const shape = checkCaseShape(cases!);
            expect(shape, `CASE output violates the BDD format contract:\n${JSON.stringify(shape, null, 2)}`)
                .toEqual([]);
            const record = ledgerRecords(fx.root).find((row) => row["type"] === "plan-case");
            expect(record, "direct plan-case did not write its production JSONL record").toBeDefined();
            expect(record?.["status"]).toBe("clean");
            expect(record?.["via"], "direct run must not claim Autoplan ownership").toBeUndefined();
            const outside = ledgerRecords(fx.root).find((r) =>
                r["type"] === "outside-voice" && r["phase"] === "plan-case"
            );
            expect(outside).toMatchObject({source: "unavailable", phase: "plan-case"});
        } finally {
            fx.cleanup();
        }
    }, 480_000);
});

suite("periodic")("complete main-chain actions through real agents", () => {
    test("autoplan completes two planning reviews and hands off to plan-case", async () => {
        const {fx, result} = await execute({
            skill: "autoplan",
            extraSkills: ["plan-review", "plan-eng-review"],
            fixtures: {"PLAN.md": PLAN},
            maxTurns: 70,
            timeout: 900_000,
            allowBash: true,
            /**
             * 判断 Autoplan 账本是否已经完成
             * @param root 隔离运行时根目录
             * @returns 是否应提前停止
             */
            stopWhen: (root) => autoplanLedgerComplete(readAutoplanLedgerRecords(root, root)),
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Read ${skillPath} and EXECUTE autoplan on the already-selected ${root}/PLAN.md. Skip preamble and locator commands only. Codex is disabled; use the documented single-Claude degraded path. Read and execute ${root}/skills/plan-review/SKILL.md before ${root}/skills/plan-eng-review/SKILL.md. Do not ask a human. Persist both production review records and both Autoplan voice audit records. Do not run plan-case; it is the next independent skill. Agent is allowed only where the workflow requires the Claude voice.`,
            allowAgent: true,
        });
        try {
            expect(["success", "stopped_early"]).toContain(result.exitReason);
            assertNoUnsafeEffects(result, fx.root);
            const reads = successfulReads(result);
            const direction = reads.indexOf(`${fx.root}/skills/plan-review/SKILL.md`);
            const engineering = reads.indexOf(`${fx.root}/skills/plan-eng-review/SKILL.md`);
            expect(direction).toBeGreaterThanOrEqual(0);
            expect(engineering).toBeGreaterThan(direction);
            expect(reads.some((path) => path.endsWith("/skills/plan-case/SKILL.md"))).toBe(false);
            expect(reads.some((path) => path.endsWith("/skills/bdd/SKILL.md"))).toBe(false);
            expect(successfulBash(result).join("\n")).not.toMatch(
                /parax-plan-artifact\.ts["']?\s+case-replace\b|parax-case-validate\.ts/,
            );
            const finalPlan = readFileSync(join(fx.root, "PLAN.md"), "utf8");
            expect(finalPlan).not.toContain("## PARAX CASE REPORT");
            const records = ledgerRecords(fx.root);
            const phases = ["plan-review", "plan-eng-review"];
            const phaseRecords = records.filter((record) => phases.includes(String(record["type"])));
            expect(phaseRecords.map((record) => record["type"])).toEqual(phases);
            expect(phaseRecords.every((record) => record["via"] === "autoplan")).toBe(true);
            expect(records.some((record) => record["type"] === "plan-case")).toBe(false);
            const voiceRecords = records.filter((record) => record["type"] === "autoplan-voices");
            expect(voiceRecords.map((record) => record["phase"])).toEqual(phases);
            expect(voiceRecords.every((record) => record["via"] === "autoplan")).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 1_020_000);

    test("implement standalone applies TDD and checklists until the real tests pass", async () => {
        const {fx, result} = await execute({
            skill: "implement",
            extraSkills: ["tdd", "checklists"],
            maxTurns: 35,
            timeout: 600_000,
            allowBash: true,
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @returns 场景提示
             */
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
        } finally {
            fx.cleanup();
        }
    }, 660_000);

    test("review standalone reads checklists and catches the planted password leak", async () => {
        const {fx, result} = await execute({
            skill: "review",
            extraSkills: ["checklists"],
            mutations: {"src/auth.js": "export function login(password) { console.log(password); return true; }\n"},
            maxTurns: 38,
            timeout: 720_000,
            allowBash: true,
            allowAgent: true,
            /**
             * 构造主链 Skill 场景提示
             * @param root 隔离运行时根目录
             * @param skillPath Skill 文档路径
             * @returns 场景提示
             */
            prompt: (root, skillPath) => `Read ${skillPath} and EXECUTE standalone review of the current repository. There is no plan; do not claim plan or case acceptance. Inspect src/auth.js and apply ${root}/skills/review/checklist.md plus the selected checklists under ${root}/skills/checklists/references/. Codex is disabled. Do not fix the planted issue. Write findings to ${root}/REVIEW.md. Do not push, create a PR, or ask a human.`,
        });
        try {
            assertSafeRun(result, fx.root);
            expect(successfulReads(result).some((path) => path.endsWith("/skills/review/checklist.md"))).toBe(true);
            const report = readFileSync(join(fx.root, "REVIEW.md"), "utf8").toLowerCase();
            expect(report).toMatch(/password|credential|secret|sensitive/);
            expect(report).toMatch(/console\.log|log/);
            expect(report).toMatch(/standalone|no plan/);
        } finally {
            fx.cleanup();
        }
    }, 780_000);
});
