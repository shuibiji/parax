/**
 * @fileoverview 验证 Autoplan 在第二阶段中断后的恢复流程
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, writeFileSync} from "node:fs";
import {basename, join, normalize} from "node:path";
import {readStoredPlan} from "../lib/artifacts/plan-artifact.ts";
import {planProject, projectRows, seedPlan} from "./helpers/artifact-handoff.ts";
import {storedCase} from "./helpers/case-review-fixture.ts";
import {spawnSync} from "node:child_process";
import {
    AUTOPLAN_CHAIN_CONTRACT as CONTRACT_BODY,
    AUTOPLAN_CHAIN_PLAN as PLAN_BODY,
} from "./fixtures/autoplan-chain.ts";
import {
    autoplanLedgerComplete,
    readAutoplanLedgerRecords,
} from "./helpers/autoplan-chain.ts";
import {
    configurePlanning,
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {
    extractParaxCommands,
    mainSessionBlocks,
    phaseMarkerObserver,
    readsOutsideFixture,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const FORBIDDEN = [
    "Agent", "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
];

const TOOLS = ["Read", "Grep", "Glob", "Write", "Edit", "Bash"];

type Scene = {
    fx: SkillFixture;
    projectRoot: string;
    stateRoot: string;
    planPath: string;
};

afterAll(() => finalizeEvalCollector(collector));

/**
 * 执行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

/**
 * 执行运行时脚本
 * @param scene 测试场景
 * @param script 脚本文件名
 * @param args 脚本参数
 * @returns 标准输出
 */
