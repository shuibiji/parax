// * @fileoverview 验证生成器覆盖对账的反面场景
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {checkResolverRegistry} from "./helpers/resolver-coverage-checks.ts";
import {RESOLVER_COVERAGE, type ResolverCoverage} from "./helpers/resolver-coverage-registry.ts";

const ROOT = join(import.meta.dir, "..");

// 拿真表当底,只改一处 —— 其余保持真实,免得一次红一大片分不清是哪条咬的。
function mutate(fn: (rows: ResolverCoverage[]) => void): ResolverCoverage[] {
    const rows = RESOLVER_COVERAGE.map((r) => ({...r, exports: [...r.exports], guards: [...r.guards]}));
    fn(rows);
    return rows;
}

describe("coverage reconciliation negative cases", () => {
    test("the real registry is clean before running negative cases", () => {
        expect(checkResolverRegistry(ROOT), "the real registry already fails, so negative cases are inconclusive").toEqual([]);
    });

    test("an unregistered generator is reported as present only on disk", () => {
        const rows = mutate((r) => { r.shift(); });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("a generator exists on disk but is absent from the registry")), f.join("\n")).toBe(true);
    });

    test("a stale registry entry is reported", () => {
        const rows = mutate((r) => {
            r.push({
                file: "scripts/resolvers/gen-does-not-exist.ts", exports: [], guards: [],
                todo: "x".repeat(20), upstream: "unknown",
            });
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("stale registry entry")), f.join("\n")).toBe(true);
    });

    test("an export mismatch is reported", () => {
        // 这条最要紧:exports 过期,「守卫真提到它」那条就拿一个不存在的名字去比,
        // 永远通过 —— 装饰性登记会从这个缝里全部混过去。
        const rows = mutate((r) => { r[0]!.exports = ["genSomethingElse"]; });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("registered exports differ from the source file")), f.join("\n")).toBe(true);
    });

    test("a missing registered guard file is reported", () => {
        const rows = mutate((r) => {
            const withGuards = r.find((x) => x.guards.length > 0)!;
            withGuards.guards = ["test/this-file-does-not-exist.test.ts"];
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("a registered guard file does not exist on disk")), f.join("\n")).toBe(true);
    });

    test("a guard that never references its generator is reported", () => {
        const rows = mutate((r) => {
            const withGuards = r.find((x) => x.guards.length > 0)!;
            // 这个文件真实存在,但它跟任何生成器都无关。
            withGuards.guards = ["test/helpers/resolver-coverage-checks.ts"];
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("the registration is decorative")), f.join("\n")).toBe(true);
    });

    /*
     * via（经装配器间接守住）不是放行通道。两头都要真的接得上：
     * 装配器要真的用了这个生成器，守卫要真的在走装配器。少一头就还是装饰性登记。
     */
    test("a via assembler that never uses the generator is reported", () => {
        const rows = mutate((r) => {
            const withVia = r.find((x) => x.via)!;
            // 这个装配器真实存在，但它不 import gen-completeness 之类的开场白段。
            withVia.via = "scripts/resolvers/gen-review-cross-dedup.ts";
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("the indirect coverage path is disconnected")), f.join("\n")).toBe(true);
    });

    test("a guard that does not follow its declared via path is reported", () => {
        const rows = mutate((r) => {
            const withVia = r.find((x) => x.via)!;
            // 这个测试文件真实存在，但它不调 genPreamble。
            withVia.guards = ["test/scope-drift-contract.test.ts"];
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("the guard does not follow the declared via path")), f.join("\n")).toBe(true);
    });

    test("a via reference to a missing file is reported", () => {
        const rows = mutate((r) => {
            const withVia = r.find((x) => x.via)!;
            withVia.via = "scripts/resolvers/gen-nope.ts";
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("the via assembler does not exist on disk")), f.join("\n")).toBe(true);
    });

    test("an unguarded generator without a todo is reported", () => {
        // 自造一条零守卫条目，不从真表里 find —— 真表已经没有零守卫条目了
        // （2026-08-05 补完最后 10 个后归零），依赖它恰好存在，判据会随进度而碎。
        const rows = mutate((r) => {
            const real = r.find((x) => x.guards.length > 0)!;
            real.guards = [];
            real.todo = "   ";
        });
        const f = checkResolverRegistry(ROOT, rows);
        expect(f.some((m) => m.includes("the generator has neither a guard nor a todo")), f.join("\n")).toBe(true);
    });
});
