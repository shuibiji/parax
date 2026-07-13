/**
 * @fileoverview 反证(证伪):拿外部证据去质疑我们自己的方案/用例/选型。
 * 与 preamble 的 search-before-building 是一对:那条管"证据"——你说的每句话出处在哪、
 * 可信度几级;这条管"证伪"——世上真有人这么干吗?废弃了吗?有反例吗?
 * 搜不到先例本身就是发现(可能是生造的),这是本机制独有的语义。
 * 复用同一套联网纪律(查前问、只用泛化词、引用 URL、查不到也标注、至多一搜)。
 * 各 skill 证伪的目标不同:评审证伪方案先例,用例证伪覆盖度,实现证伪技术/库的现状。
 */
import type {BuildContext} from "./index.ts";

/** 按 skill 输出"要证伪什么";不需要证伪的 skill 返回空串。 */
export function genCounterEvidence(ctx: BuildContext): string {
    switch (ctx.skillName) {
        case "plan-review":
            return counter(
                "the approach's maturity and precedent",
                '"<generalized approach> best practice 2026" / "<approach> known issues / pitfalls"',
                "Is this a mature, current way to do it, or a dated / fringe / made-up one? Does anyone do it this way? Is there a now-standard alternative the plan ignored?",
            );
        case "plan-eng-review":
            // 缩范围门:三条独立搜索,built-in 排头 —— 它是唯一能砍掉整个实现的那一问。
            // 压成一条会稀释它,所以这里显式给足预算(对齐参照实现的 Search check)。
            return counter(
                "the libraries / patterns / architecture chosen",
                "(see the three searches above)",
                "Does the framework already provide this? Is the approach current? Are there known footguns?",
                `Three targeted searches (native WebSearch) — run each for every architectural pattern,
   infrastructure component, or concurrency approach the plan introduces:
   a. **built-in** — \`"<framework> <pattern> built-in"\`. If the runtime/framework already
      ships this, the plan is hand-rolling it: that is a **scope reduction** finding, and it
      is the whole reason this step runs before the review, not after.
   b. **current best practice** — \`"<pattern> best practice 2026"\`. Is the chosen approach
      still how this is done, or is it dated?
   c. **footguns** — \`"<framework> <pattern> pitfalls"\` / \`"<library> known CVE / deprecated"\`.
      Known CVEs, deprecations, documented anti-patterns.`,
            );
        case "plan-case":
            return counter(
                "the standard test case for this kind of feature",
                '"<feature type> test cases edge cases" / "<feature> case to test"',
                "What edge cases / failure modes does the industry routinely test for this kind of feature that these case miss?",
            );
        case "implement":
            return counter(
                "the library / API / version chosen while writing the code",
                '"<library> <version> current best practice" / "<API> deprecated breaking change"',
                "Is this library/API current and non-deprecated? Right version & signature? A now-standard alternative? When a result raises doubt, surface it and ask the user before relying on it.",
            );
        case "review":
            // 证伪的是"我打算推荐的修法",不是被审的代码 —— review 会真的动手改(Fix-First),
            // 拿一个过时写法去"修"人家的代码,比不修更糟。
            return counter(
                "the fix you are about to recommend",
                '"<framework> <version> <pattern> best practice" / "<pattern> deprecated built-in alternative"',
                "Is the fix pattern you are recommending still current for the framework VERSION in use? Does a newer version ship a built-in that makes your workaround unnecessary? Are the API signatures you are proposing still valid? Recommending a dated pattern is worse than not fixing. Weigh this hardest for concurrency, caching, and auth fixes.",
            );
        default:
            return "";
    }
}

/**
 * 拼一段反证文案。
 * @param target 证伪对象
 * @param query 搜索式示例
 * @param ask 要回答的批判性问题
 * @param budget 搜索预算。默认一搜(够用且省)。plan-eng-review 是缩范围门 —— 参照实现在那里
 *   跑三条独立搜索(built-in / best-practice / pitfalls),压成一条会让 built-in 那问被稀释,
 *   而它恰恰是唯一能砍掉整个实现的那一问,所以那里显式给足预算。
 */
function counter(target: string, query: string, ask: string, budget = "One targeted search (native WebSearch), at most one:"): string {
    return `**Counter-evidence — try to falsify ${target}**

This is the falsification half of the pair: the preamble's Search Before Building governs
your EVIDENCE (what is the source, how sure are you); this step hunts for COUNTER-evidence
(has anyone actually done this, is it dead, is there a documented reason not to).

Run BEFORE the second-opinion step (Outside Voice / Adversarial Review) so its
findings become ammunition for the challenge. Every path below ends in either a finding or
a 🟡 mark — this step never exits silently, so a skip is always auditable:
0. Applicability: software / mixed project → run. Pure document project (no code, nothing
   to be dated or deprecated) → skip, mark 🟡 "counter-evidence skipped — document project".
1. Privacy gate (ask first): "Search with generalized terms only — no project name, no
   internal identifiers?" Decline → skip, mark 🟡 "counter-evidence skipped — privacy".
2. ${budget}
   The question to answer: ${ask}
3. Found precedent / counter-evidence → record it as a finding WITH its source URL, and
   grade what you found with the preamble's three layers: **[Layer 1]** the official docs
   settle it · **[Layer 2]** current practice leans this way, no hard consensus ·
   **[Layer 3]** nothing authoritative — you are reasoning from first principles.
   Falsification does not replace the evidence grading; it FEEDS it.
4. Found NOTHING → absence is a signal, not a proof. A search budget this small failing to
   surface prior art does not establish that none exists — the approach may be novel, niche,
   or differently named, and it may equally be fabricated. Report it at that strength:
   mark 🟡 "no precedent found in this search — confirm this is intended, not invented",
   and let the user settle it. Never state that no precedent EXISTS.
5. Search fails / WebSearch unavailable / internal-only system with no public prior art →
   degrade, mark 🟡 "counter-evidence unavailable", do NOT block.`;
}
