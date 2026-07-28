/**
 * @fileoverview 退出计划模式那道闸的接线守卫。免费,纯静态。
 *
 * 手法**照抄参考实现** `test/gen-skill-docs.test.ts:3247-3304`
 * （"GSTACK REVIEW REPORT mandatory unresolved-decisions status"）。那边分三层查,
 * 三层这里逐层对齐：
 *
 *   ① 每个**报告消费者**的散文里,强制未决状态的措辞还在
 *   ② 每个**带闸的技能**的产物里,闸的第 4 条在,且明写"不过就是失败"
 *   ③ **生成器源码**里那段强制措辞在,而且旧的软措辞已经删干净
 *
 * 第 ③ 层是这套手法的要害:闸的文本只有一个来源
 * （`scripts/resolvers/gen-exit-plan-mode-gate.ts` 的 `genExitPlanModeGate()`）,
 * 三个技能的产物都是它渲出来的。守产物只能发现"渲坏了",守生成器才能拦住
 * "源头被改软了"。参考实现那条 `expect(src).not.toContain(...)` 正是这个作用 ——
 * 它钉住一段**曾经存在、后来被判定为太软**的旧措辞不许回来。
 *
 * ## 为什么不是真跑代理去验
 *
 * 一度打算真跑技能、读产出的计划文件来验这道闸。参考实现**没有这么做** ——
 * 它对这条契约的全部验证都是静态的,一分钱不花。真跑那条路在参考实现里另有其用
 * （`claude-pty-runner.ts:1085` 的 `assertReviewReportAtBottom` 是 finding-count
 * 用例的**附带**断言,不是这条契约的主守卫）。所以这里按参考实现的分工来。
 *
 * ## 这套**不**证明什么
 *
 * 只证明"该说的话都在、生成器没被改软"。**不证明运行时代理真的执行了这道自检** ——
 * 那需要观测 `ExitPlanMode` 调用,而本机实测三次（$0.48）都没能让代理调用它,
 * SDK 侧能否观测至今未定。缺口如实记在这里,不拿静态覆盖冒充行为覆盖。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync, existsSync} from "node:fs";
import {join} from "node:path";
import {genExitPlanModeGate} from "../scripts/resolvers/gen-exit-plan-mode-gate.ts";

const ROOT = join(import.meta.dir, "..");

/** 带这道闸的技能。取自 `{{EXIT_PLAN_MODE_GATE}}` 的真实消费方,不是我列的。
 *  autoplan **不在此列**：它把该节列进了跳过清单
 *  （skills/autoplan/SKILL.md:700-701 "Section skip list … SKIP these"）。 */
const GATE_SKILLS = ["plan-review", "plan-eng-review", "codex"] as const;

/** 消费 `{{PLAN_FILE_REVIEW_REPORT}}` 的地方（技能骨架或它的分段模板）。 */
const REPORT_CONSUMERS: readonly {skill: string; file: string}[] = [
    {skill: "codex", file: "skills/codex/SKILL.md"},
    {skill: "plan-review", file: "skills/plan-review/sections/review-sections.md"},
    {skill: "plan-eng-review", file: "skills/plan-eng-review/sections/review-sections.md"},
];

const GATE_RESOLVER = join(ROOT, "scripts", "resolvers", "gen-exit-plan-mode-gate.ts");
const REPORT_RESOLVER = join(ROOT, "scripts", "resolvers", "gen-plan-file-review-report.ts");

describe("① 报告消费者的散文里，强制未决状态的措辞还在", () => {
    for (const {skill, file} of REPORT_CONSUMERS) {
        test(`${skill}: ${file} 强制未决状态为报告的最终内容`, () => {
            const p = join(ROOT, file);
            expect(existsSync(p), `${file} 不在盘上 —— 消费方清单该更新了`).toBe(true);
            const content = readFileSync(p, "utf8");
            expect(content, "缺哨兵字样").toContain("NO UNRESOLVED DECISIONS");
            // 光有短语不够,"强制/永不省略"的契约本身必须在
            expect(content, "缺 MANDATORY 契约措辞")
                .toContain("Unresolved-decisions status (MANDATORY");
            expect(content, "缺「永不省略」").toMatch(/never omitted/);
            // \s+ 容忍散文换行
            expect(content, "缺「最终非空行」").toMatch(/final\s+non-whitespace/);
        });
    }
});

describe("② 带闸技能的产物里，闸的第 4 条在且明写不过即失败", () => {
    for (const skill of GATE_SKILLS) {
        test(`${skill}: 闸挡住「未决状态不在最后一行」`, () => {
            const md = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            expect(md, "缺哨兵字样").toContain("NO UNRESOLVED DECISIONS");
            expect(md, "缺第 4 条的判据")
                .toContain("FINAL non-whitespace line is the unresolved-decisions");
            expect(md, "闸不再声明「不过即失败」").toContain("FAILS the gate");
        });
    }

    test("autoplan 不算带闸技能（它把该节列进跳过清单）", () => {
        // 数错过一次：曾把 autoplan 当成第 4 个带闸技能。这条钉住"跳过"这个事实,
        // 哪天 autoplan 改成真执行,这里会红,提醒把它加进 GATE_SKILLS。
        const md = readFileSync(join(ROOT, "skills", "autoplan", "SKILL.md"), "utf8");
        const skipIdx = md.indexOf("Section skip list");
        expect(skipIdx, "找不到跳过清单的引导句").toBeGreaterThan(0);
        const gateIdx = md.indexOf("## EXIT PLAN MODE GATE", skipIdx);
        expect(gateIdx, "跳过清单之后找不到该节的提及").toBeGreaterThan(skipIdx);
        const nextSection = md.indexOf("\n---", skipIdx);
        expect(gateIdx, "该节的提及已跑出跳过清单 —— autoplan 可能改成执行它了")
            .toBeLessThan(nextSection > 0 ? nextSection : md.length);
    });
});

