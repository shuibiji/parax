import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    REQUIRED_PLAN_SKILLS,
    SKILL_BEHAVIOR_COVERAGE,
    STANDALONE_MODE_SKILLS,
    type SkillBehaviorCoverage,
    validateSkillBehaviorCoverage,
} from "./helpers/skill-behavior-registry.ts";

const ROOT = join(import.meta.dir, "..");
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

    test("走 Agent SDK 的用例算真代理，不该被判成没跑代理", () => {
        // 判据放宽到两条运行器之后，要确认放宽的那半真的生效：
        // runAgentSdkTest 是验"该问时真调了 AskUserQuestion"的唯一路
        // (`claude -p` 的工具清单里没有那个工具)，只认 runSkill 会把它误判。
        const root = fixture(`test("observes alpha", async () => {
    const asks = [];
    const r = await runAgentSdkTest({canUseTool: async () => { asks.push(1); return {}; }});
    expect(r.exitReason).toBe("success");
    expect(asks.length).toBeGreaterThan(0);
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})])).toEqual([]);
    });

    test("目标用例实际调用的本地 helper 可以提供行为断言", () => {
        const root = fixture(`async function drive() {
    const asks = [];
    const r = await runAgentSdkTest({canUseTool: async () => { asks.push(1); return {}; }});
    expect(r.exitReason).toBe("success");
    expect(asks.length).toBeGreaterThan(0);
}
test("observes alpha", async () => {
    await drive();
});
`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})])).toEqual([]);
    });

    test("放宽后仍要咬：两条运行器都没有的文件照样失败", () => {
        const root = fixture(`test("observes alpha", async () => {
    const r = await somethingElse();
    expect(r.exitReason).toBe("success");
    expect(r.output).toContain("artifact");
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})])).toContain(
            "alpha: agent test block reaches no real agent runner: observes alpha",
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
            "alpha: agent test block reaches no real agent runner: observes alpha",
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

    test("同文件兄弟用例的工具和产物断言不能替目标用例背书", () => {
        const root = fixture(`test("sibling evidence", async () => {
    const result = await runSkill({});
    expect(result.toolCalls).toHaveLength(1);
    expect(result.output).toContain("artifact");
});
test("observes alpha", async () => {
    const result = await runSkill({});
    expect(result.exitReason).toBe("success");
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})])).toContain(
            "alpha: agent test needs assertions from at least two of exitReason/tool/artifact: observes alpha",
        );
    });

    test("同文件兄弟用例的 runSkill 不能替目标用例背书", () => {
        const root = fixture(`test("sibling agent", async () => {
    const result = await runSkill({});
    expect(result.exitReason).toBe("success");
    expect(result.output).toContain("artifact");
});
test("observes alpha", async () => {
    const result = await somethingElse();
    expect(result.exitReason).toBe("success");
    expect(result.output).toContain("artifact");
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})])).toContain(
            "alpha: agent test block reaches no real agent runner: observes alpha",
        );
    });

    test("跨行工具断言算证据，不要求为了元守卫挤成一行", () => {
        const root = fixture(`test("observes alpha", async () => {
    const result = await runSkill({});
    expect(result.exitReason).toBe("success");
    expect(extractParaxCommands(result), "must use production locator")
        .toContain("parax-plan-locate");
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})])).toEqual([]);
    });

    test("autoplan 的消费证据即使手写 direct，也不能冒充 plan-review 直接执行", () => {
        const consumer = SKILL_BEHAVIOR_COVERAGE.find((entry) =>
            entry.skill === "autoplan" &&
            entry.testFile === "test/skill-e2e-autoplan-chain.test.ts"
        );
        expect(consumer, "Autoplan chain evidence is missing").toBeDefined();
        let replaced = false;
        const mutated = SKILL_BEHAVIOR_COVERAGE.map((entry) => {
            if (!replaced && entry.skill === "plan-review" && entry.mode === "direct") {
                replaced = true;
                return {
                    ...entry,
                    testFile: consumer!.testFile,
                    testName: consumer!.testName,
                };
            }
            return entry;
        });
        expect(replaced, "plan-review direct evidence is missing").toBe(true);
        expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
            `plan-review: direct evidence does not directly select this skill: ${consumer!.testName}`,
        );
    });

    test("删掉任一 required-plan 无计划证据都会让业务矩阵失败", () => {
        for (const skill of REQUIRED_PLAN_SKILLS) {
            const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
                !(entry.skill === skill && entry.mode === "missing-plan-blocked")
            );
            expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
                `${skill}: missing no-plan blocked execution coverage`,
            );
        }
    });

    test("required-plan 的拦截证据不能冒充有计划时的 direct 证据", () => {
        for (const skill of REQUIRED_PLAN_SKILLS) {
            const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
                !(entry.skill === skill && entry.mode === "direct")
            );
            expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
                `${skill}: missing direct agent execution coverage`,
            );
        }
    });

    test("只有 pipeline 证据不能冒充 implement 的 standalone", () => {
        const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
            !(entry.skill === "implement" && entry.mode === "standalone")
        );
        expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
            "implement: missing standalone agent execution coverage",
        );
    });

    test("删掉任一双模式 skill 的 pipeline 证据都会让业务矩阵失败", () => {
        for (const skill of STANDALONE_MODE_SKILLS) {
            const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
                !(entry.skill === skill && entry.mode === "pipeline")
            );
            expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
                `${skill}: missing pipeline agent execution coverage`,
            );
        }
    });

    test("删掉一个必需 standalone skill 会让矩阵失败", () => {
        const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
            !(entry.skill === "ship" && entry.mode === "standalone")
        );
        expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
            "ship: missing standalone agent execution coverage",
        );
    });
});
