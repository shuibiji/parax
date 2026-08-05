/**
 * @fileoverview 花名册加载器的合同 —— 它此前零守卫。
 *
 * 为什么值得守：**这个模块跑在钩子里，钩子跑在用户会话的关键路径上**。
 * 它一抛异常，提问就卡住。而它读的花名册是常改的数据表（加问题、调门型都动它），
 * 所以必须假设那份表随时可能正处于写坏的状态。
 *
 * 承重的是三件事：
 *  1. 加载失败**绝不抛**，退化成「什么都查不到」
 *  2. 模块能加载但形状不对（`getQuestion` 不是函数）也走同一条退路
 *  3. 失败原因要经 `onError` 交出去，否则钩子日志里只剩沉默
 *
 * 失败路径在**隔离的临时目录**里验：拷一份加载器 + 一份坏的花名册，
 * 起子进程跑。绝不动真文件 —— 真文件坏掉会拖垮整个会话。
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {loadQuestionLookup} from "../lib/registry-load.ts";

const ROOT = join(import.meta.dir, "..");

describe("★ 正常路径", () => {
    test("★ 取得的查表函数认得真实登记项", async () => {
        const lookup = await loadQuestionLookup();
        expect(lookup("plan-premises-confirm"), "认不出真实登记的编号 —— 加载器没接上真花名册")
            .toBeDefined();
    });

    test("★ 没登记的编号返回 undefined，不抛", async () => {
        const lookup = await loadQuestionLookup();
        expect(() => lookup("no-such-question-id-xyz")).not.toThrow();
        expect(lookup("no-such-question-id-xyz")).toBeUndefined();
    });

    test("★ 原型链上的名字不算登记（constructor / toString）", async () => {
        // 花名册是普通对象字面量。裸下标取值时这些名字会取到原型上的函数 ——
        // 真值，但没有 door_type，调用方会按「取到了就是登记过」放行，
        // 把一个门型未知的问题自动代答掉。
        const lookup = await loadQuestionLookup();
        for (const name of ["constructor", "toString", "valueOf", "__proto__"]) {
            expect(lookup(name), `原型链上的 ${name} 被当成了登记项`).toBeUndefined();
        }
    });

    test("★ 同一进程内只加载一次（返回同一个函数引用）", async () => {
        // 注意：**这条在正常路径上证明不了缓存** —— ESM 本身就缓存模块，
        // 拆掉 `if (cached)` 后两次调用照样拿到同一个函数引用。
        // 真正能证明缓存的在下面「坏花名册只报一次」那条：失败的 import
        // 不会被 ESM 缓存，没有本模块自己的缓存就会反复重试坏文件。
        const a = await loadQuestionLookup();
        const b = await loadQuestionLookup();
        expect(b).toBe(a);
    });
});

/**
 * 失败路径：隔离的临时目录，拷加载器 + 放一份坏花名册，起子进程。
 *
 * 不能在本进程里验 —— 加载器有进程级缓存，上面几条已经把好的那份缓存住了。
 */
describe("★ 花名册坏掉时不许拖垮钩子", () => {
    function runInTemp(registrySource: string, calls = 1): {code: number; out: string} {
        const dir = mkdtempSync(join(tmpdir(), "parax-registry-load-"));
        try {
            mkdirSync(join(dir, "lib"));
            mkdirSync(join(dir, "scripts"));
            copyFileSync(join(ROOT, "lib", "registry-load.ts"), join(dir, "lib", "registry-load.ts"));
            writeFileSync(join(dir, "scripts", "question-registry.ts"), registrySource);
            const probe = join(dir, "probe.ts");
            writeFileSync(probe, `const CALLS = ${calls};
import {loadQuestionLookup} from "./lib/registry-load.ts";
const errs: string[] = [];
let lookup = await loadQuestionLookup((m) => errs.push(m));
for (let i = 1; i < CALLS; i += 1) { lookup = await loadQuestionLookup((m) => errs.push(m)); }
console.log(JSON.stringify({
    threw: false,
    found: lookup("plan-premises-confirm") !== undefined,
    errCount: errs.length,
    errText: errs.join(" | "),
}));
`);
            const r = spawnSync("bun", [probe], {cwd: dir, encoding: "utf8", timeout: 30_000});
            return {code: r.status ?? -1, out: (r.stdout ?? "") + (r.stderr ?? "")};
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    }

    test("★ 花名册语法错 → 不抛，退化成「什么都查不到」，并交出原因", () => {
        const r = runInTemp("this is not valid typescript {{{\n");
        expect(r.code, `加载器把子进程带崩了 —— 钩子会卡住用户提问。输出：${r.out}`).toBe(0);
        const j = JSON.parse(r.out.trim().split("\n").pop()!);
        expect(j.found, "坏花名册居然「查到」了东西").toBe(false);
        expect(j.errCount, "失败了却没经 onError 交出原因 —— 钩子日志里只剩沉默")
            .toBeGreaterThan(0);
        expect(j.errText, "原因里没提是花名册的问题").toContain("question-registry");
    });

    test("★ 坏花名册只报一次 —— 这条才真的在守缓存", () => {
        // 失败的 import **不会**被 ESM 缓存。没有本模块自己的 `cached`，
        // 每次调用都会重新解析那份坏文件：钩子在关键路径上反复付解析开销，
        // 错误日志也会被同一条原因刷屏。
        const r = runInTemp("this is not valid typescript {{{\n", 3);
        expect(r.code, `子进程崩了：${r.out}`).toBe(0);
        const j = JSON.parse(r.out.trim().split("\n").pop()!);
        expect(j.errCount, `调用 3 次却报了 ${j.errCount} 次 —— 缓存没生效`).toBe(1);
    });

    test("★ 花名册缺 getQuestion → 同样退化，不当成加载成功", () => {
        // 模块能 import，但形状不对。少了这条判断，`mod.getQuestion` 是
        // undefined，调用处会在第一次查表时抛 —— 抛在钩子里。
        const r = runInTemp("export const somethingElse = 1;\n");
        expect(r.code, `形状不对时把子进程带崩了。输出：${r.out}`).toBe(0);
        const j = JSON.parse(r.out.trim().split("\n").pop()!);
        expect(j.found).toBe(false);
        expect(j.errText, "没说清是 getQuestion 缺失").toContain("getQuestion");
    });

    test("★ 花名册正常时，隔离环境里也能查到（证明上面两条不是环境本身坏了）", () => {
        // 守卫的守卫：不加这条的话，临时目录里随便什么原因跑不起来，
        // 上面两条都会「通过」—— 它们断的是「查不到」，而环境坏了也查不到。
        const r = runInTemp(`
export function getQuestion(id: string): unknown {
    return id === "plan-premises-confirm" ? {id, door_type: "two-way"} : undefined;
}
`);
        expect(r.code, `连正常花名册都跑不起来 —— 临时环境本身有问题：${r.out}`).toBe(0);
        const j = JSON.parse(r.out.trim().split("\n").pop()!);
        expect(j.found, "正常花名册也查不到 —— 上面两条的「查不到」说明不了任何事")
            .toBe(true);
        expect(j.errCount, "正常路径不该有错误回调").toBe(0);
    });
});
