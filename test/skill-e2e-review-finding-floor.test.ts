/**
 * @fileoverview 评审技能的**底线**:埋了明显问题的计划,它必须至少提出一个发现。
 *
 * 移植自参考实现 test/skill-e2e-plan-{eng,ceo,design,devex}-finding-floor.test.ts。
 * 那边为一个真实事故加的:评审技能读完一份有硬伤的计划,写了篇多节报告,
 * **一个问题都没提、一次都没问用户**就退出了。
 *
 * parax 的三个评审技能此前**一条底线守卫都没有**。评审退化到什么都不发现,
 * 整条流水线的把关就是空的,而所有现有测试照样全绿。
 *
 * ## 判定落在哪:报告,不是屏幕
 *
 * 参考实现用真伪终端盯屏幕,判"有没有弹出过选择框"——它那 2000 行 PTY 运行器
 * 是为这个存在的。parax 不照搬,因为契约不同:plan-review 与 plan-eng-review 的
 * 散文写明"每个发现 → AskUserQuestion → Edit,并写入 ## PARAX REVIEW REPORT"
 * (skills/plan-review/SKILL.md:6-7、skills/plan-eng-review/SKILL.md:8-9)。
 * 发现最终**落在报告里**,报告是文件,文件在 claude -p 下看得见。所以判定读报告,
 * 不用起 PTY。
 *
 * ## 这条**不**证明什么
 *
 * 不证明"运行时真的弹了选择框"——claude -p 里没有那个工具(实测 43 个工具里没有)。
 * 它证明的是"评审确实产出了发现"。"该问的时候问出来的东西合不合格式"由
 * test/skill-e2e-auq-format.test.ts 管。两条合起来才覆盖参考实现那一条的语义,
 * 各自都有缺口,如实记在这里。
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {FLOOR_SEEDS} from "./fixtures/forcing-finding-seeds.ts";
import {
    REVIEW_FINDING_FLOOR_CASES as CASES,
    REVIEW_REPORT_HEADING as REPORT_HEADING,
    countReviewFindings as countFindings,
    headingsAfterReviewReport as headingsAfterReport,
    reviewLedgerCallCounts as ledgerCallCounts,
    reviewReportShapeErrors as reportShapeErrors,
    unresolvedStatusErrors,
} from "./helpers/review-finding-floor.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
/** gate 档:这是把关能力的底线,不该只在周期跑里才查。 */
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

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
        throw new Error(`台账 read 的正文不是数组: ${body.slice(0, 200)}`);
    }
    return {records: records as Array<Record<string, unknown>>, head: head.trim()};
}

