/**
 * @fileoverview 文档对抗评审循环 resolver——注入到 eng-review(计划文档质量闸)。
 * 派一个独立子代理(无对话上下文,只看文档)按五维审,出问题就改了再派,最多 3 轮。
 */
export function genSpecReviewLoop(): string {
  return `## Spec Review — Adversarial Document Loop

Dispatch an independent reviewer subagent via the Agent tool. It has fresh context and cannot
see the brainstorming conversation — only the document. This gives genuine adversarial
independence. These dimensions assess the DOCUMENT itself, not the code.

### Five dimensions

1. **Completeness** — Are all requirements addressed? Missing edge cases?
2. **Consistency** — Do parts of the document agree? Contradictions?
3. **Clarity** — Could an engineer implement this without asking questions? Ambiguous language?
4. **Scope** — Does the document creep beyond the original problem? YAGNI violations?
5. **Feasibility** — Can this actually be built with the stated approach? Hidden complexity?

### Subagent output

A quality score (1-10), and either PASS or a numbered list of issues, each with its dimension,
a concrete description, and a suggested fix.

### Fix and re-dispatch loop

If the reviewer returns issues:
1. Fix each issue in the document on disk (Edit tool).
2. Re-dispatch the reviewer subagent with the updated document.
3. Maximum 3 iterations total.

**Convergence guard:** if the reviewer returns the same issues on consecutive iterations (the
fix didn't resolve them, or the reviewer disagrees with the fix), stop the loop and persist
those issues as a \`## Reviewer Concerns\` section in the document rather than looping further.

If the subagent fails, times out, or is unavailable — skip the loop. Tell the user "Spec
review unavailable — presenting unreviewed doc." The document is already on disk; this loop is
a quality bonus, not a gate.

### Report

After the loop completes (PASS, max iterations, or convergence guard), tell the user: "The doc
survived N rounds of adversarial review. M issues caught and fixed. Quality score: X/10." If
issues remain, the \`## Reviewer Concerns\` section records them for downstream steps.`;
}
