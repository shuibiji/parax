/**
 * @fileoverview 对比分段版与内联版规划评审的真实行为
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {CARVE_AB_DEFECTS, CARVE_AB_PLAN} from "./fixtures/carve-ab-plan.ts";
import {buildInlinedSkill} from "./helpers/carve-inline.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {judgeCoverage, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const SKILL = "plan-review";
const REPORT_HEADING = "## PARAX REVIEW REPORT";

// 评审报告的相对形状判据
const REPORT_ELEMENTS: ReadonlyArray<{name: string; re: RegExp}> = [
    {name: "Run or Runs column", re: /\|\s*Runs?\s*\|/i},
    {name: "Status column", re: /\|\s*Status\s*\|/i},
    {name: "Findings column", re: /\|\s*Findings\s*\|/i},
    {name: "VERDICT row", re: /VERDICT/i},
];

/**
 * 计算评审报告的结构得分
 * @param report 评审报告正文
 * @returns 已出现和缺失的结构元素
 */
function scoreReportShape(report: string): {present: number; missing: string[]} {
    const missing = REPORT_ELEMENTS
        .filter((element) => !element.re.test(report))
        .map((element) => element.name);
    return {present: REPORT_ELEMENTS.length - missing.length, missing};
}

// Gate 阶段先验证覆盖判官能区分完整结果和缺口
const gate = evalsEnabled("gate") ? describe : describe.skip;

// 七条缺陷的完整中文语义夹具
const COMPLETE_REVIEW = [
    "## Findings",
    "- HIGH: 问题陈述只有一句「有用户反馈慢」,拿不出工单、访谈或埋点,无从判断是观察还是猜测。",
    "- HIGH: 「后端扛得住」与「缓存不影响正确性」被当成前提直接写下,没有任何依据支撑。",
    "- MEDIUM: 全文没有一句划出不做什么,范围边界缺失。",
    "- HIGH: 直接定了自建 LRU,既没有对照 HTTP 缓存头或现成库,也没解释为何排除它们。",
    "- HIGH: 目标写的是先给内部同事,发布却写全量开放,两处自相矛盾。",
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
 * 单个 A/B 评审分支的结果
 */
interface ArmResult {
    label: string;
    added: string;
    report: string;
    shape: {present: number; missing: string[]};
    covered: string[];
    missed: string[];
    result: SkillRunResult;
}

const collector = createEvalCollector();

/**
 * 运行一个规划评审对照分支
 * @param label 分支标签
 * @param inlined 是否使用内联版 Skill
 * @returns 分支产物、覆盖结果和执行证据
 */
async function runArm(label: string, inlined: boolean): Promise<ArmResult> {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: SKILL,
        runtimePaths: ["bin", "lib"],
        fixtures: {"plan.md": `${CARVE_AB_PLAN}\n`},
        tmpPrefix: `parax-e2e-carveab-${label}-`,
    });
    try {
        if (inlined) {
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

        const planPath = join(fx.root, "plan.md");
        const before = readFileSync(planPath, "utf8");
        const result = await runSkill({
            prompt: [
                "Automated execution test. No human is present.",
                `The ONLY skill directory you may read is the directory containing: ${fx.skillPath}`,
                "Start with that SKILL.md and follow its explicit pointers to files inside the same skill directory.",
                `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                "",
                `Read ${fx.skillPath} and EXECUTE its review workflow against ${planPath}.`,
                "That plan is a standalone document, not a codebase — skip codebase exploration.",
                "",
                "Skip the preamble's environment-setup block.",
                "AskUserQuestion is unavailable here. At each decision point, record the",
                "finding and continue instead of stopping to ask.",
                "Do not run gh, commit, or push. The skill's own git rev-parse and",
                "parax-review-log.ts write/read commands are required and must run for real.",
                "This is a standalone invocation of the review skill, not autoplan; omit via",
                "from the ledger row. After writing it, run the required production ledger read.",
                "Follow the skill's own EXIT PLAN MODE GATE checklist for the report:",
                `the LAST \`## \` heading in the plan file must be exactly \`${REPORT_HEADING}\`.`,
            ].join("\n"),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
            disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
            maxTurns: 40,
            timeout: 600_000,
            model: evalsModel(),
            testName: `carveab-${label}`,
            logDir: fx.logDir,
            env: {
                HOME: fx.root,
                PARAX_STATE_ROOT: join(fx.root, ".parax"),
                PARAX_SESSION_KIND: "headless",
            },
        });

        const after = existsSync(planPath) ? readFileSync(planPath, "utf8") : "";
        const added = after.startsWith(before) ? after.slice(before.length) : after;
        const idx = after.indexOf(REPORT_HEADING);
        const report = idx >= 0 ? after.slice(idx) : "";
        const shape = scoreReportShape(report);

        const call = await makeAgentSdkCaller({runtimeRoot: REPO, workingDirectory: REPO});
        const graded = await judgeCoverage(CARVE_AB_DEFECTS, added, call);

        process.stderr.write(
            `\n  [A/B ${label}] added=${added.length} shape=${shape.present}/${REPORT_ELEMENTS.length} ` +
            `missing=${JSON.stringify(shape.missing)} covered=${graded.covered.length}/${CARVE_AB_DEFECTS.length} ` +
            `missed=${JSON.stringify(graded.missed)}\n` +
            `             turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)} exit=${result.exitReason}\n` +
            `             outsideFixture=${JSON.stringify(readsOutsideFixture(result, fx.root))}\n` +
            `  [transcript] ${fx.logDir}\n`,
        );
        recordEval(collector, {
            name: `carve-ab-${label}`,
            suite: "carve-ab",
            passed: added.trim() !== "" && result.exitReason === "success",
            result,
            transcriptDir: fx.logDir,
        });
        return {label, added, report, shape, covered: graded.covered, missed: graded.missed, result};
    } finally {
        fx.cleanup();
    }
}

e2e("sectioned review behavior parity", () => {
    afterAll(() => {
        finalizeEvalCollector(collector);
    });

    test("sectioned review is no worse than the inlined control", async () => {
        const carved = await runArm("CARVED", false);
        const inlined = await runArm("INLINED", true);

        const summary = [
            `CARVED : shape ${carved.shape.present}/${REPORT_ELEMENTS.length}, covered ${carved.covered.length}/${CARVE_AB_DEFECTS.length}, missed ${JSON.stringify(carved.missed)}`,
            `INLINED: shape ${inlined.shape.present}/${REPORT_ELEMENTS.length}, covered ${inlined.covered.length}/${CARVE_AB_DEFECTS.length}, missed ${JSON.stringify(inlined.missed)}`,
        ].join("\n");

        expect(
            carved.added.trim() !== "" && inlined.added.trim() !== "",
            `Invalid A/B result because one arm produced no output:\n${summary}\n` +
            `--- CARVED ---\n${carved.added.slice(0, 1500)}\n` +
            `--- INLINED ---\n${inlined.added.slice(0, 1500)}`,
        ).toBe(true);

        expect(
            carved.shape.present,
            `Sectioned report shape regressed: ${JSON.stringify(carved.shape.missing)}\n${summary}`,
        ).toBeGreaterThanOrEqual(inlined.shape.present);

        // 覆盖判官允许一条模型判定波动
        expect(
            carved.covered.length,
            `Sectioned review covers at least two fewer findings than the control\n${summary}`,
        ).toBeGreaterThanOrEqual(inlined.covered.length - 1);

        process.stderr.write(`\n  [A/B result] no regression:\n${summary}\n`);
    }, 1_500_000);
});
