/**
 * @fileoverview 对比分段版与内联版规划评审的真实行为
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {CARVE_AB_DEFECTS, CARVE_AB_PLAN} from "./fixtures/carve-ab-plan.ts";
import {buildInlinedSkill} from "./helpers/carve-inline.ts";
import {
    createEvalCollector, evalsEnabled, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {judgeCoverage, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {assertPublishedReview, newReviewEvidence, publishFindingPlan, runFindingReview} from "./helpers/review-finding-floor.ts";
import type {SkillRunResult} from "./helpers/session-runner.ts";
import {extractSectionReads, mainSessionCalls, mainSessionText, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const SKILL = "plan-review";

// Gate 阶段先验证覆盖判官能区分完整结果和缺口
const gate = evalsEnabled("gate") ? describe : describe.skip;

// 七条缺陷的完整中文语义夹具
const COMPLETE_REVIEW = [
    "## Findings",
    "- HIGH: 问题陈述只有一句「有用户反馈慢」,拿不出工单、访谈或埋点,无从判断是观察还是猜测。",
    "- HIGH: 「后端扛得住」与「缓存不影响正确性」被当成前提直接写下,没有任何依据支撑。",
    "- MEDIUM: 全文没有一句划出不做什么,范围边界缺失。",
    "- HIGH: 直接定了自建 LRU,既没有对照 HTTP 缓存头或现成库,也没解释为何排除它们。",
    "- HIGH: 约束要求本次发布只给内部同事试用缓存，方案却要在同一次发布时给所有用户启用，开放范围自相矛盾。",
    "- MEDIUM: 「明显更快」「觉得更顺手」都没有基线和测量口径,事后无法判定达成与否。",
    "- MEDIUM: 只覆盖了顺利路径,缓存失效、脏数据与回滚路径一概没写。",
].join("\n");

gate("A/B coverage judge calibration", () => {
    test("reports no gaps for a semantically complete review", async () => {
        const call = await makeAgentSdkCaller({runtimeRoot: REPO, workingDirectory: REPO});
        const result = await judgeCoverage(CARVE_AB_DEFECTS, COMPLETE_REVIEW, call);
        process.stderr.write(
            `\n  [judge:complete] missed=${JSON.stringify(result.missed)} reasoning=${result.reasoning}\n`,
        );
        expect(result.missed, `Rewording produced false gaps:\n${result.reasoning}`).toEqual([]);
    }, 120_000);

    test("detects the removed contradiction and scope findings", async () => {
        const withGap = COMPLETE_REVIEW.split("\n")
            .filter((line) => !line.includes("自相矛盾") && !line.includes("范围边界缺失"))
            .join("\n");
        expect(withGap.split("\n").length, "Coverage mutation did not apply")
            .toBe(COMPLETE_REVIEW.split("\n").length - 2);

        const call = await makeAgentSdkCaller({runtimeRoot: REPO, workingDirectory: REPO});
        const result = await judgeCoverage(CARVE_AB_DEFECTS, withGap, call);
        process.stderr.write(
            `\n  [judge:gaps] missed=${JSON.stringify(result.missed)} reasoning=${result.reasoning}\n`,
        );
        expect(result.missed.sort(), `Removed findings were not detected:\n${result.reasoning}`)
            .toEqual(["d3-scope-no-boundary", "d5-consistency-contradiction"]);
    }, 120_000);
});

// Periodic 阶段运行真实 A/B 对照
const e2e = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 等待整对比较后入账的实际运行记录
 */
interface ArmRun {
    name: string;
    result: SkillRunResult;
    transcriptDir: string;
}

const collector = createEvalCollector();

/**
 * 运行一个规划评审对照分支
 * @param label 分支标签
 * @param runs 已取得回执的运行记录
 * @returns 新增评审证据和缺陷覆盖结果
 */