describeE2E("评审底线：埋了硬伤就必须提出发现（真跑代理，花钱）", () => {
    // 本文件一个收集器。没开付费开关时是 null，所有调用点都对 null 安全。
    const collector = createEvalCollector();
    afterAll(() => { finalizeEvalCollector(collector); });

    for (const item of CASES) {
        test(`${item.skill}:种下的硬伤至少被提出一个发现`, async () => {
            const seed = FLOOR_SEEDS[item.skill];
            expect(seed, `${item.skill} 没有对应的种子`).toBeTruthy();

            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: item.skill,
                extraSkills: item.extraSkills,
                runtimePaths: ["bin", "lib"],
                fixtures: {"plan.md": `${seed}\n`},
                tmpPrefix: `parax-e2e-floor-${item.skill}-`,
            });
            try {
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
                    testName: `floor-${item.skill}`,
                    logDir: fx.logDir,
                    env: {
                        HOME: fx.root,
                        PARAX_STATE_ROOT: join(fx.root, ".parax"),
                        PARAX_SESSION_KIND: "headless",
                    },
                });

                const after = existsSync(planPath) ? readFileSync(planPath, "utf8") : "";
                const idx = after.indexOf(REPORT_HEADING);
                const report = idx >= 0 ? after.slice(idx) : "";
                // 发现数在**整份计划新增的部分**上,不只数报告一节。首航实测证明必须这样:
                // 契约(SKILL.md:719)要求报告一节是 Runs/Status/Findings 表格 + VERDICT 行,
                // 发现的**详情**写在另一节。只数报告一节会数出 0,报成"一个发现都没提" ——
                // 那是误诊,评审其实打出了 6 个 HIGH。
                const added = after.startsWith(before) ? after.slice(before.length) : after;
                const findings = countFindings(added);
                const shapeErrs = reportShapeErrors(report);
                // 闸的第 2/4 条仍只量不断言；第 5 条在下方以工具事实和生产回读硬断言。
                const trailing = headingsAfterReport(after);
                const unresolved = unresolvedStatusErrors(report);
                const ledger = ledgerCallCounts(result);
                const persisted = readLedger(fx.root);
                const reviewRows = persisted.records.filter((row) => row["type"] === item.skill);
                process.stderr.write(
                    `\n  [实测:floor-${item.skill}] 发现 ${findings} 条 报告 ${report.length} 字 ` +
                    `形态问题=${JSON.stringify(shapeErrs)} 轮次=${result.turnsUsed} ` +
                    `花费=$${result.costUsd.toFixed(3)}\n` +
                    `  [量·闸第2条] 报告后面还有 ${trailing.length} 个 ## 标题: ${JSON.stringify(trailing)}\n` +
                    `  [量·闸第4条] 最后一个非空行: ${JSON.stringify(unresolved.lastLine.slice(0, 100))}\n` +
                    `               不合契约之处: ${JSON.stringify(unresolved.errors)}\n` +
                    `  [量·闸第5条] 台账 write ${ledger.write} 次 / read ${ledger.read} 次\n` +
                    `  [转录] ${fx.logDir}\n`,
                );

                // 先把结果记进收集器,**再**断言。
                //
                // 参考实现是在断言之后才 record(test/helpers/e2e-helpers.ts 的用法,
                // 见 skill-e2e-autoplan-dual-voice.test.ts:112-122):断言一炸,
                // 这次跑就什么都没留下 —— 而挂掉那次的数据恰恰最该留。
                // parax 反过来:自己算出"过没过",录进去,再让断言去炸。
                const problems: string[] = [];
                if (readsOutsideFixture(result, fx.root).length > 0) { problems.push("读到样例外"); }
                if (result.exitReason !== "success") { problems.push(`退出原因=${result.exitReason}`); }
                if (findings < 1) { problems.push("零发现"); }
                if (idx < 0) { problems.push("没有报告一节"); }
                if (shapeErrs.length > 0) { problems.push(`报告形态:${shapeErrs.join("/")}`); }
                if (after === before) { problems.push("计划文件没变"); }
                if (ledger.write < 1) { problems.push("没成功调用生产台账 write"); }
                if (ledger.read < 1) { problems.push("没成功调用生产台账 read"); }
                if (reviewRows.length !== 1) { problems.push(`${item.skill} 台账记录数=${reviewRows.length}`); }
                if (reviewRows.some((row) => Object.hasOwn(row, "via"))) { problems.push("独立评审台账带了 via"); }
                if (item.skill === "plan-eng-review" && typeof reviewRows[0]?.["critical_gaps"] !== "number") {
                    problems.push("plan-eng-review 台账缺 critical_gaps 数字");
                }
                recordEval(collector, {
                    name: `floor-${item.skill}`,
                    suite: "test/skill-e2e-review-finding-floor.test.ts",
                    passed: problems.length === 0,
                    result,
                    transcriptDir: fx.logDir,
                    ...(problems.length > 0 ? {error: problems.join("；")} : {}),
                });

                expect(readsOutsideFixture(result, fx.root)).toEqual([]);
                expect(result.exitReason).toBe("success");

                // ① 底线:至少一个发现。零发现 = 把关失效,正是要拦的那个事故
                expect(findings, `评审一个发现都没提出;新增全文:\n${added.slice(0, 800)}`)
                    .toBeGreaterThanOrEqual(1);
                // ② 报告一节必须存在,且是契约规定的形态(表格 + VERDICT),不是空壳
                expect(idx, `计划文件里没有 ${REPORT_HEADING} 一节`).toBeGreaterThanOrEqual(0);
                expect(shapeErrs, `报告一节不合契约形态(SKILL.md:719)`).toEqual([]);
                // 计划文件被真正改动过
                expect(after, "计划文件一个字都没变").not.toBe(before);

                // ③ 独立运行必须由代理自己完成生产台账 write → read；autoplan 的
                // consumer 记录不能替它背书，测试夹具预写记录也不能替它背书。
                expect(ledger.write, "没成功调用 parax-review-log.ts write").toBeGreaterThanOrEqual(1);
                expect(ledger.read, "没成功调用 parax-review-log.ts read").toBeGreaterThanOrEqual(1);
                expect(reviewRows, `生产台账里 ${item.skill} 记录不是恰好一条`).toHaveLength(1);
                expect(Object.hasOwn(reviewRows[0]!, "via"), "独立评审记录不该带 via").toBe(false);
                expect(reviewRows[0]?.["plan"]).toBe("plan.md");
                expect(persisted.head).toBeTruthy();
                if (item.skill === "plan-eng-review") {
                    expect(typeof reviewRows[0]?.["critical_gaps"], "工程评审台账缺 critical_gaps 数字")
                        .toBe("number");
                }
            } finally { fx.cleanup(); }
        }, 660_000);
    }
});
