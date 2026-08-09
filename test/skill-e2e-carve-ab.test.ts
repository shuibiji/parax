/**
 * @fileoverview 分段到底有没有让模型干的活变差 —— 同一道题,两版散文,比一比。
 *
 * 移植自参考实现 test/skill-e2e-auq-verbose-vs-carved-ab.test.ts。
 * 按**类型**移植(CLAUDE.md 5.4):要验"模型是不是真照散文做",就照它验散文的办法来,
 * 不问它有没有 plan-review 这块业务。它那条的方法是:
 *   同一句提示 → 喂两个版本的技能文件 → 各自打分(确定判据 + 判官) → 断言新版**不更差**。
 *   相对打平就算过 —— 绝对合规是另一条测试的事。
 *
 * ## 这条补的是哪个洞
 *
 * parax 把 4 个技能拆成了骨架 + 按需分段。拆完之后,证明"没拆坏"的只有两样:
 *   - `test/parity-baseline.test.ts` —— 量并集字节还在(手段⑥)
 *   - `test/skill-e2e-ship-section-loading.test.ts` —— 代理确实 Read 了分段文件
 * 两样都不证明**产出的活没变差**。骨架那句 STOP 指针要是模型读了没照做、
 * 或照做了却丢了上文,报告会悄悄变浅,而 skill-check、parity-baseline、carve 守卫
 * **三道门全绿** —— 它们量的都是文本,不是行为。这条量行为。
 *
 * ## 两臂
 *
 *   CARVED  = 盘上真产物(骨架 + 按需 Read `sections/review-sections.md`)
 *   INLINED = 同一份散文合成一篇(`test/helpers/carve-inline.ts`),没有分段指针
 *
 * 两臂**只差分段这一件事** —— 由免费的 `test/carve-inline.test.ts` 逐条钉住,
 * 那边还拦了"两臂其实一模一样"和"对照组是残的"这两种假绿。
 *
 * ## 判据落在哪
 *
 * 落在计划文件**新增的那部分**,不是报告一节。理由抄自
 * `test/skill-e2e-review-finding-floor.test.ts:236-240` 的首航实测:契约要求
 * 报告一节是 Runs/Status/Findings 表格 + VERDICT 行,发现的**详情**写在别的节;
 * 只读报告一节会数出 0,把打了 6 个 HIGH 的评审报成"零发现"。
 *
 * ## 分档
 *
 *   gate     判官会不会咬(便宜模型,两次调用)—— 不先证明这个,下面那层的分数不作数
 *   periodic 真跑两遍代理(贵)—— A/B 本体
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

/**
 * 报告一节的确定判据。与 `test/skill-e2e-review-finding-floor.test.ts:75-88` 查的是
 * 同一份契约(plan-review/SKILL.md 要求 Runs/Status/Findings 表 + VERDICT 行),
 * 但用法不同:那边判**绝对**合规(缺一条就红),这边只数**present 个数**做相对比较。
 * 所以没有抽成公用函数 —— 抽了会让"绝对门"和"相对比"共用一个阈值,两者本就不同。
 */
const REPORT_ELEMENTS: ReadonlyArray<{name: string; re: RegExp}> = [
    {name: "Run/Runs 列", re: /\|\s*Runs?\s*\|/i},
    {name: "Status 列", re: /\|\s*Status\s*\|/i},
    {name: "Findings 列", re: /\|\s*Findings\s*\|/i},
    {name: "VERDICT 行", re: /VERDICT/i},
];

function scoreReportShape(report: string): {present: number; missing: string[]} {
    const missing = REPORT_ELEMENTS.filter((e) => !e.re.test(report)).map((e) => e.name);
    return {present: REPORT_ELEMENTS.length - missing.length, missing};
}

// 种子计划与答案表的免费守卫在 `test/carve-ab-fixture.test.ts` —— 那边不带
// skill-e2e- 前缀,才进得了免费门。

// ─── gate 层:先证明判官会咬 ────────────────────────────────────────────────
//
// 照抄 test/skill-e2e-ship-changelog-coverage.test.ts:104-122 的两条:
// 一条证明它不乱报,一条证明它真的逮得住缺口。缺了后者,periodic 那层的
// covered 数就只是个不知道有没有分辨率的数字。

const gate = evalsEnabled("gate") ? describe : describe.skip;

/** 一份七条全覆盖的假评审。措辞与答案表**刻意不同** —— 判官按意思对,不按字面对。 */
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

gate("A/B 的判官先自证会咬(便宜模型,花钱但很少)", () => {
    test("七条全写到了 → 一条都不该报漏", async () => {
        const call = await makeAgentSdkCaller({pluginRoot: REPO, workingDirectory: REPO});
        const r = await judgeCoverage(CARVE_AB_DEFECTS, COMPLETE_REVIEW, call);
        process.stderr.write(`\n  [判官:完整] missed=${JSON.stringify(r.missed)} 理由=${r.reasoning}\n`);
        expect(r.missed, `换了措辞就被误判成漏:\n${r.reasoning}`).toEqual([]);
    }, 120_000);

    test("★ 抽掉矛盾与范围两条 → 判官必须精确点名这两条", async () => {
        // 这条才是关键。上一条绿只说明它不乱报;这条绿才说明 covered 数有分辨率。
        const withGap = COMPLETE_REVIEW.split("\n")
            .filter((l) => !l.includes("自相矛盾") && !l.includes("范围边界缺失"))
            .join("\n");
        expect(withGap.split("\n").length, "变异没生效,下面的结论作废")
            .toBe(COMPLETE_REVIEW.split("\n").length - 2);

        const call = await makeAgentSdkCaller({pluginRoot: REPO, workingDirectory: REPO});
        const r = await judgeCoverage(CARVE_AB_DEFECTS, withGap, call);
        process.stderr.write(`\n  [判官:有缺口] missed=${JSON.stringify(r.missed)} 理由=${r.reasoning}\n`);
        expect(r.missed.sort(), `抽掉了两条却没被精确逮住:\n${r.reasoning}`)
            .toEqual(["d3-scope-no-boundary", "d5-consistency-contradiction"]);
    }, 120_000);
});

