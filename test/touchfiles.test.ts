/**
 * @fileoverview 按 diff 挑付费用例这套机制本身对不对。
 *
 * 两类断言:选择算法的行为(glob、全局依赖优先、逐个匹配),以及一道完整性门——
 * 盘上每个付费用例文件都必须在表里。漏登记的后果是**静默永不被挑中**,
 * 那比多跑几次糟得多,所以这条要硬。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {
    E2E_TOUCHFILES, GLOBAL_TOUCHFILES, detectBaseBranch, getChangedFiles,
    matchGlob, selectTests,
} from "./helpers/touchfiles.ts";

const ROOT = join(import.meta.dir, "..");

describe("glob 匹配", () => {
    test("* 不跨目录分隔符，** 跨", () => {
        expect(matchGlob("skills/plan/SKILL.md", "skills/*/SKILL.md")).toBe(true);
        expect(matchGlob("skills/plan/sections/a.md", "skills/*/SKILL.md")).toBe(false);
        expect(matchGlob("skills/plan/sections/a.md", "skills/plan/**")).toBe(true);
        expect(matchGlob("skills/plan/SKILL.md", "skills/**/SKILL.md")).toBe(true);
    });

    test("点号是字面量，不是任意字符", () => {
        expect(matchGlob("bin/parax-codex.ts", "bin/parax-codex.ts")).toBe(true);
        // 判据必须**只在点号那一位**不同。早先写的是 "binXparax-codexYts",
        // 它在 bin 后面就断了,根本轮不到点号 —— 变异测试证明那条是假绿:
        // 把转义拿掉,它照样通过。
        expect(matchGlob("bin/parax-codexXts", "bin/parax-codex.ts"),
            "点号没被转义,当成了任意字符").toBe(false);
    });

    test("整串锚定，不是子串命中", () => {
        expect(matchGlob("other/skills/plan/SKILL.md", "skills/**")).toBe(false);
        expect(matchGlob("skills/plan/SKILL.md.tmpl", "skills/*/SKILL.md")).toBe(false);
    });
});

describe("按改动挑用例", () => {
    test("命中全局依赖就全跑，并说明是哪个文件触发的", () => {
        const r = selectTests(["test/helpers/session-runner.ts"]);
        expect(r.selected.length).toBe(Object.keys(E2E_TOUCHFILES).length);
        expect(r.skipped).toEqual([]);
        expect(r.reason).toContain("session-runner");
    });

    test("只改某个技能的散文，只挑真驱动它的那些", () => {
        const r = selectTests(["skills/ship/SKILL.md"]);
        expect(r.selected).toContain("test/skill-e2e-ship-nudge.test.ts");
        // 要两个才证明"挑的是一组而不是碰巧一条"。原来第二个是 ship-outward，
        // 它已改名归入免费门（不再登记 touchfiles），换成同样依赖 skills/ship/** 的这条。
        expect(r.selected).toContain("test/skill-e2e-ship-mode-routing.test.ts");
        // 跟 ship 无关的不该被拖下水
        expect(r.selected).not.toContain("test/skill-e2e-auq-format.test.ts");
        expect(r.skipped).toContain("test/skill-e2e-auq-format.test.ts");
        expect(r.reason).toBe("diff");
    });

    test("改了谁都不依赖的文件，一个都不挑", () => {
        const r = selectTests(["README.md"]);
        expect(r.selected).toEqual([]);
        expect(r.skipped.length).toBe(Object.keys(E2E_TOUCHFILES).length);
    });

    test("改动为空时不挑任何用例（而不是悄悄全跑）", () => {
        expect(selectTests([]).selected).toEqual([]);
    });

    test("适配器一改，codex 那批必被挑中", () => {
        expect(selectTests(["bin/parax-codex.ts"]).selected)
            .toContain("test/skill-e2e-codex-real.test.ts");
    });
});

