/**
 * @fileoverview 挑付费用例那个 CLI 的合同 —— 它此前零守卫。
 *
 * 为什么值得守：**这个脚本后面接的是花钱的动作**。它判错一次的代价不是报错，
 * 是一串真跑起来的付费用例。所以守的重点全在「不许静默地跑」：
 *
 *  - 参数打错 → 当场停，不按缺省跑掉一堆钱
 *  - `--tier` 给了非法值 → 当场停
 *  - 没加 `--run` → 只预览，且必须说清「加 --run 才真跑，会花钱」
 *
 * 起子进程测真 CLI，断退出码 + 输出。**绝不走 `--run` 那一支** ——
 * 那一支会真起代理。
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "scripts", "test-select.ts");

function run(...args: string[]): {code: number; out: string; err: string} {
    const r = spawnSync("bun", [CLI, ...args], {
        cwd: ROOT, encoding: "utf8", timeout: 60_000,
        // 明确不带 PARAX_EVALS：即使哪天有人给 --run 加了默认值，这里也起不了付费用例
        env: {...process.env, PARAX_EVALS: ""},
    });
    return {code: r.status ?? -1, out: r.stdout ?? "", err: r.stderr ?? ""};
}

describe("★ 不许静默花钱", () => {
    test("★ 不认识的参数 → 退出码 2，并说出是哪个", () => {
        // 静默按缺省跑掉的代价是一串真付费用例，不是一条报错。
        const r = run("--nope");
        expect(r.code, "打错参数没有非零退出").toBe(2);
        expect(r.err, "没说清是哪个参数不认识").toContain("--nope");
    });

    test("★ --tier 非法值 → 退出码 2，并列出合法值", () => {
        const r = run("--tier", "expensive");
        expect(r.code).toBe(2);
        expect(r.err).toContain("gate");
        expect(r.err).toContain("periodic");
    });

    test("★ 不加 --run 只预览，且明说加了才花钱", () => {
        // 这句提示是最后一道人肉闸。没有它，看到「挑中 N 个」的人
        // 很可能顺手加个 --run 就跑了，不知道那是钱。
        const r = run("--all");
        expect(r.code, "预览不该非零退出").toBe(0);
        expect(r.out, "没提示要加 --run 才真跑").toContain("--run");
        expect(r.out, "没说清那会花钱").toContain("花钱");
    });

    test("★ --all 无视 diff，挑中全部登记的用例", () => {
        const r = run("--all");
        expect(r.code).toBe(0);
        // 数量必须与登记表一致 —— 少挑等于漏跑，多挑等于登记表有僵尸条目
        const m = r.out.match(/挑中 (\d+)\/(\d+) /);
        expect(m, "输出里没有「挑中 N/M」").not.toBeNull();
        expect(m![1], "--all 没有全挑").toBe(m![2]!);
    });

    test("★ --help 退出码 0，且列出全部旗标", () => {
        const r = run("--help");
        expect(r.code).toBe(0);
        for (const f of ["--run", "--all", "--tier", "--base"]) {
            expect(r.out, `帮助里没列 ${f}`).toContain(f);
        }
    });

    test("★ 定不出基线 ref → 退出码 1，不是 0", () => {
        // 退 0 的话调用方会以为「没有需要跑的」，而真相是「算不出该跑哪些」。
        // 两者结论相反。给一个必定不存在的 ref 逼出这条路径。
        const r = run("--base", "refs/heads/definitely-not-a-real-branch-xyz");
        // 断具体退出码，不是「非零」—— 崩溃也是非零，那样这条判据
        // 在处置被拆掉后照样绿（实测过：拆掉后是崩溃，not.toBe(0) 仍通过）。
        expect(r.code, `定不出基线该退 1，实际 ${r.code}。输出：${r.err}`).toBe(1);
        expect(r.err, "没说清这不是「没有改动」").toContain("不是「没有改动」");
        expect(r.out, "不该打印「没有需要跑的」").not.toContain("没有需要跑的");
    });
});