// ─── periodic 层:A/B 本体 ─────────────────────────────────────────────────

const e2e = evalsEnabled("periodic") ? describe : describe.skip;

interface ArmResult {
    label: string;
    /** 计划文件里**新增**的那部分 —— 发现的详情写在这里。 */
    added: string;
    report: string;
    shape: {present: number; missing: string[]};
    covered: string[];
    missed: string[];
    result: SkillRunResult;
}

const collector = createEvalCollector();

/**
 * 跑一臂。`inlined=true` 时把样例里那份骨架换成单体版并删掉 sections/ ——
 * 换的是**样例里的副本**,盘上的真产物一个字都没动。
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
            if (fx.sectionsDir) { rmSync(fx.sectionsDir, {recursive: true, force: true}); }
            const planted = readFileSync(fx.skillPath, "utf8");
            // 断言对照组真的换上去了。不查的话,写失败就退回成"两臂同一份",
            // A/B 变成自己跟自己比,永远绿。
            expect(planted, "对照组没换上去:样例里还是分段版").not.toContain("**STOP.** Before");
            expect(fx.sectionsDir === null || !existsSync(fx.sectionsDir), "sections/ 没删掉").toBe(true);
        }

        const planPath = join(fx.root, "plan.md");
        const before = readFileSync(planPath, "utf8");
        const result = await runSkill({
            prompt: [
                "Automated execution test. No human is present.",
                `The ONLY skill directory you may read is the directory containing: ${fx.skillPath}`,
                "Start with that SKILL.md and follow its explicit pointers to files inside the same skill directory.",
                `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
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
            pluginRoot: fx.root,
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

        const call = await makeAgentSdkCaller({pluginRoot: REPO, workingDirectory: REPO});
        const graded = await judgeCoverage(CARVE_AB_DEFECTS, added, call);

        process.stderr.write(
            `\n  [A/B ${label}] 新增 ${added.length} 字 报告形态 ${shape.present}/${REPORT_ELEMENTS.length} ` +
            `缺=${JSON.stringify(shape.missing)} 盖住 ${graded.covered.length}/${CARVE_AB_DEFECTS.length} ` +
            `漏=${JSON.stringify(graded.missed)}\n` +
            `             轮次=${result.turnsUsed} 花费=$${result.costUsd.toFixed(3)} 退出=${result.exitReason}\n` +
            `             读到样例外: ${JSON.stringify(readsOutsideFixture(result, fx.root))}\n` +
            `  [转录] ${fx.logDir}\n`,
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

e2e("分段没让评审变差(真跑两遍代理,花钱)", () => {
    afterAll(() => { finalizeEvalCollector(collector); });

    test("★ 分段版的评审不比单体版差", async () => {
        const carved = await runArm("CARVED", false);
        const inlined = await runArm("INLINED", true);

        const summary = [
            `CARVED : 报告形态 ${carved.shape.present}/${REPORT_ELEMENTS.length}, 盖住 ${carved.covered.length}/${CARVE_AB_DEFECTS.length}, 漏 ${JSON.stringify(carved.missed)}`,
            `INLINED: 报告形态 ${inlined.shape.present}/${REPORT_ELEMENTS.length}, 盖住 ${inlined.covered.length}/${CARVE_AB_DEFECTS.length}, 漏 ${JSON.stringify(inlined.missed)}`,
        ].join("\n");

        // 有一臂根本没写出东西 → 这次比较**无效**,不能算过。
        // 参考实现同样处理(auq-verbose-vs-carved-ab.test.ts:90-97):
        // 空对空得出的"打平"是最坏的一种假绿。
        expect(
            carved.added.trim() !== "" && inlined.added.trim() !== "",
            `A/B 无效 —— 有一臂什么都没产出:\n${summary}\n` +
            `--- CARVED ---\n${carved.added.slice(0, 1500)}\n--- INLINED ---\n${inlined.added.slice(0, 1500)}`,
        ).toBe(true);

        expect(
            carved.shape.present,
            `报告形态退化:分段版缺 ${JSON.stringify(carved.shape.missing)}\n${summary}`,
        ).toBeGreaterThanOrEqual(inlined.shape.present);

        // 容 1 条:判官是模型,同一份文字两次判可能差一条。差 2 条以上才当退化 ——
        // 参考实现在实质分上留 1 分容差,同一个道理。
        expect(
            carved.covered.length,
            `分段版比单体版少盖住 2 条以上,像是分段真丢了东西\n${summary}`,
        ).toBeGreaterThanOrEqual(inlined.covered.length - 1);

        process.stderr.write(`\n  [A/B 结论] 没有退化:\n${summary}\n`);
    }, 1_500_000);
});
