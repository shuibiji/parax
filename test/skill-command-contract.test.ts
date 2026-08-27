/**
 * @fileoverview 验证 Skill 文档中的命令调用符合生产解析器合同
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {
    checkCommandContracts,
    CLOSED_SETS,
    discoverSkillDocs,
    extractInvocations,
    summarizeCoverage,
} from "./helpers/skill-command-checks.ts";

// 生产 Skill 文档清单
const ROOT = join(import.meta.dir, "..");
const DOCS = discoverSkillDocs(ROOT);

describe("Skill command invocation contracts", () => {
    test("discovers at least one document", () => {
        expect(DOCS.length).toBeGreaterThan(0);
    });

    test("extracts at least one invocation", () => {
        expect(extractInvocations(ROOT, DOCS).length).toBeGreaterThan(0);
    });

    test("keeps parser coverage above collapse thresholds", () => {
        const coverage = summarizeCoverage(ROOT, DOCS);
        expect(coverage.invocations).toBeGreaterThanOrEqual(200);
        expect(coverage.subcommandsChecked).toBeGreaterThanOrEqual(120);
        expect(coverage.argvChecked).toBeGreaterThanOrEqual(120);
    });

    test("matches every complete argv against its production parser", () => {
        expect(checkCommandContracts(ROOT, DOCS)).toEqual([]);
    });
});

describe("production-owned closed command sets", () => {
    test("provides a non-empty closed set for every registered command", () => {
        const empty = Object.entries(CLOSED_SETS)
            .filter(([, set]) => set.length === 0)
            .map(([command]) => command);
        expect(empty).toEqual([]);
    });

    test("includes the intentional bare question-preference invocation", () => {
        expect(CLOSED_SETS["parax-question-preference"]).toContain("");
    });
});
