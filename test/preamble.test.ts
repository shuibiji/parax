/**
 * @fileoverview preamble 接线校验:声明 preamble-tier 的 skill,正文必须恰有一个
 * {{PREAMBLE}} 占位符,且 frontmatter 的 allowed-tools 授权 AskUserQuestion。读模板源。
 */
import {describe, test, expect} from "bun:test";
import {join} from "node:path";
import {readRepo, preambleWiringGaps, preambleAuqGaps} from "./helpers/skill-invariants";

const facts = readRepo(join(import.meta.dir, ".."));

describe("preamble 接线", () => {
    test("tier 声明 ⟺ 正文恰一个 {{PREAMBLE}}", () => {
        expect(preambleWiringGaps(facts.tmplEntries)).toEqual([]);
    });

    test("声明 tier 的 skill 必授权 AskUserQuestion", () => {
        expect(preambleAuqGaps(facts.tmplEntries)).toEqual([]);
    });
});
