<!-- AUTO-GENERATED from ship/sections/pr-body.md.tmpl — do not edit directly -->
## Step 19: Create PR/MR

**Idempotency check:** Check if a PR/MR already exists for this branch.

**If GitHub:**
```bash
gh pr view --json url,number,state -q 'if .state == "OPEN" then "PR #\(.number): \(.url)" else "NO_PR" end' 2>/dev/null || echo "NO_PR"
```

**If GitLab:**
```bash
glab mr view -F json 2>/dev/null | jq -r 'if .state == "opened" then "MR_EXISTS" else "NO_MR" end' 2>/dev/null || echo "NO_MR"
```

If an **open** PR/MR already exists: **update** the PR body using
`gh pr edit --body-file "$PR_BODY_FILE"` (GitHub) or `glab mr update -d ...` (GitLab).
Always regenerate the PR body from scratch using this run's fresh results (test
output, coverage audit, review findings, adversarial review). Never reuse stale PR
body content from a prior run.

**Always update the PR title to start with `v$NEW_VERSION`.** PR titles use the format
`v<NEW_VERSION> <type>: <summary>` — version ALWAYS first, no exceptions, no "custom
title kept intentionally" escape hatch. The shared helper `parax-pr-title-rewrite.ts`
is the single source of truth for the rule.

1. Read the current title: `CURRENT=$(gh pr view --json title -q .title)` (or
   `glab mr view -F json | jq -r .title`).
2. Compute the corrected title:
   `NEW_TITLE=$(bun ${PARAX_ROOT}/bin/parax-pr-title-rewrite.ts "$NEW_VERSION" "$CURRENT")`.
   The helper handles three cases: title already correct (no-op), title has a
   different legacy or current `v<dot-separated version>` prefix (replace it), or title has no version prefix
   (prepend one).
3. If `NEW_TITLE` differs from `CURRENT`, run `gh pr edit --title "$NEW_TITLE"` (or
   `glab mr update -t "$NEW_TITLE"`).
4. **Self-check:** re-fetch the title and assert it starts with `v$NEW_VERSION `. If it
   does not, retry the edit once. If still wrong, surface the failure to the user.

This keeps the title truthful when Step 12's queue-drift detection rebumps a stale
version, and forces the format on PRs that were created without it.

Print the existing URL and continue to Step 20.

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
<If Step 7 ran: __PARAX_STEP7_DIAGRAM__; if skipped: "All new code paths have test coverage.">
<If Step 7 ran: "Tests: {before} → {after} (+{delta} new)">

## Pre-Landing Review
<findings from Step 9, or "No issues found.">

## Adversarial Review
<verdict/finding summary from Step 11, or omit if it did not run>

## Scope Drift
<If scope drift ran: "Scope Check: CLEAN" or list of drift/creep findings>
<If no scope drift: omit this section>

## Plan Completion
<Pipeline mode: __PARAX_STEP8_SUMMARY__>
<Standalone mode: "No project plan selected — standalone ship.">

## Verification Results
<If verification ran: summary from Step 8.1 (N PASS, M FAIL, K SKIPPED)>
<If skipped: reason (no plan, no runnable verification)>

## QA Evidence
<Exact `qa_run_id`, `qa_result`, and `qa_unverified` from bounded Ship QA. For standalone or Plan-without-CASE, state NOT_APPLICABLE without inventing a run. Retain accepted UNVERIFIED as UNVERIFIED.>

## Test plan
<one checked line per suite actually run in Step 5 / re-verified in Step 16, with the
REAL counts from that output (e.g. "- [x] bun test: 98 pass, 0 fail"). Never invent a
suite that did not run; if tests were skipped entirely, state why instead.>

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

**Compose-then-send:** write the composed body to a temp file and pass the SAME file
to `gh`/`glab` — the bytes you reviewed are exactly the bytes sent. The PR body is
world-readable on a public repo: before sending, re-read the composed body once for
anything that looks like a credential or internal secret and remove it.

**Exact audit insertion:** never redraw the coverage diagram or rewrite the Plan summary.
Compose with the literal tokens above, then replace each token from its Step 7/8 JSON file
using code, not model transcription. Pipeline mode replaces both tokens; standalone mode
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
PR_BODY_FILE=$(mktemp)
cat > "$PR_BODY_FILE" <<'PR_BODY_EOF'
<PR body from above>
PR_BODY_EOF
# PR title MUST start with v$NEW_VERSION — enforced on every run, no exceptions.
gh pr create --base <base> --title "v$NEW_VERSION <type>: <summary>" --body-file "$PR_BODY_FILE"
rm -f "$PR_BODY_FILE"
```

**If GitLab:**

```bash
# MR title MUST start with v$NEW_VERSION — enforced on every run, no exceptions.
glab mr create -b <base> -t "v$NEW_VERSION <type>: <summary>" -d "$(cat <<'EOF'
<MR body from above>
EOF
)"
```

**If neither CLI is available:**
Print the branch name, remote URL, and instruct the user to create the PR/MR manually
via the web UI. Do not stop — the code is pushed and ready.

**Output the PR/MR URL** — then proceed to Step 20.

---
