/**
 * @fileoverview 验证公共前言两个等级的组成、顺序、空段处理和构建时简洁模式
 */
import {describe, expect, test} from "bun:test";
import {RESOLVERS, type ExplainLevel} from "../scripts/resolvers";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";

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

// 写作风格一节固定的 77 个术语
const JARGON = [
    "idempotent", "idempotency", "race condition", "deadlock", "cyclomatic complexity", "N+1", "N+1 query",
    "backpressure", "memoization", "eventual consistency", "CAP theorem", "CORS", "CSRF", "XSS", "SQL injection",
    "prompt injection", "DDoS", "rate limit", "throttle", "circuit breaker", "load balancer", "reverse proxy", "SSR",
    "CSR", "hydration", "tree-shaking", "bundle splitting", "code splitting", "hot reload", "tombstone", "soft delete",
    "cascade delete", "foreign key", "composite index", "covering index", "OLTP", "OLAP", "sharding",
    "replication lag", "quorum", "two-phase commit", "saga", "outbox pattern", "inbox pattern", "optimistic locking",
    "pessimistic locking", "thundering herd", "cache stampede", "bloom filter", "consistent hashing", "virtual DOM",
    "reconciliation", "closure", "hoisting", "tail call", "GIL", "zero-copy", "mmap", "cold start", "warm start",
    "green-blue deploy", "canary deploy", "feature flag", "kill switch", "dead letter queue", "fan-out", "fan-in",
    "debounce", "throttle (UI)", "hydration mismatch", "memory leak", "GC pause", "heap fragmentation",
    "stack overflow", "null pointer", "dangling pointer", "buffer overflow",
];

describe("tier composition and order", () => {
    test("the tier marker names the actual tier", () => {
        expect(preamble(1).startsWith("<!-- PREAMBLE (tier 1) -->\n")).toBe(true);
        expect(preamble(2).startsWith("<!-- PREAMBLE (tier 2) -->\n")).toBe(true);
        expect(preamble(2).endsWith("\n\n<!-- /PREAMBLE -->")).toBe(true);
    });

    test("tier 1 has every section in the flowchart order on both hosts", () => {
        for (const host of ["claude", "codex"]) {
            expect(headings(preamble(1, {host})), host).toEqual(TIER1);
        }
    });

    test("tier 2 has every section in the flowchart order with one model patch after the question format on both hosts", () => {
        for (const host of ["claude", "codex"]) {
            const output = preamble(2, {host});
            expect(headings(output), host).toEqual(TIER2);
            expect(output.split("## Model-Specific Behavioral Patch").length, host).toBe(2);
        }
    });

    test("the project slug sentences sit between plan mode and the one-time prompts", () => {
        const output = preamble(1);
        const slug = output.indexOf("it has verified the ParaX runtime and set `$SLUG`");
        expect(slug).toBeGreaterThan(output.indexOf("## Skill Invocation During Plan Mode"));
        expect(slug).toBeLessThan(output.indexOf("## Upgrade check"));
    });

    test("without a model there is no model patch", () => {
        for (const tier of [1, 2]) {
            expect(preamble(tier, {model: undefined})).not.toContain("## Model-Specific Behavioral Patch");
        }
    });

    test("an invalid tier throws through the registry", () => {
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
    });
});

describe("build-time terse mode", () => {
    test("differs from the default build only in the four sections the contract names", () => {
        const full = new Map(sections(preamble(2)).map(({heading, body}): [string, string] => [heading.replace(/ \(skip [^)]*\)$/, ""), body]));
        const terse = new Map(sections(preamble(2, {explainLevel: "terse"})).map(({heading, body}): [string, string] => [heading.replace(/ \(skip [^)]*\)$/, ""), body]));
        expect([...terse.keys()]).toEqual(TIER2.filter((heading) => !["Completeness", "Confusion Protocol", "Context Health (soft directive)"].includes(heading)));
        expect(terse.get("Writing Style")).toBe("\nTerse mode (build-time): skip jargon glossing, outcome-framing layer, and decision-impact closers. Lead with the answer.\n");
        for (const [heading, body] of terse) {
            if (heading !== "Writing Style") {
                expect(full.get(heading), heading).toBe(body);
            }
        }
    });

    test("dropped sections leave no blank lines behind on either tier", () => {
        const terse = preamble(2, {explainLevel: "terse"});
        expect(terse).toContain("Lead with the answer.\n## Question Tuning");
        expect(preamble(1, {model: undefined})).toContain("`ROUTING_DECLINED` is `true`.\n## Voice");
        for (const output of [terse, preamble(1, {model: undefined})]) {
            expect(output).not.toMatch(/\n\n\n/);
        }
    });

    test("the Sol completeness version is dropped as well", () => {
        expect(preamble(2, {explainLevel: "terse", model: "gpt-5.6-sol"})).not.toContain("## Completeness");
    });

    test("tier 1 is the same in both builds", () => {
        expect(preamble(1, {explainLevel: "terse"})).toBe(preamble(1));
    });
});

describe("cross-section rules the generators share", () => {
    test("first-task detection runs only on the first activation", () => {
        const output = preamble(1);
        const detector = output.indexOf("parax-first-task-detect.ts");
        expect(output.slice(0, detector)).toMatch(/if \[ "\$_ACTIVATED" = "no" \]; then\n {2}_FIRST_TASK=\$\(bun "\$\{PARAX_ROOT\}\/bin\/$/);
    });

    test("the explain prompt reads both the prompted marker and the explicit setting", () => {
        const output = preamble(1);
        expect(output).toContain("$_STATE_ROOT/.explain-prompted");
        expect(output).toContain("is-set explain_level");
        expect(output).toContain("If `EXPLAIN_PROMPTED` is `no` but `EXPLAIN_LEVEL_SET` is `true`");
    });

    test("the recommended loop does not schedule Case again after Autoplan", () => {
        const output = preamble(1);
        expect(output).toContain("**plan → autoplan → implement → review → ship**");
        expect(output).not.toMatch(/autoplan → plan-case-review/);
    });

    test("tier 1 has no context recovery", () => {
        expect(preamble(1)).not.toContain("## Context Recovery");
    });
});

describe("Writing Style in the assembled tier 2", () => {
    test("all four writing rules are present", () => {
        const flat = preamble(2).replace(/\s+/g, " ");
        expect(flat).toContain("Gloss each curated term the first time it appears in this skill run");
        expect(flat).toContain("Use short sentences, concrete nouns, active voice.");
        expect(flat).toContain("Frame questions in outcome terms");
        expect(flat).toContain("Close decisions with user impact");
    });

    test("runtime terse mode and the current user request skip the section", () => {
        const heading = preamble(2).split("\n").find((line) => line.startsWith("## Writing Style"))!;
        expect(heading).toContain("`EXPLAIN_LEVEL: terse` appears in the preamble echo OR the user's current message explicitly requests terse");
    });

    test("the embedded term list is exactly the contract's 77 unique terms", () => {
        const match = preamble(2).match(/- Curated terms: ([^\n]+)\.\n/);
        expect(match, "curated term list is missing").not.toBeNull();
        const terms = match![1]!.split(", ");
        expect(terms).toEqual(JARGON);
        expect(new Set(terms.map((term) => term.toLowerCase())).size).toBe(77);
    });
});
