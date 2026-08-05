/**
 * @fileoverview 生成器覆盖的完整性元守卫。
 *
 * 解决的问题:43 个生成器里有 25 个一条测试都没有,而这件事**没有任何机制会告诉你**——
 * 只有人去数才知道,数完过两天又过期。这里把"谁盯着谁"写成登记表并双向对账,
 * 新加生成器忘了写测试当场红。
 *
 * 形状照搬技能层已有的 `skill-coverage.test.ts` + `skill-coverage-registry.ts`
 * + `skill-coverage-checks.ts`,不另起一套。
 *
 * ## 为什么是棘轮，不是一刀切
 *
 * 直接断言"零欠账"会当场红 25 处,而为了绿只能放松判据 —— 那是这个仓库明令禁止的。
 * 所以用上限:欠账数不许超过 `MAX_UNGUARDED`,补上一个就得把这个数降一格。
 * **降不下来也红** —— 否则上限会永远停在初始值,棘轮就不转了。
 *
 * ## 这一组不承诺什么
 *
 * `guards` 非空只说明有测试提到了那个生成器,**不说明断言够不够**。
 * 够不够要逐个读断言。这里能可靠断言的只有一件事:哪些生成器一个人都没盯。
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {
    checkResolverRegistry,
    discoverResolvers,
    resolversWithoutGuards,
} from "./helpers/resolver-coverage-checks.ts";
import {RESOLVER_COVERAGE} from "./helpers/resolver-coverage-registry.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 当前允许的欠账上限。**只许降,不许升。**
 *
 * 2026-08-05 建表时是 25;补完 preamble 那批后降到 10。
 * 补一个守卫 → 把这个数减一。想加生成器又不写测试 → 下面第一条就红了,
 * 加不进来。
 */
const MAX_UNGUARDED = 10;

describe("生成器覆盖登记表", () => {
    test("★ 登记表与盘上双向对账，且登记不是装饰性的", () => {
        const failures = checkResolverRegistry(ROOT);
        expect(failures, `对账失败 ${failures.length} 条:\n  ${failures.join("\n  ")}`)
            .toEqual([]);
    });

    test("★ 盘上每个生成器都在表里（数量对得上）", () => {
        expect(RESOLVER_COVERAGE.length, "登记条数与盘上生成器数不符")
            .toBe(discoverResolvers(ROOT).length);
    });
});

describe("欠账棘轮：只减不增", () => {
    test("★ 零守卫的生成器不超过上限", () => {
        const unguarded = resolversWithoutGuards();
        expect(
            unguarded.length,
            `零守卫生成器 ${unguarded.length} 个,超过上限 ${MAX_UNGUARDED}。` +
            `新增的生成器必须带守卫。当前清单:\n  ${unguarded.join("\n  ")}`,
        ).toBeLessThanOrEqual(MAX_UNGUARDED);
    });

    test("★ 上限不许停在旧值 —— 补了守卫就得把它降下来", () => {
        // 少了这条,上限会永远停在 25:补了守卫也没人去改这个常数,
        // 棘轮不转,于是"只减不增"变成一句空话。
        const n = resolversWithoutGuards().length;
        expect(
            MAX_UNGUARDED,
            `实际零守卫 ${n} 个,上限还写着 ${MAX_UNGUARDED} —— ` +
            `把 test/resolver-coverage.test.ts 里的 MAX_UNGUARDED 改成 ${n}`,
        ).toBe(n);
    });
});

describe("欠账必须写明欠什么", () => {
    test("★ 每条零守卫的都带 todo，且 todo 不是空话", () => {
        // 允许空理由,豁免名单就会变成垃圾桶 —— 谁都能往里塞一条然后不管。
        const bad = RESOLVER_COVERAGE
            .filter((r) => r.guards.length === 0)
            .filter((r) => (r.todo ?? "").trim().length < 15)
            .map((r) => r.file);
        expect(bad, `这些零守卫条目的 todo 缺失或太短:\n  ${bad.join("\n  ")}`).toEqual([]);
    });
});
