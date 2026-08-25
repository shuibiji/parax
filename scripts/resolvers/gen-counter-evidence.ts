/**
 * @fileoverview 上网找反例,试着推翻我们自己的方案/用例/选型。
 *
 * 和开场白里的 search-before-building 是一对,分工不同:那条管"证据"——你说的
 * 每句话出处在哪、有多可信;这条管"证伪"——世上真有人这么干吗?这写法是不是
 * 已经废弃了?有没有记录在案的坑?
 *
 * 有一条语义是这里独有的:**搜不到先例,本身就是个发现**——可能这方案是凭空
 * 造出来的。但也只能说到这份上:就搜一次没搜着,不等于世上没有,所以只标一个
 * 🟡 让用户来定,绝不能写成"查无此法"。
 *
 * 每条路径都以"一个发现"或"一个 🟡"收尾,不许无声跳过——这样跳过了也是可审计的。
 * 联网纪律沿用开场白那套:搜之前先问用户、只用泛化词不带项目名、找到要贴 URL、
 * 找到的证据还要按开场白的三档可信度分级。
 *
 * 每个 skill 要证伪的对象不一样,所以这个文件按 skill 分支出不同文案:
 * - plan-review —— 证伪方案本身有没有先例、是不是过时或生造的
 * - plan-eng-review —— 证伪选的库和架构。这里给三条独立搜索(而不是一条),
 *   因为"框架是不是自带了这个"是唯一能砍掉整个实现的一问,压成一条会稀释它
 * - plan-case —— 证伪用例覆盖够不够,同类功能业界常测的边界这里漏没漏
 * - implement —— 证伪正在用的库/API 是不是当前的、有没有废弃
 * - review —— 证伪的是**你打算推荐的修法**,不是被审的代码。review 会真动手改,
 *   拿一个过时写法去"修"人家的代码,比不修更糟
 *
 * 模板里写 {{COUNTER_EVIDENCE}},构建时换成这个函数的返回值。不在下面这个名单里
 * 的 skill 拿到的是空串。
 *
 * 消费方(5 个):
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - implement
 * - review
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
                undefined,
                true,
            );
        case "plan-eng-review":
            // 三条独立搜索,built-in 排头 —— 它是唯一能砍掉整个实现的那一问,
            // 压成一条会稀释它,所以这里显式给足预算。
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
 * @param budget 搜索预算。默认一搜(够用且省)。只有 plan-eng-review 例外,给三条独立搜索
 *   (built-in / best-practice / pitfalls):压成一条会让 built-in 那问被稀释,而它恰恰是
 *   唯一能砍掉整个实现的那一问。
 * @param pairedDecision 规划评审把支持与反证放进同一个未决问题;其它消费方沿用原处置。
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
