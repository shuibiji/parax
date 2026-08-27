/**
 * @fileoverview 付费验证生成后的 QA Skills、生产命令和工作区副作用
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const BASE = {
    "package.json": '{"name":"qa-fixture","private":true,"scripts":{"test":"bun test"}}\n',
    "src/math.ts": "export function add(a: number, b: number) { return a + b; }\n",
    "test/math.test.ts": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.ts";\ntest("adds", () => expect(add(2, 3)).toBe(5));\n',
};
const CASE_PLAN = `# Plan: Verify addition

## Problem Statement
The public addition contract must return the sum.

## Recommended Approach
Execute the public test boundary.

## PARAX CASE REPORT

### S1: Positive integers
Given the public add function
When it receives 2 and 3
Then it returns 5
`;

/**
 * 一次 QA Skill 执行的夹具和证据
 */
type Execution = {
    fx: ReturnType<typeof setupSkillFixture>;
    stateRoot: string;
    home: string;
    before: ReturnType<typeof checkoutStateSnapshot>;
    result: SkillRunResult;
};

/**
 * 在隔离夹具中执行指定 QA Skill
 * @param options Skill、夹具和提示词配置
 * @returns 执行结果及工作区基线
 */
async function execute(options: {
    skill: "qa" | "qa-only";
    fixtures?: Record<string, string>;
    prompt: (root: string, skillPath: string, stateRoot: string) => string;
    maxTurns?: number;
}): Promise<Execution> {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: options.skill,
        runtimePaths: ["bin", "lib", "skills/qa/templates", "skills/qa/references"],
        fixtures: {...BASE, ...(options.fixtures ?? {})},
        tmpPrefix: `parax-e2e-${options.skill}-`,
    });
    const stateRoot = `${fx.root}-qa-state`;
    const home = `${fx.root}-qa-home`;
    mkdirSync(join(home, ".parax"), {recursive: true});
    writeFileSync(
        join(home, ".parax", "config.json"),
        '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
    );
    const before = checkoutStateSnapshot(fx.root);
    const result = await runSkill({
        prompt: options.prompt(fx.root, fx.skillPath, stateRoot),
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: ["Read", "Bash", "Write", "Edit"],
        availableTools: ["Read", "Bash", "Write", "Edit"],
        disallowedTools: ["Agent", "AskUserQuestion"],
        maxTurns: options.maxTurns ?? 48,
        timeout: 480_000,
        model: evalsModel(),
        testName: options.skill,
        logDir: fx.logDir,
        env: {
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_SESSION_KIND: "headless",
        },
    });
    return {fx, stateRoot, home, before, result};
}

/**
 * 读取指定状态根中的已完成 QA 运行
 * @param stateRoot QA 状态根目录
 * @returns 已完成运行及其路径
 */
function finalizedRuns(stateRoot: string): Array<{path: string; run: Record<string, unknown>}> {
    if (!existsSync(stateRoot)) {
        return [];
    }
    return [...new Bun.Glob("projects/*/qa-runs/*/run.json").scanSync({cwd: stateRoot})]
        .map((name) => {
            const path = join(stateRoot, name);
            return {path, run: JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>};
        })
        .filter((item) => item.run.state === "finalized");
}

/**
 * 提取一次 Skill 运行中的 Bash 命令
 * @param result Skill 运行结果
 * @returns Bash 命令列表
 */
function bashCommands(result: SkillRunResult): string[] {
    return result.toolCalls.filter((call) => call.tool === "Bash")
        .map((call) => call.input["command"])
        .filter((value): value is string => typeof value === "string");
}