describe("③ 生成器源码：强制措辞在，且软措辞没回来", () => {
    /**
     * 五条自检查在**渲染输出**上，不查源码文本。
     *
     * 源码是模板字符串，里面的反引号被转义成 `\``，于是源码里第 2 条长这样：
     *   Confirm the LAST \`## \` heading ...
     * 拿渲染后的形态（`` `## ` ``）去匹配源码必然落空 —— 我第一版就是这么写的，
     * 当场报红。反过来，"源码里有没有这段话"这个问题，问渲染输出更准：
     * 输出才是代理真正读到的东西。源码层单独留下面那条 not-软措辞 的守卫。
     */
    test("闸的渲染输出带着五条自检与阻断措辞", () => {
        const gate = genExitPlanModeGate();
        expect(gate, "缺第 1 条：写入后 Read 重读").toContain("Read the plan file with the Read tool");
        expect(gate, "缺第 2 条：报告须是最后一个 ## 标题").toContain("the LAST `## ` heading");
        expect(gate, "缺第 3 条：表 + VERDICT")
            .toMatch(/Runs \/ Status \/ Findings table and a VERDICT line/);
        expect(gate, "缺第 4 条：末行是未决状态")
            .toContain("FINAL non-whitespace line is the unresolved-decisions");
        // 真文本是 `parax-review-log.ts write` was called / `parax-review-log.ts read`
        // was run —— 命令连同子命令一起在反引号里，中间隔着换行。
        // 先前写成 "`…ts` write" 是我按印象编的形态，当场报红。
        expect(gate, "缺第 5 条的 write").toContain("`parax-review-log.ts write` was called");
        expect(gate, "缺第 5 条的 read").toContain("`parax-review-log.ts read`");
        expect(gate.indexOf("parax-review-log.ts write"), "write 与 read 的先后被调换了")
            .toBeLessThan(gate.indexOf("parax-review-log.ts read"));
        expect(gate, "闸不再阻断").toContain("do NOT call ExitPlanMode");
        expect(gate, "第 4 条丢了「不过即失败」").toContain("FAILS the gate");
        // 第 5 条的短路条件：丢了会让"无计划文件时也硬要台账"变成误判
        expect(gate, "第 5 条丢了无计划文件时的短路").toContain("this check short-circuits");
        // 五条编号一条不少（防"改写时把某条并进另一条"）
        for (const n of [1, 2, 3, 4, 5]) {
            expect(gate, `第 ${n} 条的编号不见了`).toMatch(new RegExp(`^${n}\\. `, "m"));
        }
    });

    test("第 4 条没有「if applicable」逃生口，软措辞不许回来", () => {
        // 契约原文自己写着 `BLOCKING, no "if applicable" escape`。
        // 参考实现用一条 not.toContain 钉住一段曾被判定太软的旧措辞不许复辟
        // （test/gen-skill-docs.test.ts:3302 挡的是
        //  "absorbs CODEX / CROSS-MODEL / UNRESOLVED lines if applicable"）。
        // parax 当前无该残留（查过全仓 scripts/ 与 skills/），这里钉住它别回来。
        const gate = genExitPlanModeGate();
        const item4Start = gate.indexOf("4. Confirm the report's FINAL");
        const item5Start = gate.indexOf("5. If a plan file is in context");
        expect(item4Start, "第 4 条不见了").toBeGreaterThan(-1);
        expect(item5Start, "第 5 条不见了").toBeGreaterThan(item4Start);

        const item4 = gate.slice(item4Start, item5Start);
        expect(item4, "第 4 条不再自称没有 if applicable 逃生口")
            .toContain('no "if applicable" escape');
        // 第 4 条**自身**不得带上软化限定 —— 第 3 条那句合法的
        // "(CODEX / CROSS-MODEL absorbed if applicable)" 不在这一段里，不会误伤
        expect(item4.includes("if applicable)"),
            `第 4 条里出现了 "if applicable)" 形态的软化限定：${JSON.stringify(item4)}`).toBe(false);

        // 参考实现点名的那段旧软措辞，全仓不得复辟
        const STALE = "absorbs CODEX / CROSS-MODEL / UNRESOLVED lines if applicable";
        for (const f of [GATE_RESOLVER, REPORT_RESOLVER]) {
            expect(readFileSync(f, "utf8").includes(STALE),
                `${f} 里出现了参考实现已判定太软的旧措辞`).toBe(false);
        }
    });

    test("报告生成器带着 MANDATORY 未决状态块", () => {
        const src = readFileSync(REPORT_RESOLVER, "utf8");
        expect(src, "缺 MANDATORY 契约").toContain("Unresolved-decisions status (MANDATORY");
        expect(src, "缺「永不省略」").toMatch(/never omitted/);
        expect(src, "缺哨兵").toContain("NO UNRESOLVED DECISIONS");
        expect(src, "缺「加粗的不算」").toMatch(/bolded one\s+does NOT count/);
    });

    test("三个技能的产物就是生成器渲出来的那一份（逐字）", () => {
        // 闸文本只有一个来源。产物与源头对不上 = 有人手改了产物,或构建没跑。
        const gate = genExitPlanModeGate();
        for (const skill of GATE_SKILLS) {
            const md = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            expect(md.includes(gate),
                `${skill}/SKILL.md 里的闸与 genExitPlanModeGate() 的输出对不上 —— ` +
                `要么产物被手改过,要么忘了重新构建`).toBe(true);
        }
    });
});
