/**
 * @fileoverview 构建跨轮评审发现的去重规则
 */

/**
 * 生成评审发现分类前的跨轮去重规则
 *
 * 由以下 Skills 在并行清单审查后消费
 * - review
 * - ship
 * @returns 跳过项指纹文件摘要和计划范围的去重规则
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
   bun \${PARAX_ROOT}/bin/parax-review-log.ts read || exit $?
   \`\`\`
   Parse the JSON array output (the records before \`---HEAD---\`). A validated empty array means
   the optional family is absent. Any non-zero read is malformed, ambiguous, or unreadable data:
   STOP and report it; never treat the failure as "no prior reviews" or use partial rows.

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

   Every skipped entry has a strictly parsed \`file_sha\`. If the file is unreadable now,
   what the user saw cannot be compared. Fail OPEN: raise the finding rather than suppress it.
   Silently suppressing on an unverifiable skip is how a real defect disappears. Do NOT fall back
   to the record's \`commit\` — that is the comparison this step exists to replace.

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
