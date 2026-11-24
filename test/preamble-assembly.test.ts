/**
 * @fileoverview 验证公共前言两个等级的组成、顺序、空段处理和构建时简洁模式
 */
import {describe, expect, test} from "bun:test";
import {RESOLVERS, type ExplainLevel} from "../scripts/resolvers";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";
import {genRoutingInjection} from "../scripts/resolvers/preamble/gen-routing-injection.ts";
import {genSlugSetup} from "../scripts/resolvers/preamble/gen-slug-setup.ts";

const RUNTIME_ROOT = "${PARAX_ROOT}";
const BIN = "${PARAX_ROOT}/bin/";

/**
 * 通过组装入口生成前言
 * @param tier 前言等级
 * @param options 简洁模式、模型和宿主
 * @returns 完整前言
 */
function preamble(tier: number, options: {explainLevel?: ExplainLevel; model?: string; host?: string} = {}): string {
    return genPreamble(tier, RUNTIME_ROOT, BIN, "review", options.explainLevel ?? "default", "model" in options ? options.model : "claude", options.host);
}

/**
 * 按代码块之外的二级标题把前言切成小节
 * @param output 前言文字
 * @returns 依次排列的标题和正文
 */
function sections(output: string): Array<{heading: string; body: string}> {
    const result: Array<{heading: string; body: string}> = [];
    let fence = false;
    for (const line of output.split("\n")) {
        if (/^ {0,3}(`{3,}|~{3,})/.test(line)) {
            fence = !fence;
        }
        if (!fence && line.startsWith("## ")) {
            result.push({heading: line.slice(3), body: ""});
        } else if (result.length > 0) {
            result[result.length - 1]!.body += `${line}\n`;
        }
    }
    return result;
}

/**
 * 取出前言的二级标题，Writing Style 和 Question Tuning 只取括号前的名字
 * @param output 前言文字
 * @returns 标题列表
 */
function headings(output: string): string[] {
    return sections(output).map(({heading}) => heading.replace(/ \(skip [^)]*\)$/, ""));
}

// 一级前言的小节顺序
const TIER1 = [
    "Preamble (run first)", "Plan Mode Safe Operations", "Skill Invocation During Plan Mode", "Upgrade check",
    "Answer detail preference (one-time)", "First-run guidance (one-time)", "Routing Setup",
    "Model-Specific Behavioral Patch (claude)", "Voice", "AI Knows a Lot. It Is Still a Dumbass.",
    "Make AI Speak Like a Human", "Completion Status Protocol", "Operational Self-Improvement",
    "Plan Status Footer",
];

// 二级前言的小节顺序
const TIER2 = [
    "Preamble (run first)", "Plan Mode Safe Operations", "Skill Invocation During Plan Mode", "Upgrade check",
    "Answer detail preference (one-time)", "First-run guidance (one-time)", "Routing Setup", "AskUserQuestion Format",
    "Model-Specific Behavioral Patch (claude)", "Voice", "AI Knows a Lot. It Is Still a Dumbass.",
    "Make AI Speak Like a Human", "Context Recovery (soft directive)", "Writing Style", "Completeness",
    "Confusion Protocol", "Context Health (soft directive)", "Question Tuning", "Search Before Building",
    "Completion Status Protocol", "Operational Self-Improvement", "Plan Status Footer",
];

describe("tier composition and order", () => {
    test("tier 1 has every section in the flowchart order on both hosts", () => {
        for (const host of ["claude", "codex"]) {
            expect(headings(preamble(1, {host})), host).toEqual(TIER1);
        }
    });

    test("tier 2 has every section in the flowchart order with one model patch after the question format on both hosts", () => {
        for (const host of ["claude", "codex"]) {
            expect(headings(preamble(2, {host})), host).toEqual(TIER2);
        }
    });

    test("the project slug sentences sit between plan mode and the one-time prompts", () => {
        for (const tier of [1, 2]) {
            const output = preamble(tier);
            const slug = output.indexOf(genSlugSetup());
            expect(slug).toBeGreaterThan(output.indexOf("## Skill Invocation During Plan Mode"));
            expect(slug).toBeLessThan(output.indexOf("## Upgrade check"));
        }
    });

    test("without a model there is no model patch", () => {
        for (const tier of [1, 2]) {
            expect(preamble(tier, {model: undefined})).not.toContain("## Model-Specific Behavioral Patch");
        }
    });

    test("the registry rejects invalid tiers while direct calls fall back to tier 1", () => {
        /**
         * 通过生产注册表渲染指定层级的前言
         * @param tier 前言层级
         * @returns 完整前言正文
         */
        const render = (tier: number | null): string => RESOLVERS["PREAMBLE"]!({
            skillName: "review", tier, runtimeRootVar: RUNTIME_ROOT, binDir: BIN, explainLevel: "default", model: "claude",
        });
        for (const bad of [3, 0, -1, 1.5, null]) {
            expect(() => render(bad), `tier=${bad}`).toThrow(/preamble-tier/);
        }
        for (const valid of [1, 2]) {
            expect(() => render(valid)).not.toThrow();
        }
        expect(preamble(3)).toBe(preamble(1));
    });
});

describe("build-time terse mode", () => {
    test("differs from the default build only in the four sections the contract names", () => {
        const expected = sections(preamble(2))
            .filter(({heading}) => !["Completeness", "Confusion Protocol", "Context Health (soft directive)"].includes(heading));
        const terse = sections(preamble(2, {explainLevel: "terse"}));
        const styleIndex = expected.findIndex(({heading}) => heading.startsWith("Writing Style"));
        expect(terse[styleIndex]!.body).not.toBe(expected[styleIndex]!.body);
        expected[styleIndex] = {heading: "Writing Style", body: expect.any(String)};
        expect(terse).toEqual(expected);
    });

    test("dropped sections leave no blank lines behind on either tier", () => {
        const terse = preamble(2, {explainLevel: "terse"});
        expect(terse).toMatch(/^## Writing Style\n+[^\n]*\S[^\n]*\n## Question Tuning\b/m);
        expect(preamble(1, {model: undefined})).toContain(`${genRoutingInjection(BIN)}\n## Voice`);
    });

    test("the Sol completeness version is dropped as well", () => {
        expect(preamble(2, {explainLevel: "terse", model: "gpt-5.6-sol"})).not.toContain("## Completeness");
    });

    test("tier 1 is the same in both builds", () => {
        expect(preamble(1, {explainLevel: "terse"})).toBe(preamble(1));
    });
});

describe("cross-section rules the generators share", () => {
    test("the preamble includes the detail prompt marker, the explicit-setting check, and the condition that uses both", () => {
        const output = preamble(1);
        expect(output).toContain("$_STATE_ROOT/.explain-prompted");
        expect(output).toContain("is-set explain_level");
        expect(output).toContain("If `EXPLAIN_PROMPTED` is `no` but `EXPLAIN_LEVEL_SET` is `true`");
    });

    test("tier 1 has no context recovery", () => {
        expect(preamble(1)).not.toContain("## Context Recovery");
    });
});
