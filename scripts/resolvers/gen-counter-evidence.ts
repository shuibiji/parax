/**
 * @fileoverview 按调用方生成外部复核前的反证检查规则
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
                "Is this a mature, current way to do it, or a dated / fringe / made-up one? Does anyone do it this way? Is there a now-standard alternative the plan ignored?",
                undefined,
                true,
            );
        case "plan-eng-review":
            return counter(
                "the libraries / patterns / architecture chosen",
                "inside the scope check, before the formal engineering review starts",
                "Does the framework already provide this? Is the approach current? Are there known problems?",
                `Three targeted searches — run each for every architectural pattern,
   infrastructure component, or concurrency approach the plan introduces:
   a. **built-in** — \`"<framework> <pattern> built-in"\`. If the runtime or framework already
      ships this, the plan is hand-rolling it: report which self-built work can be dropped and
      the conditions under which the built-in fits. That scope reduction is why this step runs
      before the review, not after.
   b. **current practice** — \`"<pattern> best practice"\`. Is the chosen approach still how this
      is done, or is it dated?
   c. **known problems** — \`"<framework> <pattern> pitfalls"\` / \`"<library> known CVE / deprecated"\`.
      Known CVEs, deprecations, documented anti-patterns.`,
                true,
            );
        case "plan-case-review":
            return counter(
                "the standard test cases for this kind of feature",
                "after the cases are prepared and before the outside review",
                "What edge cases or failure modes does the industry routinely test for this kind of feature that these cases miss?",
            );
        case "implement":
            return counter(
                "the library / API / version chosen while writing the code",
                "before relying on that choice",
                "Is this library/API current and non-deprecated? Right version and signature? A now-standard alternative? When the evidence settles the doubt, act on it; when a doubt still needs the user's decision, show the evidence and get that decision before relying on the choice.",
            );
        case "review":
            return counter(
                "the fix you are about to recommend",
                "before recommending or adopting the fix",
                "Does the fix suit the framework VERSION in use? Does a newer version ship a built-in that makes the workaround unnecessary? Do the API signatures you are proposing match the current documentation?",
            );
        default:
            return "";
    }
}

/**
 * 拼出一段反证检查规则
 * @param target 要找反证的对象
 * @param timing 调用方执行这一步的时机
 * @param ask 需要回答的问题
 * @param searches 搜索方式说明
 * @param pairedDecision 是否把同一争议的支持和反证合成一个问题
 * @returns 反证检查规则
 */
function counter(
    target: string,
    timing: string,
    ask: string,
    searches = "Targeted searches:",
    pairedDecision = false,
): string {
    const conflictPolicy = pairedDecision
        ? `\n6. Record support and counter-evidence separately, including the conditions under which each\n   applies. If they point to the same outcome, resolve it without asking. A material unresolved\n   conflict is one issue: ask one AskUserQuestion that presents both sides, the deciding condition,\n   and a recommendation. Do not ask one question for support and another for counter-evidence.`
        : "";
    return `**Counter-evidence — try to falsify ${target}**

The preamble's Search Before Building governs your evidence; this step hunts for counter-evidence
(has anyone actually done this, is it dead, is there a documented reason not to). Run it ${timing},
before the second-opinion step, so its findings feed that challenge:
0. Applicability: software / mixed project → run. Pure document project (no code, nothing
   to be dated or deprecated) → skip, mark 🟡 "counter-evidence skipped — document project".
1. Search public sources with generalized terms only — no project name or internal identifiers.
   Do not add a search-permission question here. An orchestrating workflow's existing search-permission
   decision still applies.
2. ${searches}
   The question to answer: ${ask}
3. Found precedent / counter-evidence → record it as a finding WITH its source, and grade it with
   the preamble's three knowledge layers (Layer 1 tried and true, Layer 2 new and popular, Layer 3
   first principles).
4. Found nothing → say only that this search found no precedent. Absence in these searches does
   not prove that none exists; never state that no precedent EXISTS.
5. Search unavailable → say the search was unavailable and continue with the remaining checks.${conflictPolicy}`;
}
