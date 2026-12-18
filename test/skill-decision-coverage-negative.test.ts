/**
 * @fileoverview 验证决策覆盖守卫拒绝缺项和伪造证据
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    SKILL_DECISION_COVERAGE,
    type CoveredDecision,
    type DecisionCoverage,
    validateDecisionCoverage,
} from "./helpers/skill-decision-coverage.ts";
import {
    discoverLiteralDecisionKeys,
    discoverProductionDecisionKeys,
} from "./helpers/skill-decision-discovery.ts";

const ROOT = join(import.meta.dir, "..");
const fixtures: string[] = [];

/**
 * 创建包含单个决策标记的夹具
 * @returns 夹具根目录
 */
function decisionFixture(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-decision-coverage-"));
    fixtures.push(root);
    mkdirSync(join(root, "skills", "alpha"), {recursive: true});
    writeFileSync(
        join(root, "skills", "alpha", "SKILL.md.tmpl"),
        "---\nname: alpha\n---\n<!-- parax-decision:route:direct -->\n",
    );
    return root;
}

/**
 * 创建缺失覆盖记录
 * @param decision 决策键
 * @returns 缺失记录
 */
function missingDecision(decision: string): DecisionCoverage {
    return {decision, status: "missing", reason: "No behavioral execution reaches this branch."};
}

