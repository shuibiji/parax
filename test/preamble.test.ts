/**
 * @fileoverview 验证 Preamble 层级、占位符和 AskUserQuestion 授权接线
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {
    SKILL_PREAMBLE_TIERS,
    skillPreambleContractErrors,
} from "../scripts/gen-skill-docs.ts";
import {preambleAuqGaps, preambleWiringGaps, readRepo} from "./helpers/skill-invariants";

// 模板源码中的仓库事实
const facts = readRepo(join(import.meta.dir, ".."));

describe("Preamble wiring", () => {
    test("matches the fixed tier assignment for every production Skill", () => {
        const skills = facts.tmplEntries.map(({skill}) => skill).sort();
        expect(Object.keys(SKILL_PREAMBLE_TIERS).sort()).toEqual(skills);
        expect(facts.tmplEntries.flatMap(({skill, content}) =>
            skillPreambleContractErrors(content, skill))).toEqual([]);
    });

    test("rejects a tier mutation and an unregistered Skill", () => {
        const plan = facts.tmplEntries.find(({skill}) => skill === "plan")!;
        const mutated = plan.content.replace("preamble-tier: 2", "preamble-tier: 1");
        expect(mutated).not.toBe(plan.content);
        expect(skillPreambleContractErrors(mutated, "plan"))
            .toContain("plan: expected preamble-tier 2, found 1");
        expect(skillPreambleContractErrors("{{PREAMBLE}}", "invented"))
            .toEqual(["invented: missing fixed preamble assignment"]);
    });

    test("matches each tier declaration with exactly one PREAMBLE placeholder", () => {
        expect(preambleWiringGaps(facts.tmplEntries)).toEqual([]);
    });

    test("authorizes AskUserQuestion for every tiered Skill", () => {
        expect(preambleAuqGaps(facts.tmplEntries)).toEqual([]);
    });
});
