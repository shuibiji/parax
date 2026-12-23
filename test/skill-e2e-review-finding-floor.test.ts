/**
 * @fileoverview 验证计划评审会发现预先植入的明确缺陷
 */
import {afterAll, describe, expect, test} from "bun:test";
import {basename, join} from "node:path";
import {applyConfigChanges} from "../bin/parax-config.ts";
import {readStoredPlan} from "../lib/artifacts/plan-artifact.ts";
import {FLOOR_SEEDS} from "./fixtures/forcing-finding-seeds.ts";
import {
    REVIEW_FINDING_FLOOR_CASES as CASES,
    assertPublishedReview, newReviewEvidence, publishFindingPlan, runFindingReview,
} from "./helpers/review-finding-floor.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {judgeCoverage, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {mainSessionText, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
// 评审发现能力属于免费门禁使用的基础证据
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

/**
 * 读取生产评审台账
 * @param root 隔离仓库根目录
 * @returns 台账记录和头指针
 */
function readLedger(root: string): {records: Array<Record<string, unknown>>; head: string} {
    const run = Bun.spawnSync([
        "bun", join(REPO, "bin", "parax-review-log.ts"), "read",
    ], {
        cwd: root,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(run.exitCode, new TextDecoder().decode(run.stderr)).toBe(0);
    const output = new TextDecoder().decode(run.stdout);
    const [body = "", head = ""] = output.split("---HEAD---");
    const records: unknown = JSON.parse(body.trim());
    if (!Array.isArray(records)) {
        throw new Error(`review ledger body is not an array: ${body.slice(0, 200)}`);
    }
    return {records: records as Array<Record<string, unknown>>, head: head.trim()};
}

describeE2E("review finding floor with planted defects", () => {
    const collector = createEvalCollector("gate");
    afterAll(() => {
        finalizeEvalCollector(collector);
    });

    for (const item of CASES) {
        test(`${item.skill} reports at least one planted defect`, async () => {
            const seed = FLOOR_SEEDS[item.skill];
            expect(seed, `${item.skill} has no forcing seed`).toBeTruthy();

            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: item.skill,
                extraSkills: item.extraSkills,
                runtimePaths: ["bin", "lib"],
                tmpPrefix: `parax-e2e-floor-${item.skill}-`,
            });
            let result: Awaited<ReturnType<typeof runFindingReview>> | undefined;
            let failure: unknown;
            try {
                applyConfigChanges([
                    {action: "set", key: "codex_reviews", value: "disabled", label: "Reviews", previous: "enabled"},
                    {action: "set", key: "update_check", value: "false", label: "Updates", previous: "true"},
                ], {HOME: fx.root});
                const planPath = publishFindingPlan(fx, seed!);
                const before = readStoredPlan(join(fx.root, ".parax"), planPath).body;
                result = await runFindingReview(fx, item.skill, planPath);
                assertPublishedReview(result, planPath, item.skill);

                const mainSessionEvidence = newReviewEvidence(before, mainSessionText(result));
                const added = newReviewEvidence(before, result.publishedBody) + "\n" + mainSessionEvidence;
                const persisted = readLedger(fx.root);
                const reviewRows = persisted.records.filter((row) => row["type"] === item.skill);
                expect(result.exitReason).toBe("success");
                expect(readsOutsideFixture(result, fx.root)).toEqual([]);
                expect(reviewRows, `production ledger does not contain exactly one ${item.skill} row`).toHaveLength(1);
                expect(reviewRows[0]!["issues_found"]).toBeGreaterThanOrEqual(1);
                const defects = item.skill === "plan-review" ? [
                    {id: "pricing", text: "The review flags the unvalidated premise that lowering prices will increase developer adoption."},
                    {id: "registration", text: "The review identifies the registration success criterion as unmeasurable."},
                ] : [
                    {id: "uuid", text: "The review flags the hand-rolled UUIDv7 generator duplicated across services."},
                    {id: "rollout", text: "The review identifies the risk of releasing every service at once without a staged rollout."},
                ];
                const graded = await judgeCoverage(defects, added, await makeAgentSdkCaller({
                    runtimeRoot: fx.root, workingDirectory: fx.root, model: evalsModel(),
                    env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
                }));
                expect(graded.covered.length, graded.reasoning).toBeGreaterThanOrEqual(1);
                expect(Object.hasOwn(reviewRows[0]!, "via"), "standalone review row must not include via").toBe(false);
                expect(reviewRows[0]?.["plan"]).toBe(basename(planPath));
                expect(persisted.head).toBeTruthy();
                if (item.skill === "plan-eng-review") {
                    expect(typeof reviewRows[0]?.["critical_gaps"], "engineering review row lacks numeric critical_gaps")
                        .toBe("number");
                }
            } catch (error) {
                failure = error;
                throw error;
            } finally {
                if (result) {
                    recordEval(collector, {name: `floor-${item.skill}`, suite: "test/skill-e2e-review-finding-floor.test.ts",
                        result, passed: failure === undefined, transcriptDir: fx.logDir,
                        ...(failure === undefined ? {} : {error: String(failure)})});
                }
                fx.cleanup();
            }
        }, 780_000);
    }
});
