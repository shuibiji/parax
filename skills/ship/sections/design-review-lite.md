<!-- AUTO-GENERATED from ship/sections/design-review-lite.md.tmpl — do not edit directly -->
## Step 10: Design Review Lite (frontend diffs only)

## Design Review Lite — frontend diffs only

Run this inline section only when the Ship diff contains user-visible frontend files or design-system
changes. Backend-only, docs-only, test-only, and generated metadata diffs skip it without a ledger row.

This is a static diff pass, not a browser review. Run `parax-design.ts system check` and read the returned
`target` only when its status is `canonical`. Then read the exact changed components/styles/templates
and relevant tests. Check:

1. design-token and configured Design/Plan direction consistency;
2. semantic structure, labels, focus order, keyboard reachability, and obvious contrast defects;
3. responsive rules, overflow, clipping, tap targets, fixed positioning, and reduced-motion handling;
4. loading, empty, error, disabled, hover, focus, and validation states changed by the diff;
5. accidental font, color, spacing, radius, shadow, and motion drift;
6. whether the diff removes or bypasses existing visual or interaction tests.

Send mechanically provable defects into Ship's normal Fix-First loop and rerun the affected free
tests. Do not call a visual preference a defect from source alone. For hierarchy, polish, cross-page
consistency, or rendered interaction judgment, report the exact surface and recommend
`/design-review` against a running page.

After the static pass and any Fix-First reruns, write exactly one branch-scoped row:

```bash
echo '{"type":"design-review-lite","ts":"<ISO-8601>","status":"<clean|issues_found>","frontend_files":N,"mechanical_issues":N,"unresolved_visual_recommendations":N,"commit":"<short-sha>"}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

Substitute every placeholder from this pass. `status` is `clean` only when no proven mechanical
defect remains; visual recommendations stay counted separately and do not become source-only defects.
The row must omit `plan`: this evidence belongs to the current branch and commit. Never write
`type:"plan-design-review"` or `type:"design-review"` for this static pass, and never claim that a
browser, screenshot comparison, or full Design review ran.

Before the static pass, list finalized running-page audits:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts audit list
```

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

Exit 0 is current PASS evidence. Missing, stale, or UNVERIFIED evidence blocks Ship and routes to
`/design-review` against the current implementation; it cannot be overridden as if verification ran.
Exit 2 is a completed visual FAIL: ask whether to stop and fix it or explicitly accept that exact
visual deviation. Acceptance records the audit ID, target/result identities, reason, and mitigation in
the Ship ledger/PR evidence; it never changes the comparison itself to PASS. A Plan without Approved
Mockups and a standalone Ship skip this evidence gate and retain the normal static pass.

If mechanical findings are fixed, rerun the affected tests and this section before continuing. Keep
visual judgments as explicit `/design-review` recommendations. Feed only proven mechanical defects to
Fix-First. Do not relabel `plan-design-review`, `design-review`, or `design-review-lite` rows as one
another.