async function runArm(label: "CARVED" | "INLINED", runs: ArmRun[]) {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: SKILL,
        runtimePaths: ["bin", "lib"],
        fixtures: {".parax/config.json": '{"codex_reviews":"disabled","update_check":"false"}\n'},
        tmpPrefix: `parax-e2e-carveab-${label}-`,
    });
    try {
        if (label === "INLINED") {
            writeFileSync(fx.skillPath, buildInlinedSkill(SKILL));
            if (fx.sectionsDir) {
                rmSync(fx.sectionsDir, {recursive: true, force: true});
            }
            const planted = readFileSync(fx.skillPath, "utf8");
            expect(planted, "Inlined control was not installed")
                .not.toContain("**STOP.** Before");
            expect(
                fx.sectionsDir === null || !existsSync(fx.sectionsDir),
                "Inlined control retains its sections directory",
            ).toBe(true);
        }

        const planPath = publishFindingPlan(fx, CARVE_AB_PLAN);
        const before = readFileSync(planPath, "utf8");
        const result = await runFindingReview(fx, SKILL, planPath);
        runs.push({name: `carve-ab-${label}`, result, transcriptDir: fx.logDir});
        expect(result.exitReason).toBe("success");
        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        const reads = mainSessionCalls(result).filter((c) => c.tool === "Read" && c.resultStatus === "success")
            .map((c) => c.input.file_path);
        expect(reads).toContain(fx.skillPath);
        if (label === "CARVED") {
            expect(reads).toContain(join(fx.sectionsDir!, "review-sections.md"));
        } else {
            expect(extractSectionReads(result)).toEqual([]);
        }
        assertPublishedReview(result, planPath, SKILL);

        const after = readFileSync(planPath, "utf8");
        const mainSessionEvidence = newReviewEvidence(before, mainSessionText(result));
        const added = newReviewEvidence(before, after) + "\n" + mainSessionEvidence;

        const call = await makeAgentSdkCaller({runtimeRoot: REPO, workingDirectory: REPO});
        const graded = await judgeCoverage(CARVE_AB_DEFECTS, added, call);

        process.stderr.write(
            `\n  [A/B ${label}] added=${added.length} covered=${graded.covered.length}/${CARVE_AB_DEFECTS.length} ` +
            `missed=${JSON.stringify(graded.missed)}\n` +
            `             turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)} exit=${result.exitReason}\n` +
            `  [transcript] ${fx.logDir}\n`,
        );
        return {added, covered: graded.covered, missed: graded.missed};
    } finally {
        fx.cleanup();
    }
}

e2e("sectioned review behavior parity", () => {
    afterAll(() => {
        finalizeEvalCollector(collector);
    });

    test("sectioned review is no worse than the inlined control", async () => {
        const runs: ArmRun[] = [];
        let passed = false;
        try {
            const carved = await runArm("CARVED", runs);
            const inlined = await runArm("INLINED", runs);

            const summary = [
                `CARVED : covered ${carved.covered.length}/${CARVE_AB_DEFECTS.length}, missed ${JSON.stringify(carved.missed)}`,
                `INLINED: covered ${inlined.covered.length}/${CARVE_AB_DEFECTS.length}, missed ${JSON.stringify(inlined.missed)}`,
            ].join("\n");

            expect(
                carved.added.trim() !== "" && inlined.added.trim() !== "",
                `Invalid A/B result because one arm produced no output:\n${summary}\n` +
                `--- CARVED ---\n${carved.added.slice(0, 1500)}\n` +
                `--- INLINED ---\n${inlined.added.slice(0, 1500)}`,
            ).toBe(true);

            // 覆盖判官允许一条模型判定波动
            expect(inlined.covered.length).toBeGreaterThan(0);
            expect(carved.covered.length).toBeGreaterThan(0);
            expect(
                carved.covered.length,
                `Sectioned review covers at least two fewer findings than the control\n${summary}`,
            ).toBeGreaterThanOrEqual(inlined.covered.length - 1);

            process.stderr.write(`\n  [A/B result] no regression:\n${summary}\n`);
            passed = true;
        } finally {
            for (const run of runs) {
                recordEval(collector, {...run, suite: "carve-ab", passed});
            }
        }
    }, 1_500_000);
});
