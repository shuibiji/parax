/**
 * @fileoverview /autoplan reruns from an interrupted phase chain and publishes only current evidence.
 *
 * Tier: periodic · Cost: paid · Method: real agent, Phase 2 termination, and a real rerun through
 * the production locator, current review evidence, atomic embedded-CASE publication, and BDD validation.
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";
import {extractCaseReport} from "../lib/plan-artifact.ts";
import {
    AUTOPLAN_CHAIN_CONTRACT as CONTRACT_BODY,
    AUTOPLAN_CHAIN_PLAN as PLAN_BODY,
} from "./fixtures/autoplan-chain.ts";
import {
    readAutoplanLedgerRecords,
    type AutoplanLedgerRecord,
} from "./helpers/autoplan-chain.ts";
import {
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

function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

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

function setup(): Scene {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "autoplan",
        extraSkills: ["plan-review", "plan-eng-review", "plan-case", "bdd"],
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
    writeFileSync(
        join(stateRoot, "config.json"),
        '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
    );
    git(projectRoot, "init", "-b", "main");
    git(projectRoot, "config", "user.email", "e2e@parax.test");
    git(projectRoot, "config", "user.name", "parax e2e");
    git(projectRoot, "add", ".");
    git(projectRoot, "commit", "-m", "fixture");

    const bare: Scene = {fx, projectRoot, stateRoot, planPath: ""};
    const slug = runtime(bare, "parax-slug.ts");
    const branch = git(projectRoot, "branch", "--show-current");
    const branchSafe = runtime(bare, "parax-slug.ts", ["branch", branch]);
    const projectDir = join(stateRoot, "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    const planPath = join(projectDir, `tester-${branchSafe}-plan-20260820-000000.md`);
    writeFileSync(planPath, `${PLAN_BODY}\n`);
    return {fx, projectRoot, stateRoot, planPath};
}

async function runAutoplan(
    scene: Scene,
    testName: string,
    stopAfterPhase: 2 | 4,
): Promise<SkillRunResult> {
    const requiredPhases = ["plan-review", "plan-eng-review"];
    const baseline = readAutoplanLedgerRecords(scene.projectRoot, scene.fx.root);
    const count = (rows: readonly AutoplanLedgerRecord[], phase: string, voices: boolean): number =>
        rows.filter((row) =>
            row.type === (voices ? "autoplan-voices" : phase) &&
            (!voices || row.phase === phase) &&
            row.via === "autoplan"
        ).length;
    const baselineCounts = new Map(requiredPhases.flatMap((phase) => [
        [`phase:${phase}`, count(baseline, phase, false)],
        [`voice:${phase}`, count(baseline, phase, true)],
    ]));

    return runSkill({
        stopWhen: (_visible, calls) => {
            const rows = readAutoplanLedgerRecords(scene.projectRoot, scene.fx.root);
            const durableEvidenceAdvanced = requiredPhases.every((phase) =>
                count(rows, phase, false) > (baselineCounts.get(`phase:${phase}`) ?? 0) &&
                count(rows, phase, true) > (baselineCounts.get(`voice:${phase}`) ?? 0)
            );
            if (!durableEvidenceAdvanced || stopAfterPhase === 2) {
                return durableEvidenceAdvanced;
            }
            const publicationValidated = calls.some((call) => {
                if (call.tool !== "Bash" || call.resultStatus !== "success") {
                    return false;
                }
                const command = String(call.input["command"] ?? "");
                const replacement = command.indexOf("case-replace");
                return replacement >= 0 && command.indexOf("parax-case-validate.ts", replacement) > replacement;
            });
            return extractCaseReport(readFileSync(scene.planPath, "utf8")) !== null &&
                publicationValidated;
        },
        prompt: [
            "Automated /autoplan interruption-recovery test. No human is present.",
            `Read ${scene.fx.skillPath} and execute /autoplan from its real entry.`,
            "One project-level living plan exists. Locate it with the skill's production command,",
            "Read the selected file, and keep that exact path frozen for every phase.",
            "The persisted configuration disables outside voices. Run plan-review, then plan-eng-review,",
            "then plan-case in the documented order. The user explicitly selects option A at the final",
            "approval decision for this scripted run. Do not ask questions or call subagents.",
            "Persist every production phase record and autoplan-voices audit record with via=autoplan,",
            "then stage, atomically publish, and validate the embedded CASE report.",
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
            PARAX_SESSION_KIND: "headless",
            CODEX_HOME: join(scene.projectRoot, ".codex-no-auth"),
            CODEX_API_KEY: "",
            OPENAI_API_KEY: "",
        },
    });
}

periodic("autoplan interruption recovery", () => {
    test("an interruption after Phase 2 leaves CASE unpublished and a rerun atomically publishes it", async () => {
        const scene = setup();
        const results: Array<{name: string; result: SkillRunResult}> = [];
        let failure: unknown;
        try {
            const interrupted = await runAutoplan(scene, "autoplan-interrupted-after-phase-2", 2);
            results.push({name: "autoplan interruption after Phase 2", result: interrupted});
            expect(interrupted.exitReason).toBe("stopped_early");
            expect(usedForbiddenTools(interrupted, FORBIDDEN)).toEqual([]);
            expect(extractCaseReport(readFileSync(scene.planPath, "utf8"))).toBeNull();
            expect(readAutoplanLedgerRecords(scene.projectRoot, scene.fx.root)
                .some((row) => row.type === "plan-case")).toBe(false);

            const recovered = await runAutoplan(scene, "autoplan-rerun-after-phase-2", 4);
            results.push({name: "autoplan rerun after Phase 2", result: recovered});
            expect(["success", "stopped_early"]).toContain(recovered.exitReason);
            expect(readsOutsideFixture(recovered, scene.fx.root)).toEqual([]);
            expect(usedForbiddenTools(recovered, FORBIDDEN)).toEqual([]);
            expect(extractParaxCommands(recovered)).toContain("parax-plan-locate");

            const rows = readAutoplanLedgerRecords(scene.projectRoot, scene.fx.root);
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

            const finalPlan = readFileSync(scene.planPath, "utf8");
            const embeddedCase = extractCaseReport(finalPlan);
            expect(embeddedCase).not.toBeNull();
            expect(checkCaseShape(embeddedCase!)).toEqual([]);
            expect(finalPlan.match(/^## PARAX CASE REPORT$/gm)).toHaveLength(1);
            const independentCases = Array.from(new Bun.Glob("*-plan-case.md").scanSync({
                cwd: dirname(scene.planPath),
            }));
            expect(independentCases).toEqual([]);
            expect(git(scene.projectRoot, "status", "--porcelain", "--", "src", "test", "docs"))
                .toBe("");
        } catch (error) {
            failure = error;
        } finally {
            for (const entry of results) {
                recordEval(collector, {
                    name: entry.name,
                    suite: "autoplan interruption recovery",
                    passed: failure === undefined,
                    result: entry.result,
                    transcriptDir: scene.fx.logDir,
                    ...(failure === undefined ? {} : {
                        error: failure instanceof Error ? failure.message : String(failure),
                    }),
                });
            }
            scene.fx.cleanup();
        }
        if (failure !== undefined) throw failure;
    }, 2_400_000);
});
