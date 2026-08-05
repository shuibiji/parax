/**
 * @fileoverview 完成度看板的棘轮。
 *
 * 三条,合起来让"还剩多少"这件事不取决于谁的说法:
 *   1. 每个维度只许降不许升
 *   2. 降了却不改下面的常数**也红** —— 否则常数永远停在初始值,棘轮不转
 *   3. **维度恰好 4 个** —— 想加第五个,这里当场红,必须先问人
 *
 * 第 3 条是关键。此前的活没有终点不是因为做得慢,是因为维度一直在长:
 * 补完 A 发现 B,补完 B 冒出 C,分母一直变,进度永远看不出来。
 * 把维度个数钉死,新发现就只能变成"待人拍板的提案",不能悄悄变成新的活。
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {board, UPSTREAM_PAID_DENSITY} from "./helpers/completion-board.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 四个维度的当前读数。**只许朝完成的方向走。**
 *
 * 2026-08-05 建表时的值。改一处代码让某个数变好了,就来把这里改掉；
 * 不改,第二组测试会红并告诉你该填几。
 */
const RATCHET: {
    生成器零守卫: number;
    未跟gstack比对的生成器: number;
    非生成器零守卫: number;
    付费用例密度下限: number;
} = {
    生成器零守卫: 10,
    未跟gstack比对的生成器: 33,
    非生成器零守卫: 2,
    // 付费密度是下限:不许跌破上游。上游 2026-08-05 实测 149 条 / 54 技能。
    付费用例密度下限: UPSTREAM_PAID_DENSITY,
};

const DIMS = () => board(ROOT);

describe("看板：维度个数封死", () => {
    test("★ 恰好 4 个维度 —— 想加第五个必须先问人", () => {
        // 这条是全部机制的地基。维度能悄悄加,"还剩多少"就永远没有意义。
        expect(
            DIMS().length,
            "维度个数变了。新发现要先变成提案交给人拍板,不能直接变成新的活 —— " +
            "确认要加/删维度之后,再改 test/completion-board.test.ts 里这条断言",
        ).toBe(4);
    });

    test("★ 每个维度都说得出自己的数是怎么算的", () => {
        for (const d of DIMS()) {
            expect(d.source.trim().length, `${d.name}: source 是空的,读数无从复核`)
                .toBeGreaterThan(10);
        }
    });
});

describe("看板：棘轮只许朝完成走", () => {
    test("★ 生成器零守卫不许变多", () => {
        const d = DIMS()[0]!;
        expect(
            d.current,
            `零守卫生成器 ${d.current} 个,超过棘轮 ${RATCHET.生成器零守卫}。` +
            `新增生成器必须带守卫。当前:\n  ${d.items.join("\n  ")}`,
        ).toBeLessThanOrEqual(RATCHET.生成器零守卫);
    });

    test("★ 未比对的生成器不许变多", () => {
        const d = DIMS()[1]!;
        expect(
            d.current,
            `未跟 gstack 比对 ${d.current} 个,超过棘轮 ${RATCHET.未跟gstack比对的生成器}`,
        ).toBeLessThanOrEqual(RATCHET.未跟gstack比对的生成器);
    });

    test("★ 非生成器零守卫不许变多", () => {
        const d = DIMS()[2]!;
        expect(
            d.current,
            `非生成器零守卫 ${d.current} 个,超过棘轮 ${RATCHET.非生成器零守卫}:\n  ${d.items.join("\n  ")}`,
        ).toBeLessThanOrEqual(RATCHET.非生成器零守卫);
    });

    test("★ 付费用例密度不许跌破上游", () => {
        const d = DIMS()[3]!;
        expect(
            d.current,
            `付费用例密度 ${d.current} 条/技能,低于上游 ${UPSTREAM_PAID_DENSITY.toFixed(2)}。` +
            "新增技能必须带上它自己的付费用例,否则密度会被稀释",
        ).toBeGreaterThanOrEqual(Number(UPSTREAM_PAID_DENSITY.toFixed(2)));
    });
});

describe("看板：棘轮必须真的转", () => {
    /*
     * 少了这一组,棘轮常数会永远停在初始值:补了守卫也没人去改它,
     * 于是"只减不增"变成一句空话 —— 数字降了没人知道,涨回去也拦不住。
     */
    test("★ 生成器零守卫的棘轮不许停在旧值", () => {
        const n = DIMS()[0]!.current;
        expect(RATCHET.生成器零守卫, `实际 ${n},棘轮还写着 ${RATCHET.生成器零守卫} —— 改成 ${n}`)
            .toBe(n);
    });

    test("★ 未比对生成器的棘轮不许停在旧值", () => {
        const n = DIMS()[1]!.current;
        expect(RATCHET.未跟gstack比对的生成器, `实际 ${n},棘轮还写着 ${RATCHET.未跟gstack比对的生成器} —— 改成 ${n}`)
            .toBe(n);
    });

    test("★ 非生成器零守卫的棘轮不许停在旧值", () => {
        const n = DIMS()[2]!.current;
        expect(RATCHET.非生成器零守卫, `实际 ${n},棘轮还写着 ${RATCHET.非生成器零守卫} —— 改成 ${n}`)
            .toBe(n);
    });
});