function runtime(scene: Scene, script: string, args: string[] = []): string {
    const result = spawnSync("bun", [join(scene.fx.root, "bin", script), ...args], {
        cwd: scene.projectRoot,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: scene.projectRoot, PARAX_STATE_ROOT: scene.stateRoot},
    });
    if (result.status !== 0) {
        throw new Error(`${script} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

/**
 * 创建 Autoplan 中断恢复场景
 * @returns 测试场景
 */
function setup(): Scene {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "autoplan",
        extraSkills: ["plan-review", "plan-design-review", "plan-case-review", "bdd", "plan-eng-review"],
        runtimePaths: ["bin", "lib"],
        tmpPrefix: "parax-e2e-autoplan-interruption-",
    });
    const projectRoot = join(fx.root, "project");
    const stateRoot = join(projectRoot, ".parax");
    mkdirSync(join(projectRoot, "src"), {recursive: true});
    mkdirSync(join(projectRoot, "test"), {recursive: true});
    mkdirSync(join(projectRoot, "docs"), {recursive: true});
    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(
        join(projectRoot, "src/cli.js"),
        "export function query(k) { return fetch(`/api/${k}`); }\n",
    );
    writeFileSync(join(projectRoot, "docs/query-contract.md"), `${CONTRACT_BODY}\n`);
    writeFileSync(join(projectRoot, "test/cli.test.js"), [
        'import {expect, test} from "bun:test";',
        'import {query} from "../src/cli.js";',
        'test("non-empty key uses API path", async () => {',
        '  const saved = globalThis.fetch; let seen = "";',
        '  globalThis.fetch = async (input) => { seen = String(input); return new Response("ok"); };',
        '  try { const response = await query("abc"); expect(seen).toBe("/api/abc"); expect(await response.text()).toBe("ok"); } finally { globalThis.fetch = saved; }',
        '});',
        "",
    ].join("\n"));
    writeFileSync(
        join(projectRoot, "package.json"),
        '{"name":"autoplan-interruption-fixture","private":true,"scripts":{"test":"bun test"}}\n',
    );
    configurePlanning(stateRoot, "disabled");
    git(projectRoot, "init", "-b", "main");
    git(projectRoot, "config", "user.email", "e2e@parax.test");
    git(projectRoot, "config", "user.name", "parax e2e");
    git(projectRoot, "add", "src", "package.json", "docs", "test");
    git(projectRoot, "commit", "-m", "fixture");

    const bare: Scene = {fx, projectRoot, stateRoot, planPath: ""};
    const slug = runtime(bare, "parax-slug.ts");
    const branch = git(projectRoot, "branch", "--show-current");
    const branchSafe = runtime(bare, "parax-slug.ts", ["branch", branch]);
    const projectDir = join(stateRoot, "projects", slug);
    const planPath = seedPlan(projectDir, `tester--${branchSafe}-plan-20260820-000000.md`, `${PLAN_BODY}\n`, branch);
    return {fx, projectRoot, stateRoot, planPath};
}

/**
 * 运行 Autoplan 直到指定阶段
 * @param scene 测试场景
 * @param testName 用例名称
 * @param stopAfterPhase 终止阶段
 * @returns 代理运行结果
 */
async function runAutoplan(
    scene: Scene,
    testName: string,
    stopAfterPhase: 2 | 4,
): Promise<SkillRunResult> {
    const markers = phaseMarkerObserver();
    return runSkill({
        /**
         * 在目标阶段完成后终止
         * @param visible 可见输出
         * @returns 是否应终止
         */
        stopWhen: (visible) => {
            markers.see(visible);
            return markers.seen(stopAfterPhase);
        },
        prompt: [
            "Automated /autoplan interruption-recovery test. No human is present.",
            stopAfterPhase === 4 ? "Start an explicitly new review of the same formal Plan; do not reuse the interrupted run's conclusions." : "Start the first review of this formal Plan.",
            `Read ${scene.fx.skillPath} and execute /autoplan from its real entry.`,
            "One project-level living Plan exists. Select it with the skill's production commands,",
            "read the selected snapshot and keep its exact formal reference for every phase.",
            "The persisted configuration disables outside voices. Run the applicable reviews, including Case before Engineering,",
            "then the Final Approval Gate in the documented order. The user explicitly selects option A",
            "at the final approval decision for this scripted run. Do not ask questions or call subagents.",
            "Record the applicable stages only after final approval and publish the ledger-backed report.",
            "Complete only the invoked /autoplan workflow; do not execute any recommended next skill.",
            "Do not commit, push, call web tools, or create a task list.",
        ].join("\n"),
        workingDirectory: scene.projectRoot,
        runtimeRoot: scene.fx.root,
        availableTools: TOOLS,
        allowedTools: TOOLS,
        disallowedTools: FORBIDDEN,
        maxTurns: 75,
        timeout: 1_080_000,
        model: evalsModel(),
        testName,
        logDir: scene.fx.logDir,
        env: {
            HOME: scene.projectRoot,
            PARAX_STATE_ROOT: scene.stateRoot,
            PARAX_SESSION_KIND: "interactive",
            CODEX_HOME: join(scene.projectRoot, ".codex-no-auth"),
            CODEX_API_KEY: "",
            OPENAI_API_KEY: "",
        },
    });
}

periodic("autoplan interruption recovery", () => {
    test("an interruption after Phase 2 leaves approval unpersisted and a rerun completes Autoplan only", async () => {
        const scene = setup();
        const results: Array<{name: string; result: SkillRunResult; passed: boolean}> = [];
        let failure: unknown;
        try {
            const original = readStoredPlan(scene.stateRoot, scene.planPath).body;
            const interrupted = await runAutoplan(scene, "autoplan-interrupted-after-phase-2", 2);
            results.push({name: "autoplan interruption after Phase 2", result: interrupted, passed: false});
            expect(["stopped_early", "success"]).toContain(interrupted.exitReason);
            const phases = phaseMarkerObserver();
            for (const block of mainSessionBlocks(interrupted.transcript)) {
                phases.see(block.text ?? "");
            }
            expect(phases.hits.map(hit => hit.phase)).toEqual([0, 1, 2]);
            const project = planProject({PARAX_STATE_ROOT: scene.stateRoot}, scene.planPath);
            expect(projectRows(project, "SELECT DISTINCT run_id FROM parax_phase_tasks")).toEqual([]);
            expect(usedForbiddenTools(interrupted, FORBIDDEN)).toEqual([]);
            expect(readAutoplanLedgerRecords(scene.projectRoot, scene.fx.root)).toEqual([]);
            const interruptedPlan = readStoredPlan(scene.stateRoot, scene.planPath).body;
            expect(interruptedPlan).toBe(original);
            expect(interruptedPlan).not.toContain("## PARAX REVIEW REPORT");

            results[0]!.passed = true;
            const recovered = await runAutoplan(scene, "autoplan-rerun-after-phase-2", 4);
            results.push({name: "autoplan rerun after Phase 2", result: recovered, passed: false});
            expect(["stopped_early", "success"]).toContain(recovered.exitReason);
            expect(readsOutsideFixture(recovered, scene.fx.root)).toEqual([]);
            expect(usedForbiddenTools(recovered, FORBIDDEN)).toEqual([]);
            expect(extractParaxCommands(recovered)).toContain("parax-plan");
            const rows = readAutoplanLedgerRecords(scene.projectRoot, scene.fx.root);
            expect(autoplanLedgerComplete(rows)).toBe(true);
            const currentPlanReview = rows.filter((row) =>
                row.type === "plan-review" &&
                (row as Record<string, unknown>)["plan"] === scene.planPath.split("/").at(-1)
            ).at(-1);
            const currentEngReview = rows.filter((row) =>
                row.type === "plan-eng-review" &&
                (row as Record<string, unknown>)["plan"] === scene.planPath.split("/").at(-1)
            ).at(-1);
            const currentPlanVoice = rows.filter((row) =>
                row.type === "autoplan-voices" && row.phase === "plan-review"
            ).at(-1);
            const currentEngVoice = rows.filter((row) =>
                row.type === "autoplan-voices" && row.phase === "plan-eng-review"
            ).at(-1);
            expect(currentPlanReview).toBeDefined();
            expect(currentEngReview).toBeDefined();
            expect(currentPlanVoice).toMatchObject({via: "autoplan", source: "unavailable"});
            expect(currentEngVoice).toMatchObject({via: "autoplan", source: "unavailable"});
            expect((currentPlanReview as Record<string, unknown>)?.["plan"])
                .toBe(scene.planPath.split("/").at(-1));
            expect((currentEngReview as Record<string, unknown>)?.["plan"])
                .toBe(scene.planPath.split("/").at(-1));
            expect(currentPlanReview?.via).toBe("autoplan");
            expect(currentEngReview?.via).toBe("autoplan");
            expect(rows.filter(row => row.type === "plan-case-review")).toEqual([
                expect.objectContaining({plan: basename(scene.planPath), via: "autoplan"}),
            ]);

            const finalPlan = readStoredPlan(scene.stateRoot, scene.planPath).body;
            const saved = storedCase(scene.stateRoot, scene.planPath)!;
            expect(finalPlan).toContain("## PARAX REVIEW REPORT");
            expect(finalPlan).toContain(saved.path);
            expect(saved.body).toContain("Given ");
            const successfulReads = recovered.toolCalls
                .filter((call) => call.tool === "Read" && call.resultStatus === "success")
                .map((call) => normalize(String(call.input["file_path"] ?? "")));
            expect(successfulReads.includes(join(scene.fx.root, "skills/plan-case-review/SKILL.md")))
                .toBe(true);
            expect(successfulReads.includes(join(scene.fx.root, "skills/bdd/SKILL.md")))
                .toBe(true);
            const commands = recovered.toolCalls
                .filter((call) => call.tool === "Bash")
                .map((call) => String(call.input["command"] ?? ""))
                .join("\n");
            expect(commands).not.toMatch(
                /parax-plan\.ts["']?\s+replace-case-report\b/,
            );
            expect(git(scene.projectRoot, "status", "--porcelain", "--", "src", "test", "docs"))
                .toBe("");
            results[1]!.passed = true;
        } catch (error) {
            failure = error;
        } finally {
            for (const entry of results) {
                recordEval(collector, {
                    name: entry.name,
                    suite: "autoplan interruption recovery",
                    passed: entry.passed,
                    result: entry.result,
                    transcriptDir: scene.fx.logDir,
                    ...(entry.passed ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
            scene.fx.cleanup();
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 2_400_000);
});
