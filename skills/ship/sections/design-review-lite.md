<!-- AUTO-GENERATED from ship/sections/design-review-lite.md.tmpl — do not edit directly -->
## Step 10: Design Review Lite (frontend diffs only)

## Design Review Lite — frontend diffs only

Use Ship's existing diff and actual changed frontend paths, including untracked frontend sources.
If the diff is unavailable, report the error and leave this pass unrecorded.
A frontend test can also match the scope flag. Skip silently without a ledger row only if Ship
found no changed frontend implementation paths.

This is a static source pass, not a browser review. First run
`bun "${PARAX_ROOT}/bin/parax-design.ts" system check`:

- Exit zero with `status:"missing"`: the project has no design system; check against general design
  principles.
- Exit zero with `status:"canonical"`: check every item against the returned complete design system
  (`content` and its eight `sections`); do not report anything it explicitly approves.
- On a nonzero exit, report the original diagnostic and defer judgments that need the design system,
  including whether it approves a pattern. Do not treat a failed read as a missing file or act on
  an unverified design violation. Continue independent checks, such as whether the diff removed an interaction test.

Do not read the returned `target` or root `DESIGN.md` directly.

Read changed regular frontend files in full, not just the diff hunks. For a deletion, review the removed content in this diff. Treat untracked regular files as additions. For an untracked symlink, read its link text, not its target.
Use the related tests as context; silently skip absent optional tests. If required source or a known
related test cannot be read, report the original diagnostic. Defer only judgments and fixes that need
that evidence; retain other findings and continue the independent checks.
Report only problems introduced or worsened by this diff. Check six categories:

1. Formulaic design: purple, violet, or indigo gradient backgrounds; blue-to-purple color schemes;
   three-column grids that repeat an icon in a colored circle, a bold title, and a two-line description;
   decorative icons in colored circles; and generic hero copy. In the changed files, flag centering
   when more than 60% of text containers are center-aligned. Flag uniform rounding when more than
   80% of border-radius declarations use the same value of at least 16px.
2. Typography: body text under 16px, more than 3 font families added by the change, skipped heading
   levels, and blacklisted fonts (Papyrus, Comic Sans, Lobster, Impact, Jokerman).
3. Spacing and layout: fixed widths without responsive handling, new `!important`, overflow and
   clipping, and fixed positioning. For body text containers without a max width, check whether a
   wrapper already limits line length. Flag unconstrained text that can run too wide (for example,
   past 75 characters per line).
4. Interaction, states, and accessibility: interactive elements missing hover or focus states,
   `outline` removed without a replacement focus style, tap targets under 44px; loading, empty,
   error, disabled, and validation states the diff changed; semantic structure, labels, focus order,
   keyboard reachability, obvious contrast problems, and whether the page responds to a
   reduced-motion preference.
5. Drift from DESIGN.md, when it exists: colors outside the palette, fonts outside the type list,
   spacing outside the agreed values, and unconfirmed changes to fonts, colors, spacing, radius,
   shadow, or motion.
6. Whether the diff removes or bypasses existing visual or interaction tests.

Do not report patterns explicitly approved in DESIGN.md, third-party or vendor styles, CSS resets or normalize stylesheets, test fixtures, or generated or minified styles.

Route every finding into one of three paths:

- **AUTO-FIX**: only mechanical CSS fixes qualify. Each needs clear evidence, a single remedy, and
  no design choice. Examples include restoring a visible focus indicator after `outline` was removed
  without a replacement, fixing specificity to remove a new `!important`, or setting undersized
  body text to 16px.
- **ASK**: bring all other confirmed findings to Fix-First with a recommended fix. These include
  design choices about formulaic layouts, type hierarchy, spacing, missing interaction states, or
  drift from DESIGN.md. A removed or bypassed visual or interaction test that weakens coverage also
  belongs here, even if restoring it would be straightforward.
- **Visual recommendation**: use this when the source alone suggests a problem that needs a visual
  check, such as a three-column icon grid, a decorative icon, or a tap target whose effective size
  is unclear from the CSS. Name the location and recommend `/parax:design-review` against the running page; do not fix it automatically.

Under Design Review, report the total and the counts for AUTO-FIX, ASK, and visual recommendations.
Then show each finding with its `file:line`, the problem, and its disposition.
Count each finding once. State any coverage limit; report no issues only for a completed pass.

Before any optional Codex opinion, record this static pass on the current branch:

```bash
echo '{"type":"design-review-lite","status":"<clean|issues_found>","frontend_files":N,"findings":N,"mechanical_issues":N,"unresolved_visual_recommendations":N}' | bun "${PARAX_ROOT}/bin/parax-review-log.ts" write
```

Substitute every placeholder from this pass. `frontend_files` counts the changed frontend implementation
files in scope, including any that could not be read or had no findings. `findings` is the total of this static pass: AUTO-FIX,
ASK, and visual recommendations all count. `mechanical_issues` counts mechanical CSS defects
actually fixed when the row is written; the fixes run later in Fix-First, so defects not yet fixed do
not count. `unresolved_visual_recommendations` counts the visual recommendations. With known scope
and actual findings, write `issues_found` even if some checks remain open. Write `clean` only when
all applicable checks are complete and `findings` is zero; omit the row if coverage is incomplete and
there are no findings. The row omits `plan`. It records only this static pass: later Codex findings
go to the same disposition and are never written back into it.

