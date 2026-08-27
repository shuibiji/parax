/**
 * @fileoverview 验证 Preamble 层级、占位符和 AskUserQuestion 授权接线
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {preambleAuqGaps, preambleWiringGaps, readRepo} from "./helpers/skill-invariants";

// 模板源码中的仓库事实
const facts = readRepo(join(import.meta.dir, ".."));

describe("Preamble wiring", () => {
    test("matches each tier declaration with exactly one PREAMBLE placeholder", () => {
        expect(preambleWiringGaps(facts.tmplEntries)).toEqual([]);
    });

    test("authorizes AskUserQuestion for every tiered Skill", () => {
        expect(preambleAuqGaps(facts.tmplEntries)).toEqual([]);
    });
});
