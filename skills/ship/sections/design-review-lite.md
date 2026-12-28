<!-- AUTO-GENERATED from ship/sections/design-review-lite.md.tmpl — do not edit directly -->
### Step 10: Design Review Lite (frontend diffs only)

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

Read changed frontend files in full, not just the diff hunks. For a deletion, review the removed content in this diff. Treat untracked files as additions.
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

Before any optional external opinion, record this static pass on the current branch:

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
there are no findings. The row omits `plan`. It records only this static pass: later external findings
go to the same disposition and are never written back into it.

On success, use the returned `ledgerPath` and `records`. On a write error, report the diagnostic,
keep the findings for disposition and continue the independent design check if applicable.

### External design check

The adapter honors `external_reviews`. If disabled, skip the opinion and keep the static findings.
Run one read-only check using the configured reviewer and effort. Only a `codex` target uses `web_search="cached"`. Never try a third agent.
Use Ship's exact comparison base. Pass the frontend paths and their untracked subset as compact,
single-line JSON arrays of repository-relative strings, using [] for an empty list. The adapter
checks availability as part of the call. Fill the design-system line from the check already run:
use its status and full content when canonical, its status when missing, or the original diagnostic
as a JSON string on failure. Use single-line JSON so line breaks in the content are preserved.
Claude and AGY have no shell. Include Ship's complete tracked frontend patch from the same base through the
working tree, including deleted content, as a single-line JSON string. Use "" for an untracked-only diff.

```bash
CODEX_TIMEOUT_MS=300000 bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude run consult <<'PARAX_DESIGN_LITE'
Review the maintainer's repository in read-only mode. Do not read or execute
installed assistant files under ~/.claude/, ~/.agents/ or ~/.gemini/, or at .claude/skills/ or agents/openai.yaml
at the repository root. Review the repository's own source, including its skills/ directory.
Comparison base: <Ship comparison base>
Frontend paths: <frontend paths JSON>
Untracked frontend paths: <untracked frontend paths JSON>
Tracked frontend patch: <tracked frontend patch JSON>
Design system: <design system context JSON>
Review changes from that base through the current working tree on these paths, including committed, staged and unstaged changes. For a deletion, review the removed content in this diff. Treat untracked files as additions. Use existing files in full as context and cite only changes in this scope.
Use the supplied design system. If it is missing, use general principles. If its check failed, defer only judgments that depend on it. Do not report patterns explicitly approved in DESIGN.md, third-party or vendor styles, CSS resets or normalize stylesheets, test fixtures, or generated or minified styles.
Judge the first check on the first screen. Answer these 7 litmus checks with YES or NO: 1. Is the application, service, or screen purpose immediately recognizable? 2. Is there one strong visual anchor? 3. Can the page be understood by scanning headlines alone? 4. Does each section have one job? 5. Is every card necessary? 6. Does motion improve hierarchy or atmosphere? 7. Would the design still feel premium with all decorative shadows removed?
If a required read fails, report the original diagnostic and name the affected checks. Leave only those unanswered and answer the rest with YES or NO. Use readable evidence for hard rejections and findings. List every hard rejection that applies: 1. a generic SaaS card-grid first screen; 2. beautiful imagery with weak identity; 3. a strong headline without a clear action; 4. busy imagery behind text; 5. sections repeating the same mood or promotional claim; 6. a carousel without a narrative purpose; 7. app UI that stacks cards instead of providing a layout. Limit findings to problems introduced or worsened by this diff. Report up to five design findings in order of importance, each citing file:line.
PARAX_DESIGN_LITE
```

The adapter allows 300000ms. If the host supports a 360000ms foreground timeout, use it.
Otherwise start the command in the background and wait for the same call to finish. Only `status:"ok"` with
non-empty `agent_text` is usable. If the CLI is not installed, skip the optional opinion. On an
authentication error, timeout, empty response or other failure, report its actual reason or diagnostic
and keep the static findings. Uppercase the result's `agent` (codex, claude, or agy) for `<AGENT>`. Present usable output under `<AGENT> (design):`, merged with the static
findings above. Apply the same scope, design-system exemptions and three disposition paths.

Hand AUTO-FIX and ASK findings to Ship's unified Fix-First flow: apply the mechanical CSS fixes there and
raise each ASK finding with a recommended fix. Run the verification required by each fix under the existing authorization.

Leave ASK items to the user's fix-or-accept decision. Keep visual judgments that need a running page as `/parax:design-review` recommendations, not confirmed defects. No optional page report is required for release. Keep this static result separate from full design review and the Plan's own acceptance requirements.
