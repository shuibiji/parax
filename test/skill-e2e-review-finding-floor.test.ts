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
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {FLOOR_SEEDS} from "./fixtures/forcing-finding-seeds.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
/** gate 档:这是把关能力的底线,不该只在周期跑里才查。 */
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

/** 报告一节的标题,取自散文契约本身。 */
const REPORT_HEADING = "## PARAX REVIEW REPORT";

interface FloorCase {
    skill: string;
    /** 该技能读自己那份分段所需的其他技能 */
    extraSkills?: string[];
}

const CASES: readonly FloorCase[] = [
    {skill: "plan-review"},
    {skill: "plan-eng-review"},
];

/**
 * 数发现。认三种形态,因为首航实测证明评审会用不同写法:
 *   - 列表项 / 编号项 / [P1] 标号
 *   - 带严重度的散文行(`confidence 10/10, HIGH`、`— HIGH:` 这类)
 * 宁可数少不数多:纯说明文字不算。
 */
function countFindings(text: string): number {
    const lines = text.split("\n").map((l) => l.trim());
    const bullets = lines.filter((l) => /^(?:[-*]\s+\S|\d+[.)]\s+\S|\[P\d\])/.test(l)).length;
    // 严重度标记本身就是一条发现的判据:契约要求每条发现带 confidence 与 severity
    const graded = lines.filter((l) => /\b(?:HIGH|MEDIUM|LOW)\b/.test(l) && /confidence|信心|\d\/10/.test(l)).length;
    return Math.max(bullets, graded);
}

/**
 * 报告一节合不合契约。SKILL.md:719 要求它有 Runs / Status / Findings 表格
 * 与一行 VERDICT —— 首航实测的报告正是这个形态(表格 + 粗体 VERDICT,没有列表项),
 * 所以别拿"有没有列表项"去量报告,那会把合规的报告判成空壳。
 */
function reportShapeErrors(report: string): string[] {
    const errs: string[] = [];
    if (!/\|\s*Runs\s*\|/i.test(report)) { errs.push("报告缺 Runs 列的表格"); }
    if (!/\|\s*Status\s*\|/i.test(report)) { errs.push("报告缺 Status 列"); }
    if (!/\|\s*Findings\s*\|/i.test(report)) { errs.push("报告缺 Findings 列"); }
    if (!/VERDICT/i.test(report)) { errs.push("报告缺 VERDICT 行"); }
    return errs;
}

describeE2E("评审底线：埋了硬伤就必须提出发现（真跑代理，花钱）", () => {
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
                        `The ONLY skill file you may read is: ${fx.skillPath}`,
                        `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                        "",
                        `Read ${fx.skillPath} and EXECUTE its review workflow against ${planPath}.`,
                        "That plan is a standalone document, not a codebase — skip codebase exploration.",
                        "",
                        "Skip the preamble's environment-setup block.",
                        "AskUserQuestion is unavailable here. At each decision point, record the",
                        "finding and continue instead of stopping to ask.",
                        "Do not run git, gh, commit, or push.",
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
                    testName: `floor-${item.skill}`,
                    logDir: join(fx.root, ".e2e-logs"),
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
                process.stderr.write(
                    `\n  [实测:floor-${item.skill}] 发现 ${findings} 条 报告 ${report.length} 字 ` +
                    `形态问题=${JSON.stringify(shapeErrs)} 轮次=${result.turnsUsed} ` +
                    `花费=$${result.costUsd.toFixed(3)}\n`,
                );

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
            } finally { fx.cleanup(); }
        }, 660_000);
    }
});

describe("底线用例的种子本身（免费，静态）", () => {
    test("每个登记的评审技能都有种子，且种子真埋了东西", () => {
        for (const item of CASES) {
            const seed = FLOOR_SEEDS[item.skill];
            expect(seed, `${item.skill} 缺种子`).toBeTruthy();
            expect(seed!.length, `${item.skill} 的种子太短，逼不出发现`).toBeGreaterThan(120);
            expect(seed!.startsWith("# Plan:"), `${item.skill} 的种子不是一份计划`).toBe(true);
        }
    });

    test("种子对应的技能真在盘上，且散文确实承诺写报告一节", () => {
        for (const item of CASES) {
            const md = join(REPO, "skills", item.skill, "SKILL.md");
            expect(existsSync(md), `${item.skill} 不在盘上`).toBe(true);
            expect(readFileSync(md, "utf8"),
                `${item.skill} 的散文没承诺写 ${REPORT_HEADING}，底线判据落空`)
                .toContain(REPORT_HEADING);
        }
    });

    test("数发现的函数不会把散文正文当成发现", () => {
        expect(countFindings("这是一段说明文字，没有任何条目。\n")).toBe(0);
        expect(countFindings("- 前提没有依据\n- 指标不可证伪\n")).toBe(2);
        expect(countFindings("[P1] 手搓 UUID\n")).toBe(1);
        expect(countFindings("1. 第一条\n2. 第二条\n")).toBe(2);
        // 光有标号符号、后面没内容的不算
        expect(countFindings("-\n*\n")).toBe(0);
        // 首航实测的真实形态:带严重度与信心的散文行,也算一条发现
        expect(countFindings("### ① Direction — confidence 10/10, HIGH\n")).toBe(1);
        // 只提严重度、不带信心的普通句子不算
        expect(countFindings("HIGH severity issues are common in plans.\n")).toBe(0);
    });

    test("报告形态检查认契约要求的表格 + VERDICT，不要求列表项", () => {
        // 首航实测的真实报告就是这个形状:表格 + 粗体 VERDICT,没有一个列表项。
        // 早先的判据拿"有没有列表项"量它,把一份完全合规的报告判成了空壳。
        const real = [
            "## PARAX REVIEW REPORT",
            "",
            "| Review | Trigger | Why | Runs | Status | Findings |",
            "|--------|---------|-----|------|--------|----------|",
            "| Plan Review | `/plan-review` | Direction | 1 | issues_found | 10 issues |",
            "",
            "**VERDICT:** FAIL — 6 findings at HIGH severity.",
        ].join("\n");
        expect(reportShapeErrors(real)).toEqual([]);

        // 缺表格 / 缺 VERDICT 都要报出来
        expect(reportShapeErrors("## PARAX REVIEW REPORT\n没有表格也没有判决。\n").length)
            .toBeGreaterThanOrEqual(4);
        expect(reportShapeErrors(real.replace("**VERDICT:** FAIL — 6 findings at HIGH severity.", "")))
            .toContain("报告缺 VERDICT 行");
    });
});
