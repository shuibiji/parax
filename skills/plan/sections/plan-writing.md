<!-- AUTO-GENERATED from plan/sections/plan-writing.md.tmpl — do not edit directly -->
## Phase 5: Formal Plan

Show the complete formal Plan exactly as it will be written: every section with confirmed content in its fixed
final position, with sections that have no content omitted entirely. This is the complete draft, not a summary.
Do not publish it yet.

Ask for one final decision through AskUserQuestion:
`Complete Plan draft — Accept, Revise, or Restart? <parax-qid:plan-publication-approve>`

- **Accept (recommended):** freeze the displayed Plan content and publish it.
- **Revise:** apply the requested changes, show the complete draft again, and repeat this decision.
- **Restart:** discard the displayed draft and selected direction, then return to Phase 2: Requirement Clarification. Do not publish or enter Phase 6.

Only Accept advances to publication and Phase 6. A session that ends without Accept leaves formal Plan state unchanged.

Only after Accept, serialize the accepted complete Plan fields as one JSON string. In the same Bash call, assign
that exact string to `PLAN_JSON`, then run exactly:

```bash
printf '%s' "$PLAN_JSON" | bun ${PARAX_ROOT}/bin/parax-plan.ts publish
```

Do not write an intermediate semantic file. The command writes those exact values as the formal Plan. If
publication fails, stop and report the exact failure. Do not retry until the cause is resolved.

Publication succeeds only when the same call returns both `PLAN_PUBLISHED` and `PLAN_SNAPSHOT` after
strict readback. Retain that exact path as `PLAN_FILE` and use the returned snapshot; do not select another
Plan or reconstruct the snapshot from Markdown.

---

## Phase 6: Handoff

Return the canonical `PLAN_FILE` and `PLAN_SNAPSHOT`, then finish /plan. Recommend /autoplan as the next
step for the full planning review chain; do not start it automatically.
