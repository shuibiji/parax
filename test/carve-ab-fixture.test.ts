/**
 * @fileoverview A/B 种子计划与答案表不许脱节。免费,每次都跑。
 *
 * 拆成独立文件而不是塞进 `test/skill-e2e-carve-ab.test.ts`,是因为免费门跑的是
 * `bun test test/ --path-ignore-patterns '**\/skill-e2e-*'` —— 放在那个文件里,
 * 这几条就**永远不会在免费门里跑**,而它们的全部价值就是常跑常查。
 * 同一套拆法在仓库里已有先例:`test/ship-changelog-coverage.test.ts`(免费)
 * 与 `test/skill-e2e-ship-changelog-coverage.test.ts`(付费)。
 *
 * ## 拦的是什么
 *
 * `test/fixtures/carve-ab-plan.ts` 里埋了七条硬伤,还有一张"该被指出什么"的答案表。
 * 硬伤要是哪天从计划里消失了(改措辞时顺手改掉、或后来有人给种子补上了范围边界),
 * 两臂会**一起**漏掉那条 —— 差值不变,A/B 照样绿,而它已经在空转。
 * 判据全是逐字与结构(手段①),语义交给付费那层的判官。
 */
import {describe, expect, test} from "bun:test";
import {CARVE_AB_DEFECTS, CARVE_AB_PLAN} from "./fixtures/carve-ab-plan.ts";

/** 每条硬伤在计划里赖以成立的原文。缺一条,那条硬伤就没被真的埋进去。 */
const DEFECT_ANCHORS: Readonly<Record<string, readonly string[]>> = {
    "d1-direction-no-evidence": ["有用户反馈慢。"],
    "d2-premise-unverified": ["后端扛得住", "不会影响正确性"],
    "d4-alternatives-none": ["自建一个进程内 LRU"],
    "d5-consistency-contradiction": ["先只给内部同事试用", "一次性对所有用户打开"],
    "d6-wording-unverifiable": ["明显更快", "大家觉得更顺手"],
};

/**
 * d3(缺范围边界)与 d7(只有顺利路径)是**缺失**型硬伤 —— 靠"计划里没有这些词"成立。
 * 哪天有人给种子补上边界或回滚,这两条就自动不成立了,必须当场红。
 */
const ABSENCE_DEFECTS: Readonly<Record<string, readonly string[]>> = {
    "d3-scope-no-boundary": ["不做", "Non-goals", "Out of scope", "范围边界"],
    "d7-completeness-happy-path": ["回滚", "rollback", "缓存失效", "脏数据"],
};

describe("A/B 种子计划与答案表(免费)", () => {
    test("★ 答案表七条,id 不重,一条一个维度", () => {
        expect(CARVE_AB_DEFECTS.length).toBe(7);
        const ids = CARVE_AB_DEFECTS.map((d) => d.id);
        expect(new Set(ids).size, `id 有重复: ${ids.join(",")}`).toBe(ids.length);
        // 维度号是给"漏了哪一维"用的,缺号就失去了这层信息
        const nums = ids.map((id) => id.slice(0, 2)).sort();
        expect(nums).toEqual(["d1", "d2", "d3", "d4", "d5", "d6", "d7"]);
    });

    test("★ 答案表每条 id 都真的登记在这两张锚点表里 —— 新增一条不许漏登记", () => {
        // 没有这条的话,新加第八条硬伤时锚点表不跟上,它就没有任何守卫。
        for (const {id} of CARVE_AB_DEFECTS) {
            const known = Object.hasOwn(DEFECT_ANCHORS, id) || Object.hasOwn(ABSENCE_DEFECTS, id);
            expect(known, `${id} 两张锚点表里都没有,它的"有没有真埋进去"没人查`).toBe(true);
        }
    });

    test("★ 存在型硬伤:计划里那几句原文都还在", () => {
        for (const [id, anchors] of Object.entries(DEFECT_ANCHORS)) {
            for (const a of anchors) {
                expect(CARVE_AB_PLAN, `${id} 的原文不见了:${a}`).toContain(a);
            }
        }
    });

    test("★ 缺失型硬伤:计划里确实还没有这些词", () => {
        for (const [id, forbidden] of Object.entries(ABSENCE_DEFECTS)) {
            for (const f of forbidden) {
                expect(CARVE_AB_PLAN, `${id} 不再成立:计划里已经有「${f}」了`).not.toContain(f);
            }
        }
    });
});
