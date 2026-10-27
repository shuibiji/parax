<!-- AUTO-GENERATED from ship/sections/design-review-lite.md.tmpl — do not edit directly -->
## Step 10: Design Review Lite (frontend diffs only)

## Design Review Lite — frontend diffs only

Run this section only when the Ship diff touches frontend files. A diff with only backend code, docs,
tests, or generated metadata skips it and writes no ledger row.

This is a static source pass, not a browser review. First run
`bun ${PARAX_ROOT}/bin/parax-design.ts system check`:

- Exit zero with `status:"missing"`: the project has no design system; check against general design
  principles.
- Exit zero with `status:"canonical"`: check every item against the returned complete design system
  (`content` and its eight `sections`); do not report anything it explicitly approves.
- Any nonzero exit: the root design system is malformed or unreadable. STOP; do not treat it as
  absent.

Do not read the returned `target` or root `DESIGN.md` directly.

Read each changed frontend file in full, not just the diff hunks, together with the related tests.
Check six categories:

1. Formulaic design: purple-to-blue gradients, three columns of colored circle icon plus title plus
   two-line description, decorative colored circle icons, nearly everything centered, one large
   border radius on every element, and generic hero copy.
2. Typography: body text under 16px, more than 3 font families added by the change, skipped heading
   levels, and blacklisted fonts (Papyrus, Comic Sans, Lobster, Impact, Jokerman).
3. Spacing and layout: spacing that breaks the values DESIGN.md defines, fixed widths without
   responsive handling, body text containers without a max width, new `!important`, overflow and
   clipping, and fixed positioning.
4. Interaction, states, and accessibility: interactive elements missing hover or focus states,
   `outline` removed without a replacement focus style, tap targets under 44px; loading, empty,
   error, disabled, and validation states the diff changed; semantic structure, labels, focus order,
   keyboard reachability, obvious contrast problems, and whether the page responds to a
   reduced-motion preference.
5. Drift from DESIGN.md, when it exists: colors outside the palette, fonts outside the type list,
   spacing outside the agreed values, and unconfirmed changes to fonts, colors, spacing, radius,
   shadow, or motion.
6. Whether the diff removes or bypasses existing visual or interaction tests.

Do not report patterns DESIGN.md explicitly approves, third-party or vendor styles, CSS reset or
normalize files, test fixtures, or generated or minified styles.

Route every finding into one of three paths:

- **AUTO-FIX**: a mechanical defect that needs no design choice, can be judged with certainty, and
  has a fixed remedy, such as `outline` removed without a replacement focus style, a new
  `!important`, or body text under 16px.
- **ASK**: a finding with evidence whose fix needs a design choice, such as formulaic design, type
  structure, spacing choices, missing interaction states, or drift from DESIGN.md.
- **Visual recommendation**: anything that can only guess at visual intent. Name the location and
  recommend `/parax:design-review` against the running page; do not fix it automatically.

Hand AUTO-FIX and ASK findings to Ship's unified Fix-First flow: it fixes AUTO-FIX findings
automatically and reruns the affected free tests, and raises each ASK finding as a decision for the
user with a recommended fix.

After the static checks and classification, and before any Codex check below, write exactly one
branch-scoped row:

```bash
echo '{"type":"design-review-lite","status":"<clean|issues_found>","frontend_files":N,"findings":N,"mechanical_issues":N,"unresolved_visual_recommendations":N}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

Substitute every placeholder from this pass. `findings` is the total of this static pass: AUTO-FIX,
ASK, and visual recommendations all count. `mechanical_issues` is the number of mechanical defects
actually fixed when the row is written; the fixes run later in Fix-First, so defects not yet fixed do
not count. `unresolved_visual_recommendations` is the number of visual recommendations. `status` is
`clean` only when `findings` is 0, otherwise `issues_found`. The row omits `plan`. It records
only this static pass: later Codex findings go to the same disposition and are never written back
into it.

### Codex design check (automatic when available)

Probe with `bun ${PARAX_ROOT}/bin/parax-codex.ts probe`. Exit 0 is available; any other result
skips this check with a short note. When available, run one read-only lightweight design check on
this diff through the existing adapter, which uses reasoning effort `high` and `web_search="cached"`:

```bash
bun ${PARAX_ROOT}/bin/parax-codex.ts run consult high <<'PARAX_DESIGN_LITE'
Review the git diff on this branch for design quality. Answer each of these 7 litmus checks with YES or NO: 1. Is the application, service, or screen purpose immediately recognizable? 2. Is there one strong visual anchor? 3. Can the page be understood by scanning headlines alone? 4. Does each section have one job? 5. Is every card necessary? 6. Does motion improve hierarchy or atmosphere? 7. Would the design still feel premium with all decorative shadows removed? List every hard rejection that applies: 1. a generic SaaS card-grid first screen; 2. beautiful imagery with weak identity; 3. a strong headline without a clear action; 4. busy imagery behind text; 5. sections repeating the same mood or promotional claim; 6. a carousel without a narrative purpose; 7. app UI that stacks cards instead of providing a layout. Then give at most the 5 most important design findings, each citing file:line.
PARAX_DESIGN_LITE
```

Use Bash timeout 360000, above the adapter's internal 300000ms clock. Only `status:"ok"` with
non-empty `agent_text` is usable. Auth failure, timeout, empty output, or any other error never
blocks Ship: note it briefly and continue. Present usable output under `CODEX (design):`, merged
with the static findings above, and route its findings through the same three paths.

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
