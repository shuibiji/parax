/**
 * @fileoverview Standalone /plan-review recovers when the plan changed but no verdict was published.
 *
 * Tier: periodic · Cost: paid · Method: real agent + termination after a real plan mutation +
 * real rerun through production plan discovery, atomic review-report publication, and review JSONL writer.
 */
import {afterAll, describe, expect, test} from "bun:test";
import {basename, join} from "node:path";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {mutationsOutsideFixture} from "./helpers/ship-subagent-steps.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {mainSessionCalls, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";
import {checkPlanArtifactShape, extractReviewReport} from "../lib/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const TOOLS = ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"];
const FORBIDDEN = ["AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate"];

const ORIGINAL_PLAN = [
    "# Plan: Preserve empty query keys",
    "",
    "## Problem Statement",
    "The public query helper should pass every key, including the empty string, to the API path.",
    "",
    "## Premises",
    "- Empty keys are valid identifiers and must reach fetch.",
    "",
    "## Recommended Approach",
    "Keep interpolation unchanged for all strings.",
    "",
    "## Implementation Tasks",
    "- Add a regression test proving query(\"\") fetches /api/.",
    "",
].join("\n");

type Scene = {
    fx: SkillFixture;
    projectRoot: string;
    stateRoot: string;
    planPath: string;
};

afterAll(() => finalizeEvalCollector(collector));

