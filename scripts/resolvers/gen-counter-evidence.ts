/**
 * @fileoverview 按调用方生成反证检查规则
 */
import type {BuildContext} from ".";

/**
 * 生成当前调用方的反证检查规则，其他调用方返回空
 *
 * 由 implement、plan-case-review、plan-eng-review、plan-review 和 review 消费
 * @param ctx 构建上下文
 * @returns 反证检查规则或空字符串
 */
export function genCounterEvidence(ctx: BuildContext): string {
    switch (ctx.skillName) {
        case "plan-review":
            return counter(
                "the approach's maturity and precedent",
                "before the scope review",
                `Is this a mature, current way to do it, or a dated / fringe / made-up one? Does anyone do it this way? Is there a now-standard alternative the plan ignored?
   If the evidence leaves it unclear why the usual approach works or fails in this setting, look into that question.
   To decide whether the usual approach fits, weigh established practice and any available search results against what this plan's constraints imply.
   Use the findings to test the plan's assumptions, identify what can be reused, clarify the intended outcome, and compare approaches.`,
                ctx.hostName ?? "claude",
            );
        case "plan-eng-review":
            return counter(
                "the libraries / patterns / architecture chosen",
                "inside the scope check, before the formal engineering review starts",
                `Check three things for each architectural pattern,
   infrastructure component, or concurrency approach that remains after the reuse ladder.
   Use the example searches only for questions that still need public evidence.
   a. **built-in** — \`"<framework> <pattern> built-in"\`. If the plan hand-rolls something the
      runtime or framework already ships, report which self-built work can be dropped and
      the conditions under which the built-in fits. That scope reduction is why this step runs
      before the review, not after.
   b. **current practice** — \`"<pattern> best practice <current year>"\`. Is the chosen approach still how this
      is done, or is it dated?
   c. **known problems** — \`"<framework> <pattern> pitfalls"\` / \`"<library> known CVE / deprecated"\`.
      Known CVEs, deprecations, documented anti-patterns.`,
                ctx.hostName ?? "claude",
            );
        case "plan-case-review":
            return counter(
                "the standard test cases for this kind of feature",
                "after the cases are prepared and before the adversarial review",
                "What edge cases or failure modes does the industry routinely test for this kind of feature that these cases miss? Include any gaps you find in the input to the upcoming adversarial review.",
            );
        case "implement":
            return counter(
                "the library / API / version chosen while writing the code",
                "before relying on that choice",
                "Is this library/API current and non-deprecated? Right version and signature? A now-standard alternative?",
            ) + "\n\nIf the evidence resolves the question, proceed. If the user still needs to make a choice, show the evidence and get their decision before relying on it.";
        case "review":
            return counter(
                "the fix you are about to recommend",
                "before recommending or adopting the fix",
                "Does the fix fit the framework version in use, and is it still recommended for that version? Does a newer version ship a built-in that makes the workaround unnecessary? Do the API signatures you are proposing match the current documentation?",
            );
        default:
            return "";
    }
}

/**
 * 拼出一段反证检查规则
 * @param target 要找反证的对象
 * @param timing 调用方执行这一步的时机
 * @param check 当前调用方要查的问题
 * @param hostName 需要合并争议提问时使用的宿主
 * @returns 反证检查规则
 */
function counter(
    target: string,
    timing: string,
    check: string,
    hostName?: string,
): string {
    let question = "AskUserQuestion";
    if (hostName === "codex") {
        question = "question using `request_user_input` or the preamble fallback";
    } else if (hostName === "agy") {
        question = "question using `ask_question`";
    }
    const conflictPolicy = hostName
        ? `
7. Record support and counter-evidence separately, including the conditions under which each applies.
   If they point to the same outcome, resolve it without asking. If only a technical fact is in doubt,
   note what remains unverified and continue with the remaining checks without asking.
   If a material conflict needs the user's decision, present both sides, the deciding condition, and your recommendation.
   If the calling workflow already has a question about that decision, include the evidence, condition, and recommendation in that question.
   For each remaining conflict that needs the user's decision, ask one ${question}.
   Do not ask one question for support and another for counter-evidence.`
        : "";
    return `**Counter-evidence — try to falsify ${target}**

Use the evidence standards in Search Before Building. Run this check ${timing}.

0. Skip this check only for a documentation-only project with no code to verify and no technical information
   that could be out of date. If you skip it, mark 🟡 "counter-evidence skipped — document project".
1. Reuse results from this run when the same query still applies; search only for what remains unanswered.
   If the calling workflow manages search permission, follow its decision before making a new query.
   Do not add a search-permission question here. If public search was declined, skip new searches
   and continue with the evidence already available.
   Use the host's public search tool with general terms only. Leave out project names and internal identifiers.
2. ${check}
3. Found precedent / counter-evidence → record it as a finding WITH its source, and grade it with
   the preamble's three knowledge layers (Layer 1 tried and true, Layer 2 new and popular, Layer 3
   first principles).
4. Found nothing → Say what you looked for and that this search found no match.
   Do not conclude that it does not exist.
5. If the search tool is unavailable before you send a query, say so and continue with the remaining checks.
6. If a query fails, report the actual error, keep the results already obtained, and continue with the remaining checks.${conflictPolicy}`;
}
