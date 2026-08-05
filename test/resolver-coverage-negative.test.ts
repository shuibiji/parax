/**
 * @fileoverview 证明生成器覆盖对账**真的会咬**。
 *
 * `resolver-coverage.test.ts` 断言的是"现在没问题"。一个自己坏掉的对账函数
 * 在一片绿里什么都不验,而正面用例永远发现不了这件事 —— 它们看到的都是空清单,
 * 分不清"没问题"和"没检查"。
 *
 * 所以这里反着来:喂它故意弄坏的登记表,断言它**报得出来、且报的是那一条**。
 * 每条只坏一处,失败信息里必须出现对应的关键词 —— 否则就是碰巧红了。
 *
 * 形状照搬 `carve-section-ordering-negative.test.ts`。
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {checkResolverRegistry} from "./helpers/resolver-coverage-checks.ts";
import {RESOLVER_COVERAGE, type ResolverCoverage} from "./helpers/resolver-coverage-registry.ts";

const ROOT = join(import.meta.dir, "..");

/** 拿真表当底,只改一处 —— 其余保持真实,免得一次红一大片分不清是哪条咬的。 */
function mutate(fn: (rows: ResolverCoverage[]) => void): ResolverCoverage[] {
    const rows = RESOLVER_COVERAGE.map((r) => ({...r, exports: [...r.exports], guards: [...r.guards]}));
    fn(rows);
    return rows;
}

describe("对账函数的反面用例", () => {
    test("先证明真表是干净的 —— 否则下面每条都会碰巧红", () => {
        expect(checkResolverRegistry(ROOT), "真表本身就有失败,反面用例无从判断").toEqual([]);
    });

    test("★ 漏登记一个生成器 → 报「盘上有但表里没有」", () => {
        const rows = mutate((r) => { r.shift(); });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("盘上有生成器但登记表里没有")), f.join("\n")).toBe(true);
    });

    test("★ 表里留了盘上没有的僵尸条目 → 报出来", () => {
        const rows = mutate((r) => {
            r.push({
                file: "scripts/resolvers/gen-does-not-exist.ts", exports: [], guards: [],
                todo: "x".repeat(20), upstream: "unknown",
            });
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("僵尸条目")), f.join("\n")).toBe(true);
    });

    test("★ exports 写得跟盘上不一样 → 报出来", () => {
        // 这条最要紧:exports 过期,「守卫真提到它」那条就拿一个不存在的名字去比,
        // 永远通过 —— 装饰性登记会从这个缝里全部混过去。
        const rows = mutate((r) => { r[0]!.exports = ["genSomethingElse"]; });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("exports 与盘上不一致")), f.join("\n")).toBe(true);
    });

    test("★ 登记的守卫文件不在盘上 → 报出来", () => {
        const rows = mutate((r) => {
            const withGuards = r.find((x) => x.guards.length > 0)!;
            withGuards.guards = ["test/this-file-does-not-exist.test.ts"];
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("登记的守卫文件不在盘上")), f.join("\n")).toBe(true);
    });

    test("★ 装饰性登记（守卫文件存在但压根没提这个生成器）→ 报出来", () => {
        const rows = mutate((r) => {
            const withGuards = r.find((x) => x.guards.length > 0)!;
            // 这个文件真实存在,但它跟任何生成器都无关。
            withGuards.guards = ["test/helpers/resolver-coverage-checks.ts"];
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("登记是装饰性的")), f.join("\n")).toBe(true);
    });

    /*
     * via（经装配器间接守住）不是放行通道。两头都要真的接得上：
     * 装配器要真的用了这个生成器，守卫要真的在走装配器。少一头就还是装饰性登记。
     */
    test("★ via 指向的装配器压根没用这个生成器 → 报出来", () => {
        const rows = mutate((r) => {
            const withVia = r.find((x) => x.via)!;
            // 这个装配器真实存在，但它不 import gen-completeness 之类的开场白段。
            withVia.via = "scripts/resolvers/gen-review-cross-dedup.ts";
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("这条间接路径不通")), f.join("\n")).toBe(true);
    });

    test("★ 守卫文件根本没走 via 那条路径 → 报出来", () => {
        const rows = mutate((r) => {
            const withVia = r.find((x) => x.via)!;
            // 这个测试文件真实存在，但它不调 genPreamble。
            withVia.guards = ["test/scope-drift-contract.test.ts"];
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("并没有在走 via 声明的那条路径")), f.join("\n")).toBe(true);
    });

    test("★ via 指向盘上不存在的文件 → 报出来", () => {
        const rows = mutate((r) => {
            const withVia = r.find((x) => x.via)!;
            withVia.via = "scripts/resolvers/gen-nope.ts";
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("via 指向的装配器不在盘上")), f.join("\n")).toBe(true);
    });

    test("★ 零守卫却不写 todo → 报出来", () => {
        // 自造一条零守卫条目，不从真表里 find —— 真表已经没有零守卫条目了
        // （2026-08-05 补完最后 10 个后归零），依赖它恰好存在，判据会随进度而碎。
        const rows = mutate((r) => {
            const real = r.find((x) => x.guards.length > 0)!;
            real.guards = [];
            real.todo = "   ";
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("没有守卫却也没写 todo")), f.join("\n")).toBe(true);
    });
});
