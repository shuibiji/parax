<!-- AUTO-GENERATED from ship/sections/pr-body.md.tmpl — do not edit directly -->
## Step 19: Create PR/MR

**Idempotency check:** Check if a PR/MR already exists for this branch.

Set `PR_REPO` to the selected target repository. For GitLab API calls, use the actual source and target project IDs (`SOURCE_PROJECT_ID`, `TARGET_PROJECT_ID`) and set `GITLAB_HOST` to the host of the selected target. Query its open entries with `gh pr list --repo "$PR_REPO" --base <base> --head <branch-name> --state open --json number,url,title,headRepositoryOwner,headRepository` or `glab mr list --repo "$PR_REPO" --target-branch <base> --source-branch <branch-name> --output json`; select the exact source repository, source branch and target base. Keep the selected number or GitLab IID as `PR_ID`; bind update and readback to that entry. For a new entry, take its identity from the create receipt. Create only after a successful query yields no exact match. Report a failed query and stop the platform write. Keep partial receipts and retry only an unfinished action.

If an **open** PR/MR already exists: **update** the PR body using
`gh pr edit "$PR_ID" --repo "$PR_REPO" --body-file "$PR_BODY_FILE"` (GitHub) or `glab api --hostname "$GITLAB_HOST" --method PUT "projects/$TARGET_PROJECT_ID/merge_requests/$PR_ID" --field "description=@$PR_BODY_FILE"` (GitLab).
Always regenerate the PR body from scratch using this run's fresh results (test
output, coverage audit, review findings, adversarial review). Never reuse stale PR
body content from a prior run.

**Always update the PR title to start with `v$NEW_VERSION`.** PR titles use the format
`v<NEW_VERSION> <type>: <summary>` — version ALWAYS first, no exceptions, no "custom
title kept intentionally" escape hatch. The shared helper `parax-pr-title-rewrite.ts`
is the single source of truth for the rule.

1. Read the current title: `CURRENT=$(gh pr view "$PR_ID" --repo "$PR_REPO" --json title -q .title)` (or
   `glab mr view "$PR_ID" --repo "$PR_REPO" -F json | jq -r .title`).
2. Compose the inspected `TITLE_SUBJECT` as `<type>: <summary>` from the actual changes. Reuse the existing subject without its version prefix if it already meets that format and describes the changes. For a new entry, compose it the same way. Apply the existing version helper to that subject:
   `NEW_TITLE=$(bun "${PARAX_ROOT}/bin/parax-pr-title-rewrite.ts" "$NEW_VERSION" "$TITLE_SUBJECT")`.
3. If `NEW_TITLE` differs from `CURRENT`, run `gh pr edit "$PR_ID" --repo "$PR_REPO" --title "$NEW_TITLE"` (or
   `glab mr update "$PR_ID" --repo "$PR_REPO" -t "$NEW_TITLE"`).
4. **Self-check:** read the selected entry’s full title back and compare it with `NEW_TITLE`. If it differs, retry the title edit once; report a remaining mismatch and stop before recording delivery.

This keeps the title truthful when Step 12's queue-drift detection rebumps a stale
version, and forces the format on PRs that were created without it.

Use the same composed and inspected title and body for both update and create. Only for the specific GitHub `repository.pullRequest.projectCards` retirement error on update, use the selected GitHub REST endpoint `repos/$PR_REPO/pulls/$PR_ID` with that identical content and permission. Read back both fields from that exact entry and compare with the complete inspected title and body before continuing to Step 20.

If no PR/MR exists: create a pull request (GitHub) or merge request (GitLab) using
the platform and base branch selected in Step 1.

The PR/MR body should contain these sections (omit a section entirely when its step
did not run or produced nothing):

