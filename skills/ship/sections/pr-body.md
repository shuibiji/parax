<!-- AUTO-GENERATED from ship/sections/pr-body.md.tmpl — do not edit directly -->
## Step 19: Create PR/MR

**Idempotency check:** Check if a PR/MR already exists for this branch.

Set `PR_REPO` to the selected target repository. Query its open entries with `gh pr list --repo "$PR_REPO" --head <branch-name> --state open --json number,url,title,headRepositoryOwner,headRepository` or `glab mr list --repo "$PR_REPO" --source-branch <branch-name> --output json`; select the exact source repository and branch. Keep the selected number or GitLab IID as `PR_ID`; bind update and readback to that entry. For a new entry, take its identity from the create receipt. Only a successful empty result means no open entry. Report a failed query and stop the platform write. Keep partial receipts and retry only an unfinished action.

If an **open** PR/MR already exists: **update** the PR body using
`gh pr edit "$PR_ID" --repo "$PR_REPO" --body-file "$PR_BODY_FILE"` (GitHub) or `glab mr update "$PR_ID" --repo "$PR_REPO" -d ...` (GitLab).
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
the platform detected in the preamble.

The PR/MR body should contain these sections (omit a section entirely when its step
did not run or produced nothing):

```
## Summary
<Summarize ALL changes being shipped. Run `git log <base>..HEAD --oneline` to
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
<If scope drift ran: "Scope Check: CLEAN" or list of drift/creep findings>
<If no scope drift: omit this section>

## Plan Completion
<Pipeline with an actual summary: __PARAX_STEP8_SUMMARY__; otherwise give the actual reason and limitations.>
<Standalone mode: "No project plan selected — standalone ship.">

## Verification Results
<If verification ran: summary from Step 8.1 (N PASS, M FAIL, K SKIPPED)>
<If skipped: reason (no plan, no runnable verification)>

## QA Evidence
<Exact `qa_run_id`, `qa_result`, and `qa_unverified` from bounded Ship QA. For standalone or Plan-without-CASE, state NOT_APPLICABLE without inventing a run. Retain accepted UNVERIFIED as UNVERIFIED.>

## Test plan
<one checked line per suite actually run in Step 5 / re-verified in Step 16, with the
REAL counts from that output (e.g. "- [x] bun test: 98 pass, 0 fail"). Never invent a
suite that did not run. List actual failures separately and explain why each unverified suite remains unverified. Include applicable project eval results/cost, design evidence, optional feedback, TODO and verbatim documentation_section. Keep private evidence paths in the handoff.>

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

**Compose-then-send:** write the composed body to a temp file and pass the SAME file
to `gh`/`glab` — the bytes you reviewed are exactly the bytes sent. The PR body is
world-readable on a public repo: before sending, re-read the composed body once for
anything that looks like a credential or internal secret and remove it.

**Exact audit insertion:** never redraw the coverage diagram or rewrite the Plan summary.
Compose with the literal tokens above, then replace each token from its Step 7/8 JSON file
using code, not model transcription. Include each token only when the corresponding applicable audit produced its text; missing required evidence stops sending. Explicitly skipped or partial work retains its real reason. Standalone mode
uses the fixed sentence and must not include the Step 8 token. Assert each applicable token
occurs exactly once before replacement and that no `__PARAX_STEP` token remains afterward.
The inserted strings must be exactly `diagram` and `summary`, including whitespace.

```bash
python3 - "$PR_BODY_FILE" "${STEP7_AUDIT_FILE:-}" "${STEP8_AUDIT_FILE:-}" <<'PY'
import json
import sys
from pathlib import Path

body_path = Path(sys.argv[1])
body = body_path.read_text(encoding="utf-8")
replacements = {}
if sys.argv[2]:
    replacements["__PARAX_STEP7_DIAGRAM__"] = json.loads(
        Path(sys.argv[2]).read_text(encoding="utf-8")
    )["diagram"]
if sys.argv[3]:
    replacements["__PARAX_STEP8_SUMMARY__"] = json.loads(
        Path(sys.argv[3]).read_text(encoding="utf-8")
    )["summary"]
for token, value in replacements.items():
    if body.count(token) != 1:
        raise SystemExit(f"expected exactly one {token}")
    body = body.replace(token, value)
if "__PARAX_STEP" in body:
    raise SystemExit("unresolved ParaX audit token")
body_path.write_text(body, encoding="utf-8")
PY
```

**If GitHub:**

```bash
gh pr create --repo "$PR_REPO" --base <base> --title "$NEW_TITLE" --body-file "$PR_BODY_FILE"

```

**If GitLab:**

```bash
# MR title MUST start with v$NEW_VERSION — enforced on every run, no exceptions.
glab mr create --repo "$PR_REPO" -b <base> -t "$NEW_TITLE" -d "$(cat "$PR_BODY_FILE")"
```

**If neither CLI is available:**
Print the branch name, remote URL, and instruct the user to create the PR/MR manually
via the web UI. Report a partial delivery; do not write shipped.

**Output the actual PR/MR URL** after platform readback confirms the title and body. Only then proceed to Step 20.

---
