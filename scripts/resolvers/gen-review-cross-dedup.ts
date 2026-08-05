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

**Scope: the checklist findings merged above.** This step runs before the adversarial
review, so findings that pass raises later are NOT filtered here — a finding the user
skipped in an earlier round can still reach Fix-First by that route. Say so when it
happens ("this was skipped in a prior review; the adversarial pass re-raised it")
rather than presenting it as new.

1. Read the machine ledger:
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
   (from the ledger row that contains the \`findings\` array). The finding's suppression
   scope is the parent record's plan context, not an intrinsic field on the finding
   itself. The parent's \`commit\` is audit trail only — step 3 does NOT use it to decide
   whether the file changed.

   Ignore \`fixed\` / \`auto-fixed\` entries — those findings can recur and must
   be re-checked.

3. Decide whether each skipped finding's file still holds what the user actually saw.
   Compare CONTENT, not commits. Each skipped entry carries \`file_sha\` — the hash of
   that file at the moment it was skipped (step 7 writes it). Recompute it now:
   \`\`\`bash
   git hash-object -- "<that skip's file>"
   \`\`\`
   Same hash → the file is byte-for-byte what was reviewed. Different, or the file is
   gone → it changed.

   **Why not the record's \`commit\`.** A review may cover UNCOMMITTED work — the diff it
   reads is \`git diff "$DIFF_BASE"\`, which includes the working tree. In that case the
   stored commit holds the OLD content, not what was on screen, so both directions
   misfire: a file the user never touched looks changed (asks again), and — worse — a
   file edited back to the committed state looks unchanged, silently burying a finding
   the user never dismissed. \`git hash-object\` reads the file on disk, so it answers
   the actual question, and it works on untracked files too (no \`git ls-files --others\`
   special case needed).

   **A skipped entry has no \`file_sha\`** (written before this field existed, or the
   file is unreadable now) → what the user saw is unknowable. Fail OPEN: raise the
   finding rather than suppress it. Silently suppressing on an unverifiable skip is how
   a real defect disappears. Do NOT fall back to the record's \`commit\` — that is the
   comparison this step exists to replace.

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
   - AND the file's current \`git hash-object\` equals that skip's stored \`file_sha\`
     (step 3). Missing \`file_sha\`, or a file that no longer reads, means unknowable —
     raise, do not suppress.
   - AND the prior skip record's \`plan\` context matches this round's plan context:
     a skip from a standalone review (\`plan: "none"\`) does NOT suppress a finding
     in a plan-bound review, and vice versa. Two standalone reviews on the same
     branch DO cross-suppress (same \`"none"\` context).

   Print: \`Suppressed N findings from prior reviews (previously skipped by user, code unchanged).\`

6. Output a summary header for the findings that survived:
   \`Review: N issues (X critical, Y informational)\`

7. When writing this round's {branch}-reviews.jsonl record, include \`action\` and
   \`confidence\` for each finding. Use the same fingerprint you computed in step 4.
   For a skip, capture what the user actually saw:
   \`\`\`bash
   git hash-object -- "<that finding's file>"
   \`\`\`
   and store it as \`file_sha\`. Take it at skip time, from the working tree — that is the
   content the decision was made against; a commit hash would record something else.
   - User skips → \`{ "fingerprint":"<computed above>", "action":"skipped", "file":"path", "file_sha":"<git hash-object output>", "confidence":N }\`
   - Manually fixed after review → \`action:"fixed", confidence:N\`
   - Auto-fixed during review → \`action:"auto-fixed", confidence:N\`

   Suppressed findings (step 5) are NOT written — they were already recorded in the
   prior review's entry.

Only \`skipped\` drives future suppression. When uncertain whether two findings
are the same, raise rather than suppress.`;
}
