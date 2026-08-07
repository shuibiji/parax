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
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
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
    // `Runs?` —— 契约那句是**描述性的**（"a Runs / Status / Findings table"，
    // plan-review/SKILL.md:728），不是逐字模板。实测模型写的表头是
    // `| Run | Status | Findings |`（单数），语义完全对上，只差一个字母。
    // 逐字要求复数会把合规的报告判成不合契约 —— 判据要认列名，不认单复数。
    if (!/\|\s*Runs?\s*\|/i.test(report)) { errs.push("报告缺 Run/Runs 列的表格"); }
    if (!/\|\s*Status\s*\|/i.test(report)) { errs.push("报告缺 Status 列"); }
    if (!/\|\s*Findings\s*\|/i.test(report)) { errs.push("报告缺 Findings 列"); }
    if (!/VERDICT/i.test(report)) { errs.push("报告缺 VERDICT 行"); }
    return errs;
}

// ─────────────────────────────────────────────────────────────────────────────
// EXIT PLAN MODE GATE 的其余条款。契约共 5 条（三份副本逐字相同，由
// test/parity-baseline.test.ts 的"退出计划模式闸"一节守着不漂移）：
//   1. 写入后要用 Read 重读计划文件
//   2. 最后一个 `## ` 标题必须是 `## PARAX REVIEW REPORT`
//   3. 报告要有 Runs/Status/Findings 表 + VERDICT 行  ← 已由上面 reportShapeErrors 断言
//   4. 报告最后一个非空行必须是未决事项状态
//   5. 台账 write 与 read 各至少调用过一次（上下文里有计划文件时）
//
// 下面三个函数覆盖第 2、4、5 条。第 2/4 条仍只测量并打印：我手上没有任何一份
// 完整真报告可以对。现有那份"首航实测"样本（见 reportShapeErrors 的注释）只是
// 为"有没有表格"抄的片段，原始转录已随 cleanup 删除；拿片段的末行形状写断言会假红。
//
// 第 5 条不同：write/read 是离散工具事实，转录和生产 CLI 回读都能直接确认，因此现在
// 硬断言成功 write、成功 read、独立记录无 via，工程评审还必须落 critical_gaps。
// ─────────────────────────────────────────────────────────────────────────────

