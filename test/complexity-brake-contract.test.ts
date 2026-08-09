/**
 * @fileoverview 复杂度刹车 —— 判「切片太大」就**不发实现任务**的那道门。
 *
 * ## 为什么单独立一份
 *
 * 这道门此前**一条守卫都没有**（当场搜过：按标题 `Complexity brake`、
 * 按机制串 `do NOT emit implementation tasks` / `oversized plan` / `narrowing the wedge`
 * 三种搜法，test/ 下全部零命中）。而它的后果是硬的：判定成立就整份计划不发实现任务，
 * 下游 implement 拿不到任务清单。散文被改软或删掉，现有测试一条都不会红。
 *
 * ## 这是 parax 独有的机制，没有上游可对
 *
 * 上游没有这道门 —— 当场搜过（自证过的搜法：已知串 `NEVER_GATE` 命中 5 个文件、
 * 编造串零命中）：`too big to build safely` / `complexity brake` / `scope error` /
 * `narrow the wedge` 在 gstack 全库**零命中**；它那个 "smell test" 是原则清单里的
 * 「两周上手测试」，与切片大小无关。原因也清楚：**gstack 没有 implement 阶段**，
 * 也就没有「发不发实现任务」这件事。所以按用户第 2 条要求「没有就给方案」，
 * 这里守的是 parax 自己定的方案，不是对齐项。
 *
 * ## 判据里那三个无界量词与它的解法
 *
 * 「a large number of modules / several new abstractions / a small set of case」——
 * 三个都无界，而结论是二元的。**不发明阈值**（不同代码库不一样），改成要求
 * **把当时数到的数字写出来**：模糊判断照旧，但变成可审计的判断。
 * 这套做法仓库里已有同款 —— 置信度那段要求「先引用触发这条发现的原文，
 * 才允许把它提升为发现」（`scripts/resolvers/gen-confidence-calibration.ts`）。
 *
 * ## 这一组不证明什么
 *
 * 只证明散文里立了这些条款、且没被改软。**不证明代理运行时真照做** ——
 * 那要真跑代理，属另一层。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 已生成产物与模板都要查:模板是源头,产物是模型真读到的东西。 */
const SOURCES = [
    "skills/plan-eng-review/sections/review-sections.md",
    "skills/plan-eng-review/sections/review-sections.md.tmpl",
];

/** 复杂度刹车那一节。判据必须锚在段内。 */
function brakeBlock(rel: string): string {
    const text = readFileSync(join(ROOT, rel), "utf8");
    const from = text.indexOf("### ⑥ Complexity brake");
    expect(from, `${rel}: 找不到「### ⑥ Complexity brake」这一节`).toBeGreaterThan(-1);
    const to = text.indexOf("\n### ", from + 10);
    return text.slice(from, to === -1 ? text.length : to);
}

describe.each(SOURCES)("复杂度刹车 · %s", (rel) => {
    test("切得到那一节（判据没空转）", () => {
        expect(brakeBlock(rel).length).toBeGreaterThan(200);
    });

    test("★ 判定成立时不许发实现任务 —— 这是这道门的全部作用", () => {
        const b = brakeBlock(rel);
        expect(b, "没写「不发实现任务」").toMatch(/do NOT emit implementation\s+tasks/);
        // 只写「不发」不够:要说清其余发现的任务照常发,否则模型会连别的一起吞掉
        expect(b, "没交代其余发现的任务照常发 —— 模型会连带吞掉")
            .toMatch(/Other findings' tasks are still emitted normally/);
    });

    test("★ 不许被豁免 —— 它是范围错误，不是可接受的风险", () => {
        const b = brakeBlock(rel);
        expect(b, "没写这是范围错误").toMatch(/scope error, not an acceptable risk/);
        expect(b, "没写不许豁免").toMatch(/Do NOT waive this/);
    });

    test("★ 下结论前必须写出数到的三个数 —— 无界量词的解法", () => {
        // 少了这条,「a large number」是 4 还是 40 事后无人知道,
        // 而这道门决定整份计划发不发实现任务。
        const b = brakeBlock(rel);
        expect(b, "没要求先写出观察到的数字").toMatch(/state the three counts you actually observed/i);
        for (const field of ["modules touched", "new abstractions", "cases needed"]) {
            expect(b, `没点名要写 ${field}`).toContain(field);
        }
        expect(b, "没说清为什么要写 —— 少了理由，下一个人会当它是啰嗦删掉")
            .toMatch(/not auditable/);
    });

    test("★ 修法是收窄楔子，不是在这里拆分", () => {
        // 拆分属于 plan 的楔子与 plan-case,写在这里会让评审越权改计划结构。
        const b = brakeBlock(rel);
        expect(b, "没写修法是收窄楔子").toMatch(/narrow(ing)? the (Narrowest )?[Ww]edge/);
        expect(b, "没写拆分不归这里管").toMatch(/Decomposition\s+belongs to plan's wedge/);
    });
});