describe("登记完整性", () => {
    test("盘上每个付费用例文件都在表里", () => {
        const onDisk = readdirSync(join(ROOT, "test"))
            .filter((f) => f.startsWith("skill-e2e-") && f.endsWith(".test.ts"))
            .map((f) => `test/${f}`)
            .sort();
        const registered = Object.keys(E2E_TOUCHFILES).sort();
        const missing = onDisk.filter((f) => !registered.includes(f));
        const stale = registered.filter((f) => !onDisk.includes(f));
        expect(missing, "新增付费用例没登记 touchfiles，它将永远不被挑中").toEqual([]);
        expect(stale, "表里登记了盘上不存在的用例文件").toEqual([]);
    });

    test("每条登记至少一个模式，且全局依赖真实存在", () => {
        for (const [name, patterns] of Object.entries(E2E_TOUCHFILES)) {
            expect(patterns.length, `${name} 没声明任何依赖`).toBeGreaterThan(0);
        }
        // 全局依赖里不含 glob 的那些，必须是盘上真文件——写错路径这条就永远不生效
        for (const g of GLOBAL_TOUCHFILES) {
            if (g.includes("*")) { continue; }
            expect(Bun.file(join(ROOT, g)).size, `全局依赖指向不存在的文件: ${g}`).toBeGreaterThan(0);
        }
    });
});

describe("名字与花不花钱必须一致", () => {
    /*
     * 2026-08-08 撞到的**一类**问题,不是一条。
     *
     * test/skill-e2e-ship-outward.test.ts 不花钱、也没有花钱开关,却顶着
     * skill-e2e- 这个"要花钱"的名字,于是两头都错:
     *   - package.json 的 test 按这个名字前缀把它排除在免费测试外,
     *     它那 14 条断言从来没在 `bun run test` 里跑过;
     *   - 它自己没有 evalsEnabled(...) 这个花钱开关,所以 test:gate 和
     *     test:periodic 两档都无条件跑它,白占时间还不产生任何花钱信号。
     *
     * 这里只守一个方向:**叫这个名字,就必须有花钱开关**。
     * 反方向(真花钱却没叫这个名字)故意不守 —— 现有 4 个文件
     * (agent-sdk-runner / e2e-harness / hermetic-wiring / paid-eval-concurrency)
     * 合法地引用了跑代理的那套东西来测它自己,却并不真花钱。
     * 靠读文件分不清"引用它"和"用它花钱",硬写会误伤。
     */
    test("叫 skill-e2e- 的文件必须带花钱开关", () => {
        const noSwitch = readdirSync(join(ROOT, "test"))
            .filter((f) => f.startsWith("skill-e2e-") && f.endsWith(".test.ts"))
            .filter((f) => !readFileSync(join(ROOT, "test", f), "utf8").includes("evalsEnabled("));
        expect(
            noSwitch,
            "顶着要花钱的名字却没有花钱开关：它会在 gate 和 periodic 两档都无条件跑",
        ).toEqual([]);
    });
});

describe("基线与改动清单（真跑 git）", () => {
    test("在本仓库能定出基线 ref", () => {
        expect(detectBaseBranch(ROOT)).toBeTruthy();
    });

    test("★ 不存在的 ref 返回 null，不是空清单", () => {
        // 这条原先断的是 `toEqual([])` —— **把缺陷一起钉死了**。
        // 空清单的意思是「真的没改动」，而 git 失败的意思是「算不出该跑哪些」，
        // 两者结论相反。压成同一个值时，一个打错的 --base 会让
        // scripts/test-select.ts 打印「没有需要跑的」并退 0，
        // 该跑的付费用例被静默跳过。
        expect(getChangedFiles("definitely-not-a-ref-xyz", ROOT)).toBeNull();
    });

    test("★ 真的没改动时返回空数组，不是 null", () => {
        // 反向也要钉住：拿 HEAD 跟自己比，git 成功且没有改动。
        // 少了这条，把 null 和 [] 反过来实现也能过上面那条。
        expect(getChangedFiles("HEAD", ROOT)).toEqual([]);
    });
});
