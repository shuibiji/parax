/**
 * @fileoverview 跨轮去重段(注入文本)。
 *
 * 只做一件事:用户上一轮看过、主动说了"不管它"的发现,只要那个文件之后没被改动过,
 * 这一轮就不再重提——同一个坑不烦人第二次。判断"是不是同一个发现"靠指纹:
 * 指纹是发现自带的字段,没带就按"文件路径:行号:类别"现算,连行号都没有就退成
 * "文件路径:类别"——这套算法和写侧(并行清单的合并步)是同一套,两头必须一致,
 * 否则上一轮存进台账的指纹这一轮算不出来,压制就静默失效了。
 * 判断"文件变没变"靠一次 git diff 取净变化文件名单:改了又改回去的文件净变化为空,
 * 仍算没变(用 git log 看提交记录会把它误判成变了)。
 *
 * 只压制 skipped;fixed / auto-fixed 不压制——修过的东西可能回退,必须重查。
 * 台账里没有任何带 findings 数组的记录时,整步静默跳过,不输出任何东西。
 * 本仓的台账一个分支可挂多份计划,所以还多一道:压制只在同一份计划的上下文里生效,
 * 独立评审(plan:"none")和计划内评审互不压制。
 *
 * 消费方(模板写 {{REVIEW_CROSS_DEDUP}},构建时替换成本函数返回的流程段):
 * - review — 排在并行清单审查之后、发现分类(Fix-First)之前。
 * - ship   — pre-merge-review 分段,同样排在并行清单之后、分类之前。
 *
 * token 名 REVIEW_CROSS_DEDUP 读作"跨轮评审去重"。
 */
export function genReviewCrossDedup(): string {
  return `### Cross-review dedup

Before classifying this round's findings, check whether the user has previously
skipped the same finding — re-surfacing changed code is fair; re-surfacing
unchanged code repeatedly is noise.

1. Read the machine ledger (not the human-readable report):
   \`\`\`bash
   bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read
   \`\`\`
   Parse the JSON array output (the records before \`---HEAD---\`).

   **If no prior reviews exist, or none of them carry a \`findings\` array: skip this
   step silently.** Print nothing and continue to Fix-First.

2. From each record's \`findings\` array (skip \`codex-review\` records — their
   \`findings\` field is a marker count, not an array), collect entries where:
   - \`action\` strictly equals \`skipped\`
   - \`fingerprint\` is non-empty
   - \`file\` is non-empty

   For each collected skipped finding, ALSO note its PARENT record's \`plan\` field
   and \`commit\` field (from the ledger row that contains the \`findings\` array).
   The finding's suppression scope is the parent record's plan context, not an
   intrinsic field on the finding itself.

   Ignore \`fixed\` / \`auto-fixed\` entries — those findings can recur and must
   be re-checked.

3. Each skipped finding is anchored to the commit of ITS OWN parent record — different
   prior reviews ran at different commits, so they need different comparisons. Group the
   skipped findings by their parent record's \`commit\`, then run one diff per distinct
   commit:
   \`\`\`bash
   # Omitting HEAD makes git compare that commit against the WORKING TREE, not just HEAD —
   # a file the user edited since the skip but has not committed yet still counts as changed.
   git diff --name-only "<that-record's-commit>"
   # Brand-new files git has never tracked produce no diff line — treat any listed path as changed.
   git ls-files --others --exclude-standard
   \`\`\`
   This is the NET changed-file set for that record: a file edited and then reverted does
   not appear, so the skip stays valid. (Do NOT use \`git log\` — commit history would count
   a reverted file as changed and re-raise a finding the user already dismissed.)

   Each skipped finding is then checked against the changed-file set of its own record —
   never against another record's set.

   **The stored commit does not resolve** (rewritten history, squashed branch, or the row
   has no \`commit\` field at all) → its changed-file set is unknowable. Fail OPEN: raise the
   finding rather than suppress it. Silently suppressing on an unverifiable skip is how a
   real defect disappears.

4. Compute each of this round's findings' fingerprint with the SAME rule the checklist
   merge step uses — the two ends must agree or suppression silently fails:
   - If the finding carries a \`fingerprint\` field, **use it as-is**.
   - Otherwise: \`path:line:category\` when a line number is present, or
     \`path:category\` when it is not.
   \`path\` is the repo-relative path; \`category\` is whatever the finding already
   carries (free text — no fixed vocabulary).

5. Suppress a finding only when ALL of these hold:
   - Its fingerprint matches a prior \`skipped\` fingerprint exactly
   - AND it is in the **same file**: this finding's path equals that skip's \`file\`.
     Do not lean on the fingerprint to carry identity — step 4 uses a supplied
     \`fingerprint\` field as-is, so two findings in different files can share one
     (\`null-check\`, say). Without this check, a skip on \`a.ts\` silently suppresses a
     real finding in \`b.ts\` that the user never saw.
   - AND its file path is NOT in the changed-file set belonging to THAT skip's own record
     (the one computed from that record's \`commit\` in step 3)
   - AND the prior skip record's \`plan\` context matches this round's plan context:
     a skip from a standalone review (\`plan: "none"\`) does NOT suppress a finding
     in a plan-bound review, and vice versa. Two standalone reviews on the same
     branch DO cross-suppress (same \`"none"\` context).

   Print: \`Suppressed N findings from prior reviews (previously skipped by user, code unchanged).\`

6. Output a summary header for the findings that survived:
   \`Review: N issues (X critical, Y informational)\`

7. When writing this round's {branch}-reviews.jsonl record, include \`action\` and
   \`confidence\` for each finding. Use the same fingerprint you computed in step 4:
   - User skips → \`{ "fingerprint":"<computed above>", "action":"skipped", "file":"path", "confidence":N }\`
   - Manually fixed after review → \`action:"fixed", confidence:N\`
   - Auto-fixed during review → \`action:"auto-fixed", confidence:N\`

   Suppressed findings (step 5) are NOT written — they were already recorded in the
   prior review's entry.

Only \`skipped\` drives future suppression. When uncertain whether two findings
are the same, raise rather than suppress.`;
}
