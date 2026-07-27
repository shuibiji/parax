import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    type SkillBehaviorCoverage,
    validateSkillBehaviorCoverage,
} from "./helpers/skill-behavior-registry.ts";

const fixtures: string[] = [];

function fixture(testSource?: string): string {
    const root = mkdtempSync(join(tmpdir(), "parax-skill-behavior-"));
    fixtures.push(root);
    mkdirSync(join(root, "skills", "alpha"), {recursive: true});
    writeFileSync(join(root, "skills", "alpha", "SKILL.md"), "---\nname: alpha\n---\n");
    if (testSource !== undefined) {
        mkdirSync(join(root, "test"), {recursive: true});
        writeFileSync(join(root, "test", "alpha.test.ts"), testSource);
    }
    return root;
}

function coverage(overrides: Partial<SkillBehaviorCoverage> = {}): SkillBehaviorCoverage {
    return {
        skill: "alpha",
        kind: "cli-integration",
        testFile: "test/alpha.test.ts",
        testName: "observes alpha",
        observable: "alpha exits with the documented state",
        ...overrides,
    };
}

afterEach(() => {
    for (const root of fixtures.splice(0)) rmSync(root, {recursive: true, force: true});
});

describe("skill behavior coverage guard rejects fake evidence", () => {
    test("缺少 skill 登记会失败", () => {
        expect(validateSkillBehaviorCoverage(fixture(), [])).toContain(
            "skill missing behavior coverage: alpha",
        );
    });

    test("同一条证据登记两遍会失败", () => {
        const root = fixture('test("observes alpha", () => expect(1).toBe(1));\n');
        expect(validateSkillBehaviorCoverage(root, [coverage(), coverage()])).toContain(
            "duplicate behavior coverage entry: alpha::test/alpha.test.ts::observes alpha",
        );
    });

    test("同一个 skill 的不同阶段可以各登记一条", () => {
        const root = fixture(
            'test("observes alpha", () => expect(1).toBe(1));\ntest("observes alpha later", () => expect(2).toBe(2));\n',
        );
        expect(validateSkillBehaviorCoverage(root, [
            coverage(),
            coverage({testName: "observes alpha later", observable: "后一阶段的独立观察点"}),
        ])).toEqual([]);
    });

    test("登记指向不存在的测试文件会失败", () => {
        expect(validateSkillBehaviorCoverage(fixture(), [coverage()])).toContain(
            "alpha: missing test file test/alpha.test.ts",
        );
    });

    test("TODO 和 expect(true) 不能冒充行为断言", () => {
        const root = fixture(`test("observes alpha", () => {
    // TODO: replace this placeholder with the real integration
    expect(true).toBe(true);
});\n`);
        const errors = validateSkillBehaviorCoverage(root, [coverage()]);
        expect(errors).toContain("alpha: test is skipped, pending, or TODO: observes alpha");
        expect(errors).toContain(
            "alpha: placeholder expect(true) is not behavioral evidence: observes alpha",
        );
    });

    test("agent 文件没调用 runSkill 会失败", () => {
        const root = fixture(`test("observes alpha", () => {
    const result = {exitReason: "success"};
    const report = "artifact";
    expect(result.exitReason).toBe("success");
    expect(report).toContain("artifact");
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})])).toContain(
            "alpha: agent test file does not call runSkill: test/alpha.test.ts",
        );
    });

    test("同文件里另一个用例跑了代理，不能替这个不跑代理的用例背书", () => {
        // runSkill 只能按整文件找(多数用例把它包进本文件的 drive()/scene() 助手里),
        // 于是同文件里一个同步用例能蹭到那道门——真发生过一次。块级 await 判据补的就是这个。
        const root = fixture(`test("real agent one", async () => {
    const result = await runSkill({});
    expect(result.exitReason).toBe("success");
    expect(result.output).toContain("artifact");
});
test("observes alpha", () => {
    const result = {exitReason: "success"};
    expect(result.exitReason).toBe("success");
    expect("artifact").toContain("artifact");
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})])).toContain(
            "alpha: agent test block never awaits — 它没在跑代理: observes alpha",
        );
    });
});
