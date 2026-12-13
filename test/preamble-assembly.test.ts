/**
 * @fileoverview 验证公共前言两个等级的组成、顺序和空段处理
 */
import {describe, expect, test} from "bun:test";
import {RESOLVERS} from "../scripts/resolvers";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";
import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";
import {genPlanMode} from "../scripts/resolvers/preamble/gen-plan-mode.ts";
import {genRoutingInjection} from "../scripts/resolvers/preamble/gen-routing-injection.ts";
import {genVoiceDirective} from "../scripts/resolvers/preamble/gen-voice-directive.ts";

const RUNTIME_ROOT = "${PARAX_ROOT}";
const BIN = "${PARAX_ROOT}/bin/";

/**
 * 通过组装入口生成前言
 * @param tier 前言等级
 * @param options 模型和宿主
 * @returns 完整前言
 */
function preamble(tier: 1 | 2, options: {model?: string; host?: string} = {}): string {
    return genPreamble(tier, RUNTIME_ROOT, BIN, "review", "model" in options ? options.model : "claude", options.host);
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
 * 取出前言的二级标题
 * @param output 前言文字
 * @returns 标题列表
 */
function headings(output: string): string[] {
    return sections(output).map(({heading}) => heading);
}

// 一级前言的小节顺序
const TIER1 = [
    "Preamble (run first)", "Plan Mode Safe Operations", "Skill Invocation During Plan Mode", "Upgrade check",
    "Routing Setup",
    "Model-Specific Behavioral Patch (claude)", "Voice",
    "Completion Status Protocol",
];

// 二级前言的小节顺序
const TIER2 = [
    "Preamble (run first)", "Plan Mode Safe Operations", "Skill Invocation During Plan Mode", "Upgrade check",
    "Routing Setup", "AskUserQuestion Format",
    "Model-Specific Behavioral Patch (claude)", "Voice",
    "Context Recovery (soft directive)", "Completeness",
    "Confusion Protocol", "Context Health (soft directive)", "Search Before Building",
    "Completion Status Protocol", "Operational Self-Improvement", "Plan Status Footer",
];

describe("tier composition and order", () => {
    test("tier 1 has every section in the flowchart order on all hosts", () => {
        for (const host of ["claude", "codex", "agy"]) {
            const output = preamble(1, {host});
            expect(headings(output), host).toEqual(TIER1);
            expect(output, host).toContain(genPlanMode(1, host));
            expect(output, host).toContain(genRoutingInjection(BIN, host, 1));
            const startup = sections(output).find(({heading}) => heading === "Preamble (run first)")!.body;
            expect(startup, host).toContain(`--host ${host}`);
            expect(startup, host).toContain("Skip upgrade and routing prompts.");
            const voice = sections(output).find(({heading}) => heading === "Voice")!.body;
            expect(`## Voice\n${voice}`, host).toBe(`${genVoiceDirective(1)}\n\n`);
        }
    });

    test("tier 2 has every section in the flowchart order with one model patch after the question format on all hosts", () => {
        for (const host of ["claude", "codex", "agy"]) {
            const output = preamble(2, {host});
            expect(headings(output), host).toEqual(TIER2);
            expect(output, host).toContain(genPlanMode(2, host));
            expect(output, host).toContain(genRoutingInjection(BIN, host, 2));
            const startup = sections(output).find(({heading}) => heading === "Preamble (run first)")!.body;
            expect(startup, host).toContain(`--host ${host}`);
            expect(startup, host).toContain("Skip upgrade and routing prompts, Context Recovery, and Prior Decisions.");
            const question = sections(output).find(({heading}) => heading === "AskUserQuestion Format")!.body;
            expect(question, host).toContain(host === "agy" ? "ask_question" : host === "codex" ? "request_user_input" : "mcp__*__AskUserQuestion");
            const voice = sections(output).find(({heading}) => heading === "Voice")!.body;
            expect(`## Voice\n${voice}`, host).toBe(`${genVoiceDirective(2)}\n\n`);
        }
    });

    test("the startup block explains how to reuse the project slug before plan mode", () => {
        for (const tier of [1, 2] as const) {
            const output = preamble(tier);
            const slug = output.indexOf("In any new shell that uses `$SLUG`");
            expect(slug).toBeGreaterThan(output.indexOf("parax-preamble-start.ts"));
            expect(slug).toBeLessThan(output.indexOf("## Plan Mode Safe Operations"));
        }
    });

    test("without a model there is no model patch", () => {
        for (const tier of [1, 2] as const) {
            expect(preamble(tier, {model: undefined})).not.toContain("## Model-Specific Behavioral Patch");
        }
        expect(preamble(1, {model: undefined})).toContain(`${genRoutingInjection(BIN, "claude", 1)}\n\n## Voice`);
        expect(preamble(2, {model: undefined})).toContain(`${genAskUserFormat("claude")}\n\n## Voice`);
    });

    test("the registry rejects invalid tiers and accepts tiers 1 and 2", () => {
        /**
         * 通过生产注册表渲染指定层级的前言
         * @param tier 前言层级
         * @returns 完整前言正文
         */
        const render = (tier: number | null): string => RESOLVERS["PREAMBLE"]!({
            skillName: "review", tier, runtimeRootVar: RUNTIME_ROOT, binDir: BIN, model: "claude",
        });
        for (const bad of [3, 0, -1, 1.5, null]) {
            expect(() => render(bad), `tier=${bad}`).toThrow(/preamble-tier/);
        }
        for (const valid of [1, 2]) {
            expect(() => render(valid)).not.toThrow();
        }
    });
});

describe("cross-section rules the generators share", () => {
    test.each(["claude", "codex", "agy"])("keeps scoring in questions and Sol scope in both tiers on %s", (host) => {
        const scale = "10 = complete, 7 = happy path, 3 = shortcut";
        for (const tier of [1, 2] as const) {
            const output = preamble(tier, {host, model: "gpt-5.6-sol"});
            expect(output.split(scale).length - 1).toBe(tier === 1 ? 0 : 1);
            expect(output).toContain('Read "complete", "full", "every", "exhaustive", and "100%" within that scope.');
            expect(output).toContain("Complete its required tests and any required repeat verification or review before finishing.");
            if (tier === 2) {
                const parts = sections(output);
                expect(parts.find(({heading}) => heading === "AskUserQuestion Format")!.body).toContain(scale);
                const ordinary = sections(preamble(tier, {host})).find(({heading}) => heading === "Completeness")!;
                expect(parts.find(({heading}) => heading === "Completeness")).toEqual(ordinary);
            }
        }
    });

    test("tier 1 has no context recovery", () => {
        expect(preamble(1)).not.toContain("## Context Recovery");
    });
});