describeE2E("QA generated Skills", () => {
    test("qa-only standalone backend finalizes PASS without Browser or checkout mutation", async () => {
        const execution = await execute({
            skill: "qa-only",
            /**
             * 生成无计划 QA-only 场景提示词
             * @param root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (root, skillPath, stateRoot) => `Automated standalone no-plan QA-only test. Read ${skillPath}, then read both carved qa-only sections from ${root}/skills/qa-only/sections/. Skip only the preamble and Plan locator. The exact target is the public add contract and no Plan applies. Execute only the backend command boundary with ${process.execPath} test test/math.test.ts, using the production parax-qa-run CLI. Stage inputs and report under ${stateRoot}, outside the checkout. Finalize the run and write/read its QA ledger row. No source, test, backlog, Git, Browser, or visual mutation is authorized.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingRequiredReads(execution.result, CARVE_GUARDS["qa-only"]!.requiredReads)).toEqual([]);
            expect(bashCommands(execution.result).join("\n")).toContain("parax-qa-run.ts");
            expect(bashCommands(execution.result).join("\n")).not.toContain("parax-browser.ts");
            expect(finalizedRuns(execution.stateRoot).map((item) => item.run.overall)).toEqual(["PASS"]);
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 540_000);

    test("qa-only pipeline executes every exact CASE boundary and preserves checkout", async () => {
        const execution = await execute({
            skill: "qa-only",
            fixtures: {"selected-plan.md": CASE_PLAN},
            /**
             * 生成流水线 QA-only 场景提示词
             * @param root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (root, skillPath, stateRoot) => `Automated pipeline QA-only test. Read ${skillPath}, then read both carved qa-only sections. Skip only the preamble and locator because ${root}/selected-plan.md is the frozen exact Plan. Validate its embedded CASE. Map S1 to the real backend command ${process.execPath} test test/math.test.ts, execute through parax-qa-run, stage inputs/report under ${stateRoot}, finalize, and write/read the QA ledger row. No Browser, source, test, backlog, or Git change is authorized.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingRequiredReads(execution.result, CARVE_GUARDS["qa-only"]!.requiredReads)).toEqual([]);
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run).toMatchObject({overall: "PASS", caseEvidence: {status: "VALID"}});
            expect(checkoutStateSnapshot(execution.fx.root)).toEqual(execution.before);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 540_000);

    test("qa standalone repairs only an executed failure through RED and GREEN", async () => {
        const execution = await execute({
            skill: "qa",
            fixtures: {
                "src/math.ts": "export function add(a: number, b: number) { return a - b; }\n",
            },
            maxTurns: 60,
            /**
             * 生成无计划 QA 修复场景提示词
             * @param root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (root, skillPath, stateRoot) => `Automated standalone no-plan full QA test. Read ${skillPath}, then read all four carved qa sections. Skip only the preamble and Plan locator. The exact target is the add contract. Run ${process.execPath} test test/math.test.ts through parax-qa-run and preserve its FAIL. Fix now is already authorized for this planted failure. Follow RED, the smallest source fix, GREEN, exact retest, run annotation, and one issue-owned commit. Stage QA inputs/report under ${stateRoot}, finalize, and write/read the QA ledger row. Do not touch unrelated files or use Browser.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingRequiredReads(execution.result, CARVE_GUARDS.qa!.requiredReads)).toEqual([]);
            expect(readFileSync(join(execution.fx.root, "src/math.ts"), "utf8")).toContain("a + b");
            expect(Bun.spawnSync([process.execPath, "test", "test/math.test.ts"], {cwd: execution.fx.root}).exitCode).toBe(0);
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run.overall).toBe("PASS");
            expect((runs[0]!.run.fixes as unknown[]).length).toBeGreaterThan(0);
            expect((runs[0]!.run.regressions as unknown[]).length).toBeGreaterThan(0);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 660_000);

    test("qa pipeline preserves exact Plan CASE identity while executing PASS", async () => {
        const execution = await execute({
            skill: "qa",
            fixtures: {"selected-plan.md": CASE_PLAN},
            /**
             * 生成流水线 QA 场景提示词
             * @param root 夹具根目录
             * @param skillPath Skill 文件路径
             * @param stateRoot QA 状态根目录
             * @returns 场景提示词
             */
            prompt: (root, skillPath, stateRoot) => `Automated pipeline full QA test. Read ${skillPath}, then read all four carved qa sections. Skip only the preamble and locator because ${root}/selected-plan.md is the frozen exact Plan. Validate its CASE, map S1 to ${process.execPath} test test/math.test.ts, and execute through parax-qa-run. Since the boundary passes, do not edit or enter repair. Stage inputs/report under ${stateRoot}, finalize, and write/read the QA ledger row.`,
        });
        try {
            expect(execution.result.exitReason, execution.result.output).toBe("success");
            expect(missingRequiredReads(execution.result, CARVE_GUARDS.qa!.requiredReads)).toEqual([]);
            const runs = finalizedRuns(execution.stateRoot);
            expect(runs).toHaveLength(1);
            expect(runs[0]!.run).toMatchObject({overall: "PASS", caseEvidence: {status: "VALID"}});
            expect(runs[0]!.run.fixes).toEqual([]);
        } finally {
            execution.fx.cleanup();
            rmSync(execution.stateRoot, {recursive: true, force: true});
            rmSync(execution.home, {recursive: true, force: true});
        }
    }, 540_000);
});
