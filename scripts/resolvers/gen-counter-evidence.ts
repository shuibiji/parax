/**
 * @fileoverview 构建方案与实现阶段的反证检查规则
 */
import type {BuildContext} from "./index.ts";

/**
 * 生成计划与实现流程中的反证检查规则
 *
 * 由 plan-review plan-eng-review plan-case implement 和 review Skills 在独立复核前消费
 * @param ctx 构建上下文
 * @returns 当前 Skill 的反证规则或空字符串
 */
export function genCounterEvidence(ctx: BuildContext): string {
    switch (ctx.skillName) {
        case "plan-review":
            return counter(
                "the approach's maturity and precedent",
                '"<generalized approach> best practice 2026" / "<approach> known issues / pitfalls"',
                "Is this a mature, current way to do it, or a dated / fringe / made-up one? Does anyone do it this way? Is there a now-standard alternative the plan ignored?",
                undefined,
                true,
            );
        case "plan-eng-review":
            // 分开搜索内置能力当前实践和已知问题避免遗漏整项范围缩减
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
                true,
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
            // Review 需要验证准备采用的处理方式而不是重复检查被审代码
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
 * 构建一段可审计的反证检查说明
 * @param target 反证对象
 * @param query 搜索示例
 * @param ask 需要回答的问题
 * @param budget 搜索预算说明
 * @param pairedDecision 是否合并支持证据与反证的未决问题
 * @returns 反证检查说明
 */
function counter(
    target: string,
    query: string,
    ask: string,
    budget = "One targeted search (native WebSearch), at most one:",
    pairedDecision = false,
): string {
    const conflictPolicy = pairedDecision
        ? `\n6. Record support and counter-evidence separately, including the conditions under which each\n   applies. If they point to the same outcome, resolve it without asking. A material unresolved\n   conflict is one issue: ask one AskUserQuestion that presents both sides, the deciding condition,\n   and a recommendation. Do not ask one question for support and another for counter-evidence.`
        : "";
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
   degrade, mark 🟡 "counter-evidence unavailable", do NOT block.${conflictPolicy}`;
}
