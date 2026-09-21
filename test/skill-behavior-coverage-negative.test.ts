/**
 * @fileoverview 验证 Skill 行为覆盖守卫拒绝无效或借用的证据
 */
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

/**
 * 创建最小 Skill 行为覆盖夹具
 * @param testSource 可选测试源码
 * @returns 临时仓库路径
 */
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

/**
 * 创建最小行为覆盖记录
 * @param overrides 记录覆盖值
 * @returns 行为覆盖记录
 */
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
    for (const root of fixtures.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("skill behavior coverage rejects fake evidence", () => {
    test("rejects a Skill without a registry entry", () => {
        expect(validateSkillBehaviorCoverage(fixture(), [])).toContain(
            "skill missing behavior coverage: alpha",
        );
    });

    test("rejects a duplicate evidence entry", () => {
        const root = fixture('test("observes alpha", () => expect(1).toBe(1));\n');
        expect(validateSkillBehaviorCoverage(root, [coverage(), coverage()])).toContain(
            "duplicate behavior coverage entry: alpha::test/alpha.test.ts::observes alpha",
        );
    });

    test("allows separate evidence for distinct Skill stages", () => {
        const root = fixture(
            'test("observes alpha", () => expect(1).toBe(1));\ntest("observes alpha later", () => expect(2).toBe(2));\n',
        );
        expect(validateSkillBehaviorCoverage(root, [
            coverage(),
            coverage({
                testName: "observes alpha later",
                observable: "the later stage has an independent observation",
            }),
        ])).toEqual([]);
    });

    test("rejects a missing test file", () => {
        expect(validateSkillBehaviorCoverage(fixture(), [coverage()])).toContain(
            "alpha: missing test file test/alpha.test.ts",
        );
    });

    test("rejects TODO and expect true placeholders", () => {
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

    test("accepts Agent SDK execution as a real agent runner", () => {
        const root = fixture(`test("observes alpha", async () => {
    const asks = [];
    const result = await runAgentSdkTest({canUseTool: async () => { asks.push(1); return {}; }});
    expect(result.exitReason).toBe("success");
    expect(asks.length).toBeGreaterThan(0);
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})]))
            .toEqual([]);
    });

    test.each(['"Keep the answered TODO choice"', '`Keep the answered TODO choice`'])("accepts business TODO text in %s", (prompt) => {
        const root = fixture(`test("observes alpha", async () => {
    const result = await runAgentSdkTest({prompt: ${prompt}});
    expect(result.exitReason).toBe("success");
    expect(result.output).toContain("artifact");
});`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})]))
            .toEqual([]);
    });

    test.each(["// TODO: implement", "/* FIXME: implement */"])("rejects pending comment %s", (comment) => {
        const root = fixture(`test("observes alpha", async () => {
    ${comment}
    const result = await runAgentSdkTest({});
    expect(result.exitReason).toBe("success");
    expect(result.output).toContain("artifact");
});`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})]))
            .toContain("alpha: test is skipped, pending, or TODO: observes alpha");
    });

    test.each([true, false])("follows only a called imported stage helper, called=%s", (called) => {
        const root = fixture(`import {drive} from "./stage.ts";
test("observes alpha", async () => {
    ${called ? "await drive();" : "await somethingElse();"}
    expect(readFileSync("artifact", "utf8")).toContain("artifact");
});`);
        writeFileSync(join(root, "test", "stage.ts"), `export async function drive() {
    const result = await runAgentSdkTest({});
    expect(result.exitReason).toBe("success");
    expect(result.output).toContain("artifact");
}`);
        const errors = validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})]);
        if (called) {
            expect(errors).toEqual([]);
        } else {
            expect(errors).toContain("alpha: agent test block reaches no real agent runner: observes alpha");
            expect(errors).toContain("alpha: agent test needs assertions from at least two of exitReason/tool/artifact: observes alpha");
        }
    });

    test("accepts assertions reached through a local helper", () => {
        const root = fixture(`async function drive() {
    const asks = [];
    const result = await runAgentSdkTest({canUseTool: async () => { asks.push(1); return {}; }});
    expect(result.exitReason).toBe("success");
    expect(asks.length).toBeGreaterThan(0);
}
test("observes alpha", async () => {
    await drive();
});
`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})]))
            .toEqual([]);
    });

    test("accepts direct Skill selection reached through a local helper", () => {
        const root = fixture(`async function drive() {
    const fx = setupSkillFixture({skillName: "alpha"});
    const result = await runAgentSdkTest({workingDirectory: fx.root});
    expect(result.exitReason).toBe("success");
    expect(result.output).toContain("artifact");
}
test("observes alpha", async () => {
    await drive();
});
`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e", mode: "direct"})]))
            .toEqual([]);
    });

    test("does not borrow direct Skill selection from an unused helper", () => {
        const root = fixture(`function unused() {
    return setupSkillFixture({skillName: "alpha"});
}
test("observes alpha", async () => {
    const result = await runAgentSdkTest({});
    expect(result.exitReason).toBe("success");
    expect(result.output).toContain("artifact");
});
`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e", mode: "direct"})]))
            .toContain("alpha: direct evidence does not directly select this skill: observes alpha");
    });

    test("rejects a file that reaches neither real agent runner", () => {
        const root = fixture(`test("observes alpha", async () => {
    const result = await somethingElse();
    expect(result.exitReason).toBe("success");
    expect(result.output).toContain("artifact");
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})])).toContain(
            "alpha: agent test block reaches no real agent runner: observes alpha",
        );
    });

    test("rejects an agent test without runSkill", () => {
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

    test("does not borrow an await from a sibling test", () => {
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
            "alpha: agent test block never awaits a real agent call: observes alpha",
        );
    });

    test("does not borrow tool and artifact assertions from a sibling test", () => {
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

    test("does not borrow runSkill from a sibling test", () => {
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

    test("accepts a multiline tool assertion", () => {
        const root = fixture(`test("observes alpha", async () => {
    const result = await runSkill({});
    expect(result.exitReason).toBe("success");
    expect(extractParaxCommands(result), "must use strict Plan read")
        .toContain("read-published");
});\n`);
        expect(validateSkillBehaviorCoverage(root, [coverage({kind: "agent-e2e"})]))
            .toEqual([]);
    });

    test("does not treat Autoplan consumer evidence as direct plan review", () => {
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

    test("requires missing-plan evidence for every required-plan Skill", () => {
        for (const skill of REQUIRED_PLAN_SKILLS) {
            const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
                !(entry.skill === skill && entry.mode === "missing-plan-blocked")
            );
            expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
                `${skill}: missing no-plan blocked execution coverage`,
            );
        }
    });

    test("does not treat blocked evidence as direct planned execution", () => {
        for (const skill of REQUIRED_PLAN_SKILLS) {
            const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
                !(entry.skill === skill && entry.mode === "direct")
            );
            expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
                `${skill}: missing direct agent execution coverage`,
            );
        }
    });

    test("does not treat pipeline evidence as standalone Implement evidence", () => {
        const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
            !(entry.skill === "implement" && entry.mode === "standalone")
        );
        expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
            "implement: missing standalone agent execution coverage",
        );
    });

    test("requires pipeline evidence for every dual-mode Skill", () => {
        for (const skill of STANDALONE_MODE_SKILLS) {
            const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
                !(entry.skill === skill && entry.mode === "pipeline")
            );
            expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
                `${skill}: missing pipeline agent execution coverage`,
            );
        }
    });

    test("requires every mandatory standalone Skill", () => {
        const mutated = SKILL_BEHAVIOR_COVERAGE.filter((entry) =>
            !(entry.skill === "ship" && entry.mode === "standalone")
        );
        expect(validateSkillBehaviorCoverage(ROOT, mutated)).toContain(
            "ship: missing standalone agent execution coverage",
        );
    });
});