/** 第 2 条：报告是不是**最后一个** `## ` 标题。返回它后面还有哪些 `## ` 标题。 */
function headingsAfterReport(planBody: string): string[] {
    const idx = planBody.indexOf(REPORT_HEADING);
    if (idx < 0) { return []; }
    const after = planBody.slice(idx + REPORT_HEADING.length);
    return [...after.matchAll(/^## \S.*$/gm)].map((m) => m[0]);
}

/**
 * 第 4 条：报告最后一个非空行是不是未决事项状态。
 * 契约（三份副本逐字相同，见 plan-review/SKILL.md:709 那一节第 4 条）：
 *   必须是**无加粗**的 `NO UNRESOLVED DECISIONS`，
 *   或最后一个 `**UNRESOLVED DECISIONS:**` 块下的一个 bullet；
 *   加粗的哨兵、拖在后面的 CODEX/CROSS-MODEL/VERDICT/散文、或状态缺失，各自都算失败。
 */
function unresolvedStatusErrors(report: string): {lastLine: string; errors: string[]} {
    const lines = report.split("\n").map((l) => l.trimEnd());
    let last = "";
    for (let i = lines.length - 1; i >= 0; i--) {
        if ((lines[i] ?? "").trim() !== "") { last = (lines[i] ?? "").trim(); break; }
    }
    const errs: string[] = [];
    const isPlainSentinel = last === "NO UNRESOLVED DECISIONS";
    const isBulletUnderBlock = /^[-*]\s+\S/.test(last)
        && /\*\*UNRESOLVED DECISIONS:\*\*/.test(report);
    if (!isPlainSentinel && !isBulletUnderBlock) {
        errs.push(`最后一个非空行不是未决事项状态：${JSON.stringify(last.slice(0, 120))}`);
    }
    // 契约点名的三种拖尾，单独报出来，好区分"少了状态"和"状态后面又加了东西"
    if (/^\*\*NO UNRESOLVED DECISIONS\*\*$/.test(last)) { errs.push("哨兵被加粗了（契约要求无加粗）"); }
    if (/VERDICT/i.test(last)) { errs.push("最后一行是 VERDICT（契约点名的拖尾之一）"); }
    if (/CODEX|CROSS-MODEL/i.test(last)) { errs.push("最后一行是 CODEX/CROSS-MODEL（契约点名的拖尾之一）"); }
    return {lastLine: last, errors: errs};
}

/** 第 5 条：转录里**成功执行**的台账 write 与 read 各调用过几次。 */
function ledgerCallCounts(result: SkillRunResult): {write: number; read: number} {
    let write = 0, read = 0;
    for (const call of result.toolCalls) {
        if (call.tool !== "Bash" || call.resultStatus !== "success") { continue; }
        const cmd = String(call.input["command"] ?? "");
        if (/parax-review-log\.ts["']?\s+write\b/.test(cmd)) { write++; }
        if (/parax-review-log\.ts["']?\s+read\b/.test(cmd)) { read++; }
    }
    return {write, read};
}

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

    test("闸第 2 条的量法：报告后面还有 ## 标题就该被数出来", () => {
        const good = "# P\n\n## Goal\nx\n\n## PARAX REVIEW REPORT\n\n| Runs |\n";
        expect(headingsAfterReport(good), "报告已是最后一节，不该数出东西").toEqual([]);

        const bad = `${good}\n## Notes\n后面又加了一节\n`;
        expect(headingsAfterReport(bad)).toEqual(["## Notes"]);

        // 多个拖尾都要报出来，好知道是加了一节还是加了三节
        expect(headingsAfterReport(`${bad}\n## More\nx\n`)).toEqual(["## Notes", "## More"]);
        // 报告之**前**的标题不算
        expect(headingsAfterReport(good).length).toBe(0);
        // 压根没有报告一节时返回空数组，不是抛错（那种情况由另一条断言管）
        expect(headingsAfterReport("# P\n\n## Goal\nx\n")).toEqual([]);
        // `###` 三级标题不算 —— 契约只说 `## `
        expect(headingsAfterReport(`${good}\n### Sub\nx\n`)).toEqual([]);
    });

    test("闸第 4 条的量法：认无加粗哨兵与块下 bullet，拖尾一律报出", () => {
        // 合契约形态一：无加粗哨兵收尾
        const ok1 = "## PARAX REVIEW REPORT\n\n| Runs |\n\n**VERDICT:** FAIL\n\nNO UNRESOLVED DECISIONS\n";
        expect(unresolvedStatusErrors(ok1).errors, "无加粗哨兵收尾应当合格").toEqual([]);
        expect(unresolvedStatusErrors(ok1).lastLine).toBe("NO UNRESOLVED DECISIONS");

        // 合契约形态二：块下的一个 bullet 收尾
        const ok2 = "## PARAX REVIEW REPORT\n\n**UNRESOLVED DECISIONS:**\n\n- 缓存容量待定\n";
        expect(unresolvedStatusErrors(ok2).errors, "块下 bullet 收尾应当合格").toEqual([]);

        // 契约点名的三种拖尾
        const tailVerdict = "## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS\n\n**VERDICT:** FAIL\n";
        expect(unresolvedStatusErrors(tailVerdict).errors).toContain("最后一行是 VERDICT（契约点名的拖尾之一）");
        const tailCodex = "## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS\n\nCODEX absorbed: 2\n";
        expect(unresolvedStatusErrors(tailCodex).errors)
            .toContain("最后一行是 CODEX/CROSS-MODEL（契约点名的拖尾之一）");
        // 加粗哨兵：既要报"加粗了"，**也必须不被当成合格形态**。
        // 只断言前者不够 —— 变异验证实测：把 isPlainSentinel 改成剥掉 `*` 再比，
        // 函数就把加粗哨兵当合格了，而"加粗了"那句照样会报，测试照样通过。
        // 所以这里必须钉住"它没被认成合格"这一面。
        const bolded = "## PARAX REVIEW REPORT\n\n**NO UNRESOLVED DECISIONS**\n";
        const boldedErrs = unresolvedStatusErrors(bolded).errors;
        expect(boldedErrs).toContain("哨兵被加粗了（契约要求无加粗）");
        expect(boldedErrs.some((e) => e.startsWith("最后一个非空行不是未决事项状态")),
            `加粗哨兵被当成了合格形态；实际报出的是 ${JSON.stringify(boldedErrs)}`).toBe(true);

        // 状态整个缺失
        expect(unresolvedStatusErrors("## PARAX REVIEW REPORT\n\n| Runs |\n").errors.length)
            .toBeGreaterThanOrEqual(1);
        // bullet 但报告里没有那个块 → 不算合格（防"随便一条列表项就蒙过去"）
        expect(unresolvedStatusErrors("## PARAX REVIEW REPORT\n\n- 随便一条\n").errors.length)
            .toBeGreaterThanOrEqual(1);
        // 尾部空行不影响判定
        expect(unresolvedStatusErrors(`${ok1}\n\n   \n`).errors).toEqual([]);
    });

    test("闸第 5 条的量法：只数台账的 write/read，别的 bash 命令不算", () => {
        const bash = (command: string, resultStatus: "success" | "error" = "success") =>
            ({tool: "Bash", input: {command}, resultStatus, output: ""});
        const fake = {toolCalls: [
            bash("bun bin/parax-review-log.ts read"),
            bash("echo 'x' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write"),
            bash('echo x | bun "/tmp/plugin/bin/parax-review-log.ts" write\nbun "/tmp/plugin/bin/parax-review-log.ts" read'),
            bash("bun bin/parax-review-log.ts read"),
            bash("git status"),
            bash("bun bin/parax-learning.ts search"),
        ]} as unknown as SkillRunResult;
        expect(ledgerCallCounts(fake)).toEqual({write: 2, read: 3});
        expect(ledgerCallCounts({toolCalls: [
            bash("bun bin/parax-review-log.ts read", "error"),
            bash("echo x | bun bin/parax-review-log.ts write", "error"),
        ]} as unknown as SkillRunResult), "失败命令不能冒充完成 write/read")
            .toEqual({write: 0, read: 0});

        // 非 Bash 工具不算，哪怕入参里刚好有这串字
        const notBash = {toolCalls: [
            {tool: "Write", input: {file_path: "/x", content: "parax-review-log.ts write"},
             resultStatus: "success" as const, output: ""},
        ]} as unknown as SkillRunResult;
        expect(ledgerCallCounts(notBash)).toEqual({write: 0, read: 0});

        // 一次都没调时是零，不是抛错
        expect(ledgerCallCounts({toolCalls: []} as unknown as SkillRunResult)).toEqual({write: 0, read: 0});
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
