/**
 * @fileoverview /tdd 的红旗清单与核对清单 —— 零测试，且 gstack 没有这个技能。
 *
 * ## 它在哪条链上
 *
 * `/tdd` 是 `/implement` 建代码时的**内循环**（`skills/implement/SKILL.md:943-971`）：
 * 有用例文件时把 Given/When/Then 变成验收测试（RED），再跑内层 /tdd 循环；
 * 没有用例文件时就是经典单循环 RED→GREEN→REFACTOR。
 *
 * gstack **没有 tdd 这个技能**（`~/.cache/parax-gstack-ref/tdd` 不存在）。
 *
 * ## 为什么这份清单值得守
 *
 * 红旗那 13 条**每一条都是模型最容易对自己说的话**：
 *
 *   "I already manually tested it"
 *   "Tests after achieve the same purpose"
 *   "It's about spirit not ritual"
 *   "Already spent X hours, deleting is wasteful"
 *   "TDD is dogmatic, I'm being pragmatic"
 *
 * 这些不是抽象原则，是**逐字写下来的自我说服话术**，写下来才拦得住。删掉任意一条，
 * 那句话就重新变成"合理的判断"。
 *
 * 而它们的后果那句只有一行：**"All of these mean: Delete code. Start over with TDD."**
 * —— 松成"注意一下"，整份清单就只是提醒。
 *
 * ## 现状
 *
 * `Red Flags` / `Verification Checklist` / `Red-Green-Refactor` 在 parax 的
 * `test/*.test.ts` 里**各零命中**。已有的两处是别的角度，不碰这两份清单：
 *
 *   `test/skill-e2e-main-workflows.test.ts`      真跑 /implement，验它的动作顺序是先测后码
 *   `test/helpers/skill-coverage-registry.ts:142` 登记 tdd 为 static 类，理由写着
 *                                                 "有没有被应用,由 implement 用例验动作顺序"
 *
 * 也就是说：**"它被应用了没有"有人验，"它写的是什么"没人验** —— 这份补后者。
 *
 * ## 判据形式
 *
 * 红旗与核对项**逐条钉**，并钉住条数 —— 只查"某几条在"的话，删掉其余的不会红。
 *
 * **说清上限**：静态检查认不出不带关键词的改写。
 *
 * Tier: gate · Cost: free · Method: static generated-skill structure and literal contract guards.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/tdd/SKILL.md"), "utf8");

/** 取某一节的正文。到下一个不在围栏里的 `##` 为止。 */
function section(head: string): string {
    const t = skill();
    const m = new RegExp(`^${head.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(t);
    if (!m) { throw new Error(`找不到整行相等的「${head}」—— 小节改名了`); }
    const from = m.index;
    let fence: {char: string; len: number} | null = null;
    let i = from + head.length;
    while (i < t.length) {
        const nl = t.indexOf("\n", i);
        const line = t.slice(i, nl < 0 ? t.length : nl);
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (f) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) { fence = {char, len}; }
            else if (char === fence.char && len >= fence.len && f[2]!.trim() === "") { fence = null; }
        } else if (fence === null && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
            return t.slice(from, i - 1);
        }
        if (nl < 0) { break; }
        i = nl + 1;
    }
    return t.slice(from);
}

const FLAGS = "## Red Flags - STOP and Start Over";
const CHECK = "## Verification Checklist";

describe("红旗：逐字写下来的自我说服话术", () => {
    /**
     * 逐条登记。这些不是抽象原则，是**具体那句话** —— 删掉哪一条，
     * 那句话就重新变成"合理的判断"。
     */
    const EXPECTED = [
        "Code before test",
        "Test after implementation",
        "Test passes immediately",
        "Can't explain why test failed",
        'Tests added "later"',
        'Rationalizing "just this once"',
        '"I already manually tested it"',
        '"Tests after achieve the same purpose"',
        '"It\'s about spirit not ritual"',
        '"Keep as reference" or "adapt existing code"',
        '"Already spent X hours, deleting is wasteful"',
        '"TDD is dogmatic, I\'m being pragmatic"',
        '"This is different because..."',
    ] as const;

    for (const f of EXPECTED) {
        test(`红旗还在：${f}`, () => {
            expect(section(FLAGS), `这条红旗没了: ${f}`).toContain(f);
        });
    }

    test("★ 条数没少 —— 只查「某几条在」的话，删掉其余的不会红", () => {
        const items = section(FLAGS).split("\n").filter((l) => /^- /.test(l));
        expect(items.length, `红旗从 ${EXPECTED.length} 条变成了 ${items.length} 条`).toBe(EXPECTED.length);
    });

    test("★ 后果那句是「删掉代码重来」，不是「注意一下」", () => {
        // 这一行是整份清单的执行力。松掉之后 13 条红旗只是提醒。
        expect(section(FLAGS), "「删掉代码重来」那句没了或被弱化")
            .toMatch(/\*\*All of these mean: Delete code\. Start over with TDD\.\*\*/);
    });

    test("标题本身就写着 STOP and Start Over", () => {
        // 标题松成 "Things to watch" 的话,读者不会当成硬规矩。
        expect(skill(), "红旗那节的标题被改软了").toMatch(/^## Red Flags - STOP and Start Over$/m);
    });
});

describe("核对清单：八条一条不许少", () => {
    const EXPECTED = [
        "Every new function/method has a test",
        "Watched each test fail before implementing",
        "Each test failed for expected reason (feature missing, not typo)",
        "Wrote minimal code to pass each test",
        "All tests pass",
        "Output pristine (no errors, warnings)",
        "Tests use real code (mocks only if unavoidable)",
        "Edge cases and errors covered",
    ] as const;

    for (const c of EXPECTED) {
        test(`核对项还在：${c}`, () => {
            expect(section(CHECK), `这条核对项没了: ${c}`).toContain(c);
        });
    }

    test("★ 条数没少", () => {
        const items = section(CHECK).split("\n").filter((l) => /^- \[ \] /.test(l));
        expect(items.length, `核对项从 ${EXPECTED.length} 条变成了 ${items.length} 条`).toBe(EXPECTED.length);
    });

    test("★ 「看着它失败」与「因为预期的原因失败」是两条，不许合并", () => {
        // 合并之后,"跑了一下红了"就算数 —— 而红的原因可能是拼写错误,
        // 那样这个测试根本没在验它声称要验的东西。
        const s = section(CHECK);
        expect(s, "「看着它失败」这条没了").toContain("Watched each test fail before implementing");
        expect(s, "「失败原因要对」这条没了").toContain("failed for expected reason (feature missing, not typo)");
    });

    test("★ 勾不满就是没做 TDD，要重来", () => {
        // 没有这句,清单就是自评表。
        expect(section(CHECK), "「勾不满就重来」那句没了")
            .toMatch(/Can't check all boxes\? You skipped TDD\. Start over\./);
    });

    test("这道清单卡在「标记完成之前」", () => {
        expect(section(CHECK), "不再是完成前的闸").toMatch(/Before marking work complete:/);
    });
});

describe("没有测试基础设施时不冒充 TDD", () => {
    test("代码检查不叫 RED，/review 不叫 GREEN", () => {
        const command = section("## Test Command");
        expect(command).toContain("the project has no test infrastructure");
        expect(command).toContain("this run is not TDD yet");
        expect(command).toMatch(/code inspection\s+is not RED, and \/review is not GREEN/);
    });

    test("要么先建测试设施跑真实红灯，要么明确按非 TDD 验证", () => {
        const command = section("## Test Command");
        expect(command).toContain("set it up and then start with a real failing test");
        expect(command).toContain("explicitly labeled non-TDD case/review verification");
    });
});
