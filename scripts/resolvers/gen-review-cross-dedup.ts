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

**Scope: this round's core-check findings and the merged checklist findings (including merged
gap re-check results), before Fix-First classification.** This step runs before the adversarial
review, so findings that pass raises later are NOT filtered here — a finding the user
skipped in an earlier round can still reach Fix-First by that route. Say so when it
happens ("this was skipped in a prior review; the adversarial pass re-raised it")
rather than presenting it as new.

1. Read this branch's machine ledger records only:
   \`\`\`bash
   bun \${PARAX_ROOT}/bin/parax-review-log.ts read --branch || exit $?
   \`\`\`
   Parse the JSON array output (the records before \`---HEAD---\`). A validated empty array means
   the optional family is absent. Any non-zero read is malformed, ambiguous, or unreadable data:
   STOP and report it; never treat the failure as "no prior reviews" or use partial rows.

   **If no prior reviews exist, or none of them carry a \`findings\` array: skip this
   step silently.** Print nothing and continue to Fix-First.

2. Only a record whose \`findings\` is an array carries finding entries; a numeric \`findings\`
   (as on \`codex-review\`, \`outside-voice\`, or \`design-review-lite\` records) is a count, so skip
   it. From each \`findings\` array, collect entries where:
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

   Every skipped entry has a strictly parsed \`file_sha\`. If the file is unreadable now,
   what the user saw cannot be compared. Fail OPEN: raise the finding rather than suppress it.
   Silently suppressing on an unverifiable skip is how a real defect disappears.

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
     (step 3). A file that no longer reads means unknowable — raise, do not suppress.
   - AND the prior skip record's \`plan\` context matches this round's plan context:
     a skip from a standalone review (\`plan: "none"\`) does NOT suppress a finding
     in a plan-bound review, and vice versa. Two standalone reviews on the same
     branch DO cross-suppress (same \`"none"\` context).

   Print: \`Suppressed N findings from prior reviews (previously skipped by user, code unchanged).\`
   Print it only when at least one finding was suppressed.

6. Output a graded summary header for the ordinary findings that actually remain:
   \`Review: N issues (X critical, Y informational)\`. Simplification suggestions stay in their own
   list and are not counted in this header.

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
