// * @fileoverview 验证按改动选择付费测试的规则
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {
    E2E_TOUCHFILES, GLOBAL_TOUCHFILES, detectBaseBranch, getChangedFiles,
    matchGlob, selectTests,
} from "./helpers/touchfiles.ts";

const ROOT = join(import.meta.dir, "..");

describe("glob matching", () => {
    test("single stars stay within a path segment while double stars cross segments", () => {
        expect(matchGlob("skills/plan/SKILL.md", "skills/*/SKILL.md")).toBe(true);
        expect(matchGlob("skills/plan/sections/a.md", "skills/*/SKILL.md")).toBe(false);
        expect(matchGlob("skills/plan/sections/a.md", "skills/plan/**")).toBe(true);
        expect(matchGlob("skills/plan/SKILL.md", "skills/**/SKILL.md")).toBe(true);
    });

    test("dots are literals rather than wildcard characters", () => {
        expect(matchGlob("bin/parax-codex.ts", "bin/parax-codex.ts")).toBe(true);
        // 判据必须**只在点号那一位**不同。早先写的是 "binXparax-codexYts",
        // 它在 bin 后面就断了,根本轮不到点号 —— 变异测试证明那条是假绿:
        // 把转义拿掉,它照样通过。
        expect(matchGlob("bin/parax-codexXts", "bin/parax-codex.ts"),
            "the dot was treated as a wildcard instead of being escaped").toBe(false);
    });

    test("patterns match the entire path rather than a substring", () => {
        expect(matchGlob("other/skills/plan/SKILL.md", "skills/**")).toBe(false);
        expect(matchGlob("skills/plan/SKILL.md.tmpl", "skills/*/SKILL.md")).toBe(false);
    });
});

describe("change-based test selection", () => {
    test("a global dependency selects every test and identifies the trigger", () => {
        const r = selectTests(["test/helpers/session-runner.ts"]);
        expect(r.selected.length).toBe(Object.keys(E2E_TOUCHFILES).length);
        expect(r.skipped).toEqual([]);
        expect(r.reason).toContain("session-runner");
    });

    test("a prose-only Skill change selects only its actual dependents", () => {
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

    test("an unrelated file selects no tests", () => {
        const r = selectTests(["README.md"]);
        expect(r.selected).toEqual([]);
        expect(r.skipped.length).toBe(Object.keys(E2E_TOUCHFILES).length);
    });

    test("an empty diff selects no tests instead of silently selecting all", () => {
        expect(selectTests([]).selected).toEqual([]);
    });

    test("a Codex adapter change selects the Codex tests", () => {
        expect(selectTests(["bin/parax-codex.ts"]).selected)
            .toContain("test/skill-e2e-codex-real.test.ts");
    });
});

describe("registry completeness", () => {
    test("every paid test on disk is registered", () => {
        const onDisk = readdirSync(join(ROOT, "test"))
            .filter((f) => f.startsWith("skill-e2e-") && f.endsWith(".test.ts"))
            .map((f) => `test/${f}`)
            .sort();
        const registered = Object.keys(E2E_TOUCHFILES).sort();
        const missing = onDisk.filter((f) => !registered.includes(f));
        const stale = registered.filter((f) => !onDisk.includes(f));
        expect(missing, "a paid test is missing from touchfiles and will never be selected").toEqual([]);
        expect(stale, "touchfiles contains a test that does not exist on disk").toEqual([]);
    });

    test("each registration has a pattern and each global dependency exists", () => {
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

describe("test naming matches execution cost", () => {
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
    test("skill-e2e files include the paid-test switch", () => {
        const noSwitch = readdirSync(join(ROOT, "test"))
            .filter((f) => f.startsWith("skill-e2e-") && f.endsWith(".test.ts"))
            .filter((f) => !readFileSync(join(ROOT, "test", f), "utf8").includes("evalsEnabled("));
        expect(
            noSwitch,
            "a paid-test file lacks the cost switch and would run unconditionally in both tiers",
        ).toEqual([]);
    });
});

describe("base refs and changed files through real git", () => {
    test("the repository resolves a base ref", () => {
        expect(detectBaseBranch(ROOT)).toBeTruthy();
    });

    test("a missing ref returns null rather than an empty list", () => {
        // 这条原先断的是 `toEqual([])` —— **把缺陷一起钉死了**。
        // 空清单的意思是「真的没改动」，而 git 失败的意思是「算不出该跑哪些」，
        // 两者结论相反。压成同一个值时，一个打错的 --base 会让
        // scripts/test-select.ts 打印「没有需要跑的」并退 0，
        // 该跑的付费用例被静默跳过。
        expect(getChangedFiles("definitely-not-a-ref-xyz", ROOT)).toBeNull();
    });

    test("a real empty diff returns an empty list rather than null", () => {
        // 反向也要钉住：拿 HEAD 跟自己比，git 成功且没有改动。
        // 少了这条，把 null 和 [] 反过来实现也能过上面那条。
        expect(getChangedFiles("HEAD", ROOT)).toEqual([]);
    });
});
