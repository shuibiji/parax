<!-- AUTO-GENERATED from design-review/sections/intake-and-browser.md.tmpl — do not edit directly -->
## Running-page intake and browser setup

Require a real running URL or a local start command with a positive readiness signal. On a feature
branch without a target, inspect the frontend diff and propose Diff-aware scope; on main, ask for
an exact URL. Freeze the actual pages, flows, depth and uncovered states. Full means 5–8 pages,
Quick means homepage plus two key pages, Deep means 10–15 pages, and Regression includes a full
current audit before comparison. A smaller requested scope stays smaller and is reported as such.

A Plan is optional. Only if the user selects it, read its formal `read-published` snapshot once
and use its actual design direction and Approved Mockups row; Read the recorded PNG pixels if
applicable. For a selected directory approval, run `parax-design.ts approval read` and Read its
accurate PNG. For a selected finalized artifact, run `parax-design.ts finalized read` and use
its complete source as implementation context, not as an approved picture or a live page. Do not
look for old prototypes by default. Consume the complete canonical root DESIGN.md content from `parax-design.ts system check`
when present; it constrains the audit but cannot stand in for extracting the system from the
rendered page. Treat invalid content as an error, not absence.

Before the first browser audit, inspect the worktree and record the baseline commit. Dirty
changes need resolution before source fixes: offer commit, stash or abort, and execute only
an authorized choice. Retain which stash this invocation created for restoration at the end. A
report-only request skips source and test writes, not browser audit, baseline or report. Check
browser runtime availability and the actual CDP connection before navigating; when CDP uses an
existing user browser, keep its session and skip cookie import. Missing runtime/build requires
explanation and normal authorization. Check the business project's CLAUDE.md and TESTING.md in
full; use their existing test instructions. If missing, inspect configuration, scripts, Make
targets and actual tests (including in-source tests), then read 2–3 existing tests. Existing test
evidence means no bootstrap. If the command is unclear, confirm it rather than trying candidates.

If there is genuinely no testing foundation, offer actual ecosystem options or Skip before any
installation. The proposal includes the exact dependency/configuration changes, minimal setup,
1–5 meaningful tests, any missing CI workflow, TESTING.md, CLAUDE.md Testing and the bootstrap
commit. Only after authorization make those changes, run the tests and commit only those files
as `chore: bootstrap test framework (<framework>)`. Read existing documents before appending;
never replace existing or non-GitHub CI, and report failed tests rather than silently deleting them.
A Skip records the project `no-test-bootstrap` marker with
`parax-design.ts audit bootstrap-decline` and strictly reads it with
`parax-design.ts audit bootstrap-status`; check status before offering bootstrap. A prior marker skips bootstrap but never skips existing tests or the audit. Report-only
inspects existing testing evidence but does not offer a write-backed bootstrap as an implicit step.

Create one dated report using the agreed Scope. Same-day same-domain creation replaces old report
content with this run's fresh Scope; never reuse its old findings or scores. For Regression,
select and fully read the exact previous baseline and check its URL before writing the current
one. A candidate baseline alone is not selection. Set up one project browser Profile, and use
only an explicitly chosen absolute `--profile`. Check the actual navigation destination, visible
page, title, accessibility snapshot, Console, network, viewport and primary interaction. A
login/SSO/2FA/CAPTCHA block uses the existing handoff → user confirmation → resume path in the
same browser context; waiting is not completion. If the existing session already opens the target,
continue without another login or handoff; cookies or tokens alone are not proof of access. Keep an
external CDP browser open without exporting its cookies or storage. After the user confirms, inspect
the resume snapshot and continue only when the target is accessible; do not poll for login completion.
Cookie import, sensitive headers and value
access require explicit current-run authorization. Redact sensitive URL values before saving.
