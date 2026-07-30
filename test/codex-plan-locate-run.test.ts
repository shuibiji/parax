/**
 * @fileoverview codex 定位计划的接线：它改用共享命令了，但处置口径与别处不同。
 *
 * **原来这里有一段自己 glob 的 bash**，实测会捞到兄弟分支的计划
 * （站在 `b` 上捞到 `wujq-a-b-plan-….md`）。那段已被换成
 * `bin/parax-plan-locate.ts`（消歧逻辑与它自己的测试见 `test/plan-locate.test.ts`），
 * 所以本文件不再抽 bash 真跑 —— 测的对象没了。
 *
 * 现在这里守的是**接线与口径**：
 *
 *  1. 确实换成了共享命令，没留裸 glob
 *  2. `/codex` **可以单独跑** —— `NO_PLAN` 是正当模式而非失败
 *  3. **同分支多份时它问、别处不问** —— 这是有意的不一致，理由必须写在散文里
 *
 * 第 3 条是这份文件的重点。原文曾写着"same rule as plan location everywhere else"，
 * 而别处（autoplan / plan-review / plan-eng-review / implement）全是"取最新，旧的是
 * 被取代的历史，不是可选项"。那句引用指向一个不存在的规则 —— 引用错了比不写更糟，
 * 因为它让读者以为两边一致。真实理由是：别处跑在流水线里、上一步刚写完计划，当前
 * 那份没有歧义；/codex 单独跑时没有这个上下文。
 *
 * 上游没有可对照的实现：它的 `codex` 技能（1596 行）压根不读计划，只审分支 diff
 * （`design-*.md` / `DESIGN=` 零命中）。所以这处口径只能按自己的业务定。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const codex = (): string => readFileSync(join(ROOT, "skills/codex/SKILL.md"), "utf8");

describe("接线：换成了共享定位命令", () => {
    test("调的是 parax-plan-locate.ts", () => {
        expect(codex()).toContain("bin/parax-plan-locate.ts");
    });

    test("没有留下自己 glob 计划文件的裸写法", () => {
        // 留一份裸 glob 就等于留一条绕过消歧的路 —— 兄弟分支的计划会从那里漏进来。
        const text = codex();
        expect(text, "还留着裸 glob").not.toMatch(/ls -t.*-\$\{branch_safe\}-plan-\*\.md/);
        expect(text).not.toMatch(/PLANS=\$\(ls -t/);
    });

    test("三类输出都有处置说明,不许漏掉任何一类", () => {
        // 漏掉哪一类,代理碰上时就得自己发挥。
        const text = codex();
        expect(text).toContain("`NO_PLAN`");
        expect(text).toMatch(/One `PLAN: <path>`/);
        expect(text).toMatch(/Several `PLAN:` lines/);
        expect(text).toMatch(/Any `AMBIGUOUS: <path>/);
    });
});

describe("单独跑是正当模式，不是失败", () => {
    test("NO_PLAN 要静默跳过,并说明不是每次都该有计划", () => {
        const text = codex();
        expect(text).toMatch(/skip this section silently/);
        expect(text).toMatch(/Not every codex run has a plan behind it/);
        expect(text, "没写明它可以脱离流水线单独调用").toMatch(/invokable on its own/);
    });

    test("detached HEAD 也归到 NO_PLAN 这条出口", () => {
        expect(codex()).toMatch(/`NO_PLAN` \(detached HEAD, or no plan on this branch\)/);
    });
});

describe("口径：这里问、别处不问，且写明了为什么", () => {
    test("同分支多份 = 修订链，最新的在第一行", () => {
        // 这是与别处共有的认识:一个分支只跟一份当前计划,旧的是被取代的历史。
        const text = codex();
        expect(text).toMatch(/revision chain/);
        expect(text).toMatch(/`> Continues:`/);
        expect(text).toMatch(/the first line is the\s*current one/);
    });

    test("但这里仍然要问 —— 且给出了真实理由", () => {
        const text = codex();
        expect(text).toMatch(/do not take it silently here/i);
        expect(text, "没写明别处为什么可以自动取").toMatch(
            /Every other locator auto-takes the\s*newest because it runs inside the pipeline/,
        );
        expect(text, "没写明 codex 缺的是什么上下文").toMatch(
            /\/codex has no such context when invoked standalone/,
        );
    });

    test("那句指向不存在规则的错误引用已经删掉", () => {
        // 原文写着 "same rule as plan location everywhere else",而别处全是自动取最新。
        // 引用一个不存在的规则,比不写更糟:读者会以为两边一致,于是不再核对。
        expect(
            codex(),
            "那句错误的交叉引用又回来了 —— 别处并没有'要问'这条规则",
        ).not.toMatch(/same rule as plan location everywhere else/);
    });

    test("别处确实是自动取最新（这条口径差异的另一半）", () => {
        // 只断 codex 一侧是不够的:若哪天别处也改成问,这里的"有意不同"就不成立了,
        // 那段解释也要跟着改。
        for (const skill of ["autoplan", "plan-review", "plan-eng-review", "implement"]) {
            const text = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            // 措辞随共享命令改过一次:现在是 "Several `PLAN:` lines → use the first (newest)"。
            // 判据钉语义不钉旧字面 —— 但仍要能区分"取最新"与"要问"。
            expect(text, `${skill} 不再是"取最新"`).toMatch(/Several `PLAN:` lines → use the first \(newest\)/);
            expect(text, `${skill} 改成要问了 —— codex 那段"有意不同"的解释要跟着改`)
                .not.toMatch(/AskUserQuestion which plan/);
        }
    });

    test("已经认过某份计划的追问不再重复问", () => {
        expect(codex()).toMatch(/already\s*worked against a specific plan[\s\S]{0,120}skip the question/);
    });
});

describe("歧义要标出来，不许混进选项里当普通候选", () => {
    test("AMBIGUOUS 不许静默采用,且要点名撞了谁", () => {
        const text = codex();
        expect(text).toMatch(/Never include it silently/);
        expect(text).toMatch(/label it as ambiguous with the competing branches named/);
    });
});