afterEach(() => {
    for (const root of fixtures.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("production decision coverage guard", () => {
    test("a production-shaped marker with no registry row is rejected", () => {
        const root = decisionFixture();
        const decisions = discoverLiteralDecisionKeys(root);
        expect(decisions).toEqual(["route:alpha:direct"]);
        expect(validateDecisionCoverage(root, decisions, [])).toContain(
            "production decision missing coverage classification: route:alpha:direct",
        );
    });

    test("a registry row with no production decision is rejected", () => {
        expect(validateDecisionCoverage(ROOT, discoverProductionDecisionKeys(), [
            ...SKILL_DECISION_COVERAGE,
            missingDecision("tdd:not-a-production-branch"),
        ])).toContain(
            "decision coverage has no production decision: tdd:not-a-production-branch",
        );
    });

    test("duplicate decision rows are rejected", () => {
        const duplicated = SKILL_DECISION_COVERAGE[0]!;
        expect(validateDecisionCoverage(ROOT, discoverProductionDecisionKeys(), [
            ...SKILL_DECISION_COVERAGE,
            duplicated,
        ])).toContain(`duplicate decision coverage entry: ${duplicated.decision}`);
    });

    test("removing any one classification is rejected", () => {
        const decisions = discoverProductionDecisionKeys();
        const testNames = new Map();
        for (const removed of SKILL_DECISION_COVERAGE) {
            const mutated = SKILL_DECISION_COVERAGE.filter((entry) => entry !== removed);
            expect(validateDecisionCoverage(ROOT, decisions, mutated, testNames)).toContain(
                `production decision missing coverage classification: ${removed.decision}`,
            );
        }
    });

    test("static prose cannot be registered as behavioral evidence", () => {
        const covered = SKILL_DECISION_COVERAGE.find(
            (entry): entry is CoveredDecision => entry.status === "covered",
        )!;
        const mutated = SKILL_DECISION_COVERAGE.map((entry) =>
            entry === covered
                ? {...covered, evidenceKind: "static-prose"} as unknown as DecisionCoverage
                : entry
        );
        expect(validateDecisionCoverage(ROOT, discoverProductionDecisionKeys(), mutated)).toContain(
            `covered decision has non-behavioral evidence: ${covered.decision}`,
        );
    });

    test("a static test cannot be relabelled as agent evidence", () => {
        const covered = SKILL_DECISION_COVERAGE.find(
            (entry): entry is CoveredDecision => entry.status === "covered",
        )!;
        const mutated = SKILL_DECISION_COVERAGE.map((entry) =>
            entry === covered
                ? {
                    ...covered,
                    evidenceKind: "agent-e2e" as const,
                    testFile: "test/skill-command-contract.test.ts",
                    testName: "provides a non-empty closed set for every registered command",
                }
                : entry
        );
        expect(validateDecisionCoverage(ROOT, discoverProductionDecisionKeys(), mutated)).toContain(
            `covered decision is not registered behavioral evidence: ${covered.decision}`,
        );
    });

    test("direct skip and todo tests cannot satisfy covered evidence", () => {
        const covered = SKILL_DECISION_COVERAGE.find(
            (entry): entry is CoveredDecision =>
                entry.status === "covered" && entry.decision === "careful:activation",
        )!;

        for (const disabled of ["skip", "todo"] as const) {
            const root = mkdtempSync(join(tmpdir(), `parax-disabled-evidence-${disabled}-`));
            fixtures.push(root);
            const file = join(root, covered.testFile);
            mkdirSync(join(file, ".."), {recursive: true});
            writeFileSync(
                file,
                `test.${disabled}(${JSON.stringify(covered.testName)}, () => {});\n`,
            );

            expect(validateDecisionCoverage(
                root,
                [covered.decision],
                [covered],
            )).toContain(
                `covered decision test is missing: ${covered.decision} -> ${covered.testFile} :: ${covered.testName}`,
            );
        }
    });

    test("comments, strings, and unrelated calls cannot satisfy covered evidence", () => {
        const covered = SKILL_DECISION_COVERAGE.find(
            (entry): entry is CoveredDecision =>
                entry.status === "covered" && entry.decision === "careful:activation",
        )!;
        const name = JSON.stringify(covered.testName);
        const decoys = [
            `// test(${name}, () => {});\n`,
            `const example = ${JSON.stringify(`test(${name}, () => {});`)};\n`,
            `latest(${name}, () => {});\n`,
            `fakeTest(${name}, () => {});\n`,
            `const names = [${name}]; const other = ["unregistered"]; for (const item of other) { test(item, () => {}); }\n`,
            `describe.skip("disabled", () => { test(${name}, () => {}); });\n`,
        ];

        for (const [index, source] of decoys.entries()) {
            const root = mkdtempSync(join(tmpdir(), `parax-decoy-evidence-${index}-`));
            fixtures.push(root);
            const file = join(root, covered.testFile);
            mkdirSync(join(file, ".."), {recursive: true});
            writeFileSync(file, source);

            expect(validateDecisionCoverage(
                root,
                [covered.decision],
                [covered],
            )).toContain(
                `covered decision test is missing: ${covered.decision} -> ${covered.testFile} :: ${covered.testName}`,
            );
        }
    });

    test("a gated alias must resolve to an enabled test target", () => {
        const covered = SKILL_DECISION_COVERAGE.find(
            (entry): entry is CoveredDecision =>
                entry.status === "covered" && entry.decision === "careful:activation",
        )!;
        const root = mkdtempSync(join(tmpdir(), "parax-gated-evidence-"));
        fixtures.push(root);
        const file = join(root, covered.testFile);
        mkdirSync(join(file, ".."), {recursive: true});
        writeFileSync(
            file,
            `const periodicTest = enabled ? test : test.skip;\n` +
                `periodicTest(${JSON.stringify(covered.testName)}, () => {});\n`,
        );

        expect(validateDecisionCoverage(
            root,
            [covered.decision],
            [covered],
        )).toEqual([]);
    });

    test("covered evidence must name an existing test file and exact test", () => {
        const covered = SKILL_DECISION_COVERAGE.find(
            (entry): entry is CoveredDecision => entry.status === "covered",
        )!;
        const missingFile = SKILL_DECISION_COVERAGE.map((entry) =>
            entry === covered && entry.status === "covered"
                ? {...entry, testFile: "test/not-here.test.ts"}
                : entry
        );
        expect(validateDecisionCoverage(ROOT, discoverProductionDecisionKeys(), missingFile)).toContain(
            `covered decision test file is missing: ${covered.decision} -> test/not-here.test.ts`,
        );

        const missingTest = SKILL_DECISION_COVERAGE.map((entry) =>
            entry === covered && entry.status === "covered"
                ? {...entry, testName: "not a real test"}
                : entry
        );
        expect(validateDecisionCoverage(ROOT, discoverProductionDecisionKeys(), missingTest)).toContain(
            `covered decision test is missing: ${covered.decision} -> ${covered.testFile} :: not a real test`,
        );
    });
});