```
## Summary
<Summarize ALL changes being shipped. Run `git log <comparison-ref>..HEAD --oneline` against the remote base merged in Step 3 to
enumerate every commit. Exclude the VERSION/CHANGELOG metadata commit (that's this
PR's bookkeeping, not a substantive change). Group the remaining commits into logical
sections (e.g., "**Performance**", "**Dead Code Removal**", "**Infrastructure**").
Every substantive commit must appear in at least one section. If a commit's work
isn't reflected in the summary, you missed it.>

## Test Coverage
<If Step 7 ran: __PARAX_STEP7_DIAGRAM__; if legitimately skipped: state the actual reason and unexamined scope.>
<If Step 7 ran: "Tests: {before} → {after} (+{delta} new)" and the actual coverage percentage or unknown. Include the user's coverage risk decision or override when applicable.>

## Pre-Landing Review
<findings from Step 9, or "No issues found.">

## Adversarial Review
<verdict/finding summary from Step 11, or omit if it did not run>

## Scope Drift
<Include the full Scope Check: CLEAN, any confirmed drift and missing requirements, or a blank status with the reason if evidence is insufficient.>
<Omit this section only if Scope Check did not run.>

## Plan Completion
<Write this section using the Step 8 handoff below.>

## Verification Results
<If verification ran: summary from Step 8.1 (N PASS, M FAIL, K SKIPPED)>
<If skipped: reason (no plan, no runnable verification)>

## QA Evidence
<Exact `qa_run_id`, `qa_result`, and `qa_unverified` from bounded Ship QA. For standalone or Plan-without-CASE, state NOT_APPLICABLE without inventing a run. Retain accepted UNVERIFIED as UNVERIFIED.>

## Test plan
<one checked line per suite actually run in Step 5 / re-verified in Step 16, with the
REAL counts from that output (e.g. "- [x] bun test: 98 pass, 0 fail"). Never invent a
suite that did not run. List actual failures separately and explain why each unverified suite remains unverified. Include applicable project eval results/cost, design evidence, TODO and verbatim documentation_section. Keep private evidence paths in the handoff.>
```

**Compose-then-send:** write the composed body to a temp file and pass the SAME file
to `gh`/`glab` — the bytes you reviewed are exactly the bytes sent. The PR body is
world-readable on a public repo: before sending, re-read the composed body once for
anything that looks like a credential or internal secret and remove it.

Write the body through the `## Plan Completion` heading, then append its text from the Step 8
handoff. In pipeline mode only the user's explicit choice A sets `PLAN_TOTAL=-1`:

```bash
if [[ "$SHIP_MODE" == standalone ]]; then
  printf '%s\n' 'No project plan selected — standalone ship.'
elif [[ "$PLAN_TOTAL" == -1 ]]; then
  reason=$(jq -er .reason "$STEP8_AUDIT_FILE") || exit $?
  printf '%s\n' "$reason"
else
  printf '%s\n' '__PARAX_STEP8_SUMMARY__'
fi >> "$PR_BODY_FILE"
```

Append any manual verifications retained in Step 8, then the remaining PR sections.
**Exact audit insertion:** replace each applicable token once with the unchanged text from
its receipt. A missing required field, an insertion error, or any remaining `__PARAX_STEP`
token stops sending.

```bash
bun -e '
import {readFileSync, writeFileSync} from "node:fs";
const [path, coverage, completion] = process.argv.slice(1);
let body = readFileSync(path, "utf8");
for (const [file, key, token] of [
  [coverage, "diagram", "__PARAX_STEP7_DIAGRAM__"],
  [completion, "summary", "__PARAX_STEP8_SUMMARY__"],
]) {
  if (!file) { continue; }
  const value = JSON.parse(readFileSync(file, "utf8"))[key];
  if (typeof value !== "string") { throw new Error(`missing ${key}`); }
  if (body.split(token).length !== 2) { throw new Error(`expected exactly one ${token}`); }
  body = body.replace(token, () => value);
}
if (body.includes("__PARAX_STEP")) { throw new Error("unresolved ParaX audit token"); }
writeFileSync(path, body);
' "$PR_BODY_FILE" "${STEP7_AUDIT_FILE:-}" "${STEP8_SUMMARY_FILE:-}" || exit $?
```

For managed `autopilot`, before each create or update, save all assumptions and events to `receiptPath`. Run `prHeaderCommand` with `receiptPath` as its last argument and prepend its stdout verbatim before Summary. It lists assumptions, automatic decisions and skipped reviews with reasons under `auto_policy`. Keep it in the inspected file and verify it on readback. For managed Ship, return Step 20 inputs in the receipt’s `ledger` after readback. The parent alone executes Step 20 after checking the gates. Stop at the verified PR/MR: never merge, force push or release. Standalone Ship retains its existing permissions.

**If GitHub:**

```bash
gh pr create --repo "$PR_REPO" --base <base> --title "$NEW_TITLE" --body-file "$PR_BODY_FILE"

```

**If GitLab:**

```bash
# MR title MUST start with v$NEW_VERSION — enforced on every run, no exceptions.
glab api --hostname "$GITLAB_HOST" --method POST "projects/$SOURCE_PROJECT_ID/merge_requests" -F "target_project_id=$TARGET_PROJECT_ID" -f source_branch=<branch-name> -f target_branch=<base> -f "title=$NEW_TITLE" --field "description=@$PR_BODY_FILE"
```

**If neither CLI is available:**
Print the branch name, remote URL, and instruct the user to create the PR/MR manually
via the web UI. Report a partial delivery; do not write shipped.

**Output the actual PR/MR URL** after platform readback confirms the title and body. In standalone Ship, only then proceed to Step 20. In managed Ship, return the verified URL and Step 20 ledger inputs in the receipt instead.

---
