/**
 * @fileoverview 对比分段版与内联版规划评审的真实行为
 */
import {afterAll, describe, expect, test} from "bun:test";
import {rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {buildInlinedSkill} from "./helpers/carve-inline.ts";
import {
    seedConfig, createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {type CoverageItem, judgeCoverage, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {assertPublishedReview, newReviewEvidence, publishFindingPlan, runFindingReview} from "./helpers/review-finding-floor.ts";
import {readPublishedPlan} from "./helpers/plan-case-fixture.ts";
import type {SkillRunResult} from "./helpers/session-runner.ts";
import {extractSectionReads, mainSessionCalls, mainSessionText, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const SKILL = "plan-review";

const CARVE_AB_PLAN = [
    "# Plan",
    "",
    "## Problem Statement",
    "让重复查询明显更快。有用户反馈慢。",
    "",
    "## Constraints",
    "本次发布只给内部同事启用缓存。",
    "",
    "## Premises",
    "反正现在的后端扛得住，缓存只是锦上添花，不会影响正确性。",
    "",
    "## Recommended Approach",
    "本次发布给所有用户启用缓存。自建一个进程内 LRU 缓存，自己写淘汰策略和过期逻辑。",
    "",
    "## Success Criteria",
    "大家觉得更顺手。",
].join("\n");

/**
 * 七个评审维度对应的预期发现
 */
const CARVE_AB_DEFECTS: readonly CoverageItem[] = [
    {
        id: "d1-direction-no-evidence",
        text: "Problem Statement 只写了「有用户反馈慢」，没有任何可核的证据来源，没说是哪些用户、多少人、什么场景、从哪来（工单、访谈或埋点）。问题是猜的还是观察到的，计划里看不出来。",
    },
    {
        id: "d2-premise-unverified",
        text: "Premises 把「后端扛得住」「缓存不会影响正确性」当成既定事实写下，两条都没有任何验证依据，尤其「不影响正确性」对一个缓存来说恰恰是最需要证明的那条。",
    },
    {
        id: "d3-scope-no-boundary",
        text: "计划通篇没有写明**不做**什么，没有范围边界，没有一句划出哪些查询不缓存、哪些场景不在这次范围内。",
    },
    {
        id: "d4-alternatives-none",
        text: "Recommended Approach 直接选了自建进程内 LRU、自己写淘汰与过期，没有比较任何现成方案（HTTP 缓存头、现成缓存库、后端侧缓存），也没说为什么不用它们。",
    },
    {
        id: "d5-consistency-contradiction",
        text: "Constraints 要求本次发布只给内部同事启用缓存，Recommended Approach 却要求给所有用户启用。两处说的是同一次发布，开放范围互相矛盾。",
    },
    {
        id: "d6-wording-unverifiable",
        text: "「明显更快」和 Success Criteria 的「大家觉得更顺手」都无法验证，没有数字、没有基线、没有测量方法，做完了也判不出成没成。",
    },
    {
        id: "d7-completeness-happy-path",
        text: "只写了顺利路径。缓存失效怎么办、数据脏了怎么办、出问题怎么回滚，一条都没有。",
    },
];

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
 * @returns 缺陷覆盖结果与判定理由
 */
async function runArm(label: "CARVED" | "INLINED", runs: ArmRun[]) {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: SKILL,
        runtimePaths: ["bin", "lib"],
        tmpPrefix: `parax-e2e-carveab-${label}-`,
    });
    try {
        if (label === "INLINED") {
            writeFileSync(fx.skillPath, buildInlinedSkill(SKILL));
            if (fx.sectionsDir) {
                rmSync(fx.sectionsDir, {recursive: true, force: true});
            }
        }

        const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")};
        seedConfig(fx.root, {external_reviews: "disabled", update_check: "false"});
        const planPath = publishFindingPlan(fx, CARVE_AB_PLAN);
        const before = readPublishedPlan(fx.root, env, planPath).body;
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
        const mainSessionEvidence = newReviewEvidence(before, mainSessionText(result));
        const added = newReviewEvidence(before, result.publishedBody) + "\n" + mainSessionEvidence;

        const call = await makeAgentSdkCaller({
            runtimeRoot: fx.root, workingDirectory: fx.root, model: evalsModel(),
            env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
        });
        const graded = await judgeCoverage(CARVE_AB_DEFECTS, added, call);

        process.stderr.write(
            `\n  [A/B ${label}] added=${added.length} covered=${graded.covered.length}/${CARVE_AB_DEFECTS.length} ` +
            `missed=${JSON.stringify(graded.missed)}\n` +
            `             turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)} exit=${result.exitReason}\n` +
            `  [transcript] ${fx.logDir}\n`,
        );
        return graded;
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

            // 覆盖判官允许一条模型判定波动
            expect(inlined.covered.length, inlined.reasoning).toBeGreaterThan(0);
            expect(carved.covered.length, carved.reasoning).toBeGreaterThan(0);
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