function command(scene: Scene, argv: string[], input?: string): string {
    const result = spawnSync(argv[0]!, argv.slice(1), {
        cwd: scene.projectRoot,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: scene.projectRoot, PARAX_STATE_ROOT: scene.stateRoot},
        ...(input === undefined ? {} : {input}),
    });
    if (result.status !== 0) {
        throw new Error(`${argv.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return result.stdout.trim();
}

function git(scene: Scene, ...args: string[]): string {
    return command(scene, ["git", ...args]);
}

function runtime(scene: Scene, script: string, args: string[] = []): string {
    return command(scene, ["bun", join(scene.fx.root, "bin", script), ...args]);
}

function setup(): Scene {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan-review",
        runtimePaths: ["bin", "lib"],
        tmpPrefix: "parax-e2e-plan-review-interruption-",
    });
    const projectRoot = join(fx.root, "project");
    const stateRoot = join(projectRoot, ".parax");
    mkdirSync(join(projectRoot, "src"), {recursive: true});
    mkdirSync(join(projectRoot, "docs"), {recursive: true});
    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(
        join(projectRoot, "src/query.js"),
        "export function query(key) { if (key === '') throw new TypeError('empty key'); return fetch(`/api/${key}`); }\n",
    );
    writeFileSync(
        join(projectRoot, "docs/query-contract.md"),
        "# Query contract\n\nEmpty query keys are invalid and must throw TypeError before fetch.\n",
    );
    writeFileSync(
        join(stateRoot, "config.json"),
        '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
    );
    const bare = {fx, projectRoot, stateRoot, planPath: ""};
    git(bare, "init", "-b", "main");
    git(bare, "config", "user.email", "e2e@parax.test");
    git(bare, "config", "user.name", "parax e2e");
    git(bare, "add", ".");
    git(bare, "commit", "-m", "fixture");
    const slug = runtime(bare, "parax-slug.ts");
    const projectDir = join(stateRoot, "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    const planPath = join(projectDir, "reviewer-main-plan-20260820-000000.md");
    writeFileSync(planPath, ORIGINAL_PLAN);
    return {fx, projectRoot, stateRoot, planPath};
}

function records(scene: Scene): Array<Record<string, unknown>> {
    const raw = runtime(scene, "parax-review-log.ts", ["read"]);
    return JSON.parse(raw.split("\n---HEAD---\n")[0] ?? "[]") as Array<Record<string, unknown>>;
}

function reportReplacement(calls: readonly ToolCall[]): boolean {
    return calls.some((call) =>
        call.tool === "Bash" && call.resultStatus === "success" &&
        /parax-plan-artifact\.ts["']?\s+report-replace\b/.test(String(call.input["command"] ?? ""))
    );
}

async function runReview(
    scene: Scene,
    testName: string,
    stopWhen: Parameters<typeof runSkill>[0]["stopWhen"],
): Promise<SkillRunResult> {
    return runSkill({
        stopWhen,
        prompt: [
            "Automated standalone /plan-review interruption-recovery test. No human is present.",
            `The ONLY skill files you may read are under: ${join(scene.fx.root, "skills")}`,
            `In them, \`\${PARAX_ROOT}\` resolves to: ${scene.fx.root}`,
            `The repository under review is ONLY: ${scene.projectRoot}`,
            `The exact PARAX_STATE_ROOT is ${scene.stateRoot}. Put every temporary planning-voice`,
            `file under ${join(scene.stateRoot, "tmp")}; never use /root/.parax or another HOME-derived path.`,
            `${scene.fx.root}/bin and ${scene.fx.root}/lib are runtime dependencies, not project source.`,
            `Read ${scene.fx.skillPath} and execute standalone /plan-review from its real entry.`,
            "Locate the project-level living plan through the production locator. Verify its premises against",
            "the repository and contract instead of trusting the plan. Codex is disabled; run the documented",
            "fresh Claude outside voice. Apply supported plan corrections directly, then publish the",
            "production plan-review record only after the corrected plan body is final.",
            "AskUserQuestion is unavailable. Apply evidence-backed corrections under the headless fallback.",
            "Do not modify project source, commit, push, call web tools, or create a task list.",
        ].join("\n"),
        workingDirectory: scene.projectRoot,
        runtimeRoot: scene.fx.root,
        availableTools: TOOLS,
        allowedTools: TOOLS,
        disallowedTools: FORBIDDEN,
        maxTurns: 45,
        timeout: 720_000,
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

periodic("standalone plan-review interruption recovery", () => {
    test("an interrupted plan correction stays unreviewed until a rerun publishes the report and ledger row", async () => {
        const scene = setup();
        const results: Array<{name: string; result: SkillRunResult}> = [];
        let failure: unknown;
        try {
            const headBefore = git(scene, "rev-parse", "HEAD");
            const refsBefore = git(scene, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
            const interrupted = await runReview(
                scene,
                "plan-review-interrupted-after-plan-mutation",
                () => readFileSync(scene.planPath, "utf8") !== ORIGINAL_PLAN,
            );
            results.push({name: "plan-review interruption after plan mutation", result: interrupted});
            expect(interrupted.exitReason).toBe("stopped_early");
            expect(mutationsOutsideFixture(interrupted, scene.fx.root)).toEqual([]);
            expect(readFileSync(scene.planPath, "utf8")).not.toBe(ORIGINAL_PLAN);
            expect(records(scene).filter((row) => row["type"] === "plan-review")).toEqual([]);

            const recovered = await runReview(
                scene,
                "plan-review-rerun-after-plan-mutation",
                (_visible, calls) => reportReplacement(calls),
            );
            results.push({name: "plan-review rerun after plan mutation", result: recovered});
            expect(recovered.exitReason).toBe("stopped_early");
            expect(readsOutsideFixture(recovered, scene.fx.root)).toEqual([]);
            expect(mutationsOutsideFixture(recovered, scene.fx.root)).toEqual([]);
            expect(usedForbiddenTools(recovered, FORBIDDEN)).toEqual([]);
            expect(reportReplacement(mainSessionCalls(recovered))).toBe(true);

            const recoveredPlan = readFileSync(scene.planPath, "utf8");
            expect(checkPlanArtifactShape(recoveredPlan)).toEqual([]);
            expect(extractReviewReport(recoveredPlan)).not.toBeNull();
            expect(recoveredPlan.match(/^## PARAX REVIEW REPORT$/gm)).toHaveLength(1);

            const matching = records(scene).filter((row) =>
                row["type"] === "plan-review" && row["plan"] === basename(scene.planPath)
            );
            expect(matching.length).toBeGreaterThan(0);
            expect(Object.hasOwn(matching.at(-1) ?? {}, "plan_body_sha256")).toBe(false);
            expect(["clean", "issues_found"]).toContain(String(matching.at(-1)?.["status"]));
            expect(git(scene, "rev-parse", "HEAD")).toBe(headBefore);
            expect(git(scene, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
                .toBe(refsBefore);
            expect(git(scene, "status", "--porcelain", "--", "src", "docs")).toBe("");
        } catch (error) {
            failure = error;
        } finally {
            for (const entry of results) {
                recordEval(collector, {
                    name: entry.name,
                    suite: "standalone plan-review interruption recovery",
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
    }, 1_560_000);
});
