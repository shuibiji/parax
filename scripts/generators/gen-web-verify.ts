/**
 * @fileoverview 联网核实的共享步骤:用外部证据质疑方案/用例(评审与用例阶段共用)。
 * 与 plan 阶段的"动态维度"不同——那是建设性(帮想方案),这是批判性(查方案成不成熟/有没有先例/是否过时)。
 * 复用同一套隐私门 + 联网纪律(查前问、只用泛化词、引用 URL、查不到也标注、至多一搜)。
 * 各 skill 查的目标不同:评审查方案先例,用例查业界标准测试场景,实现查技术/库的现状。
 */
import type {BuildContext} from "./index.ts";

/** 按 skill 输出"联网核实什么";不需要联网核实的 skill 返回空串。 */
export function genWebVerify(ctx: BuildContext): string {
    switch (ctx.skillName) {
        case "plan-review":
            return verify(
                "the approach's maturity and precedent",
                '"<generalized approach> best practice 2026" / "<approach> known issues / pitfalls"',
                "Is this a mature, current way to do it, or a dated / fringe / made-up one? Does anyone do it this way? Is there a now-standard alternative the plan ignored?",
            );
        case "plan-arch-review":
            return verify(
                "the libraries / patterns / architecture chosen",
                '"<library> known CVE / deprecated" / "<pattern> anti-pattern"',
                "Does the chosen stack have known security issues, deprecations, or well-documented anti-patterns? Is there a current better-supported option?",
            );
        case "plan-case":
            return verify(
                "the standard test case for this kind of feature",
                '"<feature type> test cases edge cases" / "<feature> case to test"',
                "What edge cases / failure modes does the industry routinely test for this kind of feature that these case miss?",
            );
        case "implement":
            return verify(
                "the library / API / version chosen while writing the code",
                '"<library> <version> current best practice" / "<API> deprecated breaking change"',
                "Is this library/API current and non-deprecated? Right version & signature? A now-standard alternative? When a result raises doubt, surface it and ask the user before relying on it.",
            );
        default:
            return "";
    }
}

/** 拼一段联网核实文案:target = 核实对象;query = 搜索式示例;ask = 要回答的批判性问题。 */
function verify(target: string, query: string, ask: string): string {
    return `**Web-verify ${target}** (software/mixed only; skipped for document projects).

Run BEFORE the second-opinion step (Outside Voice / Adversarial Review) so its
findings become ammunition for the challenge:
1. Privacy gate (ask first): "Search with generalized terms only — no project name, no
   internal identifiers?" Decline → skip, mark 🟡 "web-verify skipped — privacy".
2. One targeted search (native WebSearch), at most one: ${query}.
   The question to answer: ${ask}
3. Found precedent / counter-evidence → record it as a finding WITH its source URL.
4. Found NOTHING → that is itself a signal: mark 🟡 "no precedent found — possibly novel
   or niche; flag for the user to confirm it is intended, not a guess".
5. Search fails / WebSearch unavailable / internal-only system with no public prior art →
   degrade, mark 🟡 "web-verify unavailable", do NOT block.`;
}
