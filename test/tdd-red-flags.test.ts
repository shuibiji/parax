/**
 * @fileoverview 验证 TDD 红旗、核对清单和例外规则的完整性
 *
 * Tier: gate. Cost: free. Method: static generated-skill contract guards.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");

/**
 * 读取生成的 TDD Skill
 * @returns Skill 正文
 */
const skill = (): string => readFileSync(join(REPO, "skills/tdd/SKILL.md"), "utf8");

/**
 * 提取指定二级章节
 * @param heading 章节标题
 * @returns 章节正文
 */
function section(heading: string): string {
    const text = skill();
    const match = new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m")
        .exec(text);
    if (!match) {
        throw new Error(`Exact section heading not found: ${heading}`);
    }
    const from = match.index;
    let fence: {char: string; len: number} | null = null;
    let index = from + heading.length;
    while (index < text.length) {
        const newline = text.indexOf("\n", index);
        const line = text.slice(index, newline < 0 ? text.length : newline);
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker) {
            const char = marker[1]![0]!;
            const len = marker[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len && marker[2]!.trim() === "") {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
            return text.slice(from, index - 1);
        }
        if (newline < 0) {
            break;
        }
        index = newline + 1;
    }
    return text.slice(from);
}

const FLAGS = "## Red Flags - STOP and Start Over";
const CHECK = "## Verification Checklist";

describe("red flags preserve literal rationalizations", () => {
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
        test(`red flag remains: ${f}`, () => {
            expect(section(FLAGS), `missing red flag: ${f}`).toContain(f);
        });
    }

    test("the red-flag count does not shrink", () => {
        const items = section(FLAGS).split("\n").filter((l) => /^- /.test(l));
        expect(items.length, `red-flag count changed from ${EXPECTED.length} to ${items.length}`).toBe(EXPECTED.length);
    });

    test("the consequence still requires deleting code and starting over", () => {
        // 这一行是整份清单的执行力。松掉之后 13 条红旗只是提醒。
        expect(section(FLAGS), "the delete-code-and-start-over consequence is missing or weakened")
            .toMatch(/\*\*All of these mean: Delete code\. Start over with TDD\.\*\*/);
    });

    test("the section heading itself says STOP and Start Over", () => {
        // 标题松成 "Things to watch" 的话,读者不会当成硬规矩。
        expect(skill(), "the red-flag heading was weakened").toMatch(/^## Red Flags - STOP and Start Over$/m);
    });
});

describe("the verification checklist preserves all eight items", () => {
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
        test(`checklist item remains: ${c}`, () => {
            expect(section(CHECK), `missing checklist item: ${c}`).toContain(c);
        });
    }

    test("the checklist item count does not shrink", () => {
        const items = section(CHECK).split("\n").filter((l) => /^- \[ \] /.test(l));
        expect(items.length, `checklist count changed from ${EXPECTED.length} to ${items.length}`).toBe(EXPECTED.length);
    });

    test("watching failure and checking its reason remain separate items", () => {
        // 合并之后,"跑了一下红了"就算数 —— 而红的原因可能是拼写错误,
        // 那样这个测试根本没在验它声称要验的东西。
        const s = section(CHECK);
        expect(s, "the watch-each-test-fail item is missing").toContain("Watched each test fail before implementing");
        expect(s, "the expected-failure-reason item is missing").toContain("failed for expected reason (feature missing, not typo)");
    });

    test("an incomplete checklist requires restarting TDD", () => {
        // 没有这句,清单就是自评表。
        expect(section(CHECK), "the incomplete-checklist restart rule is missing")
            .toMatch(/Can't check all boxes\? You skipped TDD\. Start over\./);
    });

    test("the checklist runs before marking work complete", () => {
        expect(section(CHECK), "the checklist is no longer a pre-completion gate").toMatch(/Before marking work complete:/);
    });
});

describe("projects without test infrastructure do not masquerade as TDD", () => {
    test("code inspection is not RED and review is not GREEN", () => {
        const command = section("## Test Command");
        expect(command).toContain("the project has no test infrastructure");
        expect(command).toContain("this run is not TDD yet");
        expect(command).toMatch(/code inspection\s+is not RED, and \/review is not GREEN/);
    });

    test("the workflow either installs test infrastructure or labels non-TDD verification", () => {
        const command = section("## Test Command");
        expect(command).toContain("set it up and then start with a real failing test");
        expect(command).toContain("explicitly labeled non-TDD case/review verification");
    });
});

describe("TDD exceptions require explicit approval", () => {
    test("without approval ordinary TDD applies and a configuration verifier is not RED", () => {
        const whenToUse = section("## When to Use");
        expect(whenToUse).toContain("An exception is active only after explicit human approval.");
        expect(whenToUse).toContain("Without that approval, follow ordinary TDD or stop and ask.");
        expect(whenToUse).toContain(
            "A failing configuration verifier is not RED; RED requires a failing automated behavior test.",
        );
    });
});