On success, use the returned `ledgerPath` and `records`. On a write error, report the diagnostic,
keep the findings for disposition and continue the independent design check if applicable. Do not
claim the dashboard has this result until persistence is confirmed. If the result is uncertain,
check the current branch record before any retry.

### Codex design check (automatic when available)

Run one read-only check through the adapter, which uses reasoning effort `high` and `web_search="cached"`.
Use Ship's exact comparison base. Pass the frontend paths and their untracked subset as compact,
single-line JSON arrays of repository-relative strings, using [] for an empty list. The adapter
checks availability as part of the call. Fill the design-system line from the check already run:
use its status and full content when canonical, its status when missing, or the original diagnostic
as a JSON string on failure. Use single-line JSON so line breaks in the content are preserved.

```bash
CODEX_TIMEOUT_MS=300000 bun "${PARAX_ROOT}/bin/parax-codex.ts" run consult high <<'PARAX_DESIGN_LITE'
Comparison base: <Ship comparison base>
Frontend paths: <frontend paths JSON>
Untracked frontend paths: <untracked frontend paths JSON>
Design system: <design system context JSON>
Review changes from that base through the current working tree on these paths, including committed, staged and unstaged changes. For a deletion, review the removed content in this diff. Treat untracked regular files as additions. For an untracked symlink, read its link text, not its target. Use existing regular files in full as context and cite only changes in this scope.
Use the supplied design system. If it is missing, use general principles. If its check failed, defer only judgments that depend on it. Do not report patterns explicitly approved in DESIGN.md, third-party or vendor styles, CSS resets or normalize stylesheets, test fixtures, or generated or minified styles.
Judge the first check on the first screen. Answer these 7 litmus checks with YES or NO: 1. Is the application, service, or screen purpose immediately recognizable? 2. Is there one strong visual anchor? 3. Can the page be understood by scanning headlines alone? 4. Does each section have one job? 5. Is every card necessary? 6. Does motion improve hierarchy or atmosphere? 7. Would the design still feel premium with all decorative shadows removed?
If a required read fails, report the original diagnostic and name the affected checks. Leave only those unanswered and answer the rest with YES or NO. Use readable evidence for hard rejections and findings. List every hard rejection that applies: 1. a generic SaaS card-grid first screen; 2. beautiful imagery with weak identity; 3. a strong headline without a clear action; 4. busy imagery behind text; 5. sections repeating the same mood or promotional claim; 6. a carousel without a narrative purpose; 7. app UI that stacks cards instead of providing a layout. Limit findings to problems introduced or worsened by this diff. Report up to five design findings in order of importance, each citing file:line.
PARAX_DESIGN_LITE
```

Use Bash timeout 360000, above the adapter's internal 300000ms clock. Only `status:"ok"` with
non-empty `agent_text` is usable. If the CLI is not installed, skip the optional opinion. On an
authentication error, timeout, empty response or other failure, report its actual reason or diagnostic
and keep the static findings. Present usable output under `CODEX (design):`, merged with the static
findings above. Apply the same scope, design-system exemptions and three disposition paths.

Hand AUTO-FIX and ASK findings to Ship's unified Fix-First flow: apply the mechanical CSS fixes there and
raise each ASK finding with a recommended fix. Run the verification required by each fix under the existing authorization.
`ship_tests=false` skips only project test reruns for missing or stale records.

Before the static pass, list finalized running-page audits:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts audit list
```

The command must exit zero before its JSON is used. A validated empty list means no audit state exists;
a non-zero result means an existing audit candidate is incomplete, malformed, or unreadable, so STOP
and report the parser error instead of treating it as absent evidence.

Show exact relevant `design-review` report pointers alongside the separate lite result. Existing full
Design evidence is informational unless it matches the shipped surface and commit; it does not replace
the current static diff pass. The lite pass never replaces a full running-page Design review.

In pipeline mode, when the selected Plan has Approved Mockups and this ship contains a user-visible
frontend diff, select only a finalized audit bound to that exact Plan and verify its current evidence:

```bash
VISUAL_COMPARISON_RUN_DIR="<exact-audit-dir>" \
VISUAL_COMPARISON_PLAN_FILE="$PLAN_PATH" \
bun ${PARAX_ROOT}/bin/parax-visual-compare.ts check-current
```

Exit 0 is current PASS evidence. Exit 3 with validated JSON means missing, stale, or UNVERIFIED
evidence; it blocks Ship and routes to `/design-review` against the current implementation. Exit 2
with validated JSON is a completed visual FAIL: ask whether to stop and fix it or explicitly accept
that exact visual deviation. A non-zero exit without the closed JSON means the existing artifact is
malformed or unreadable: STOP and report the concrete parser error instead of treating it as missing
or continuing from partial fields. Acceptance records the audit ID, target/result identities, reason,
and mitigation in the Ship ledger/PR evidence; it never changes the comparison itself to PASS. A Plan
without Approved Mockups and a standalone Ship skip this evidence gate and retain the normal static
pass.

If mechanical findings are fixed, rerun the affected tests and this section before continuing. Keep
visual judgments as explicit `/design-review` recommendations. Feed only proven mechanical defects to
Fix-First. Do not relabel `plan-design-review`, `design-review`, or `design-review-lite` rows as one
another.
