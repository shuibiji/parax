<!-- AUTO-GENERATED from plan-design-review/sections/review-sections.md.tmpl — do not edit directly -->
## Seven Technical Design Review Passes

Run every pass after UI scope and focus are established. Rate each pass 0-10 before changes, explain
what 10/10 requires for this plan, resolve every non-trivial finding through AskUserQuestion, retain
the accepted plan change for staged publication in Step 6, and rate again. Do not edit the selected
plan in place during a pass. In Autoplan, the six principles replace each
intermediate question; taste choices and user-direction changes remain visible at Phase 4.

One issue means one decision. Do not batch unrelated gaps. A pass with zero findings must name the
screens, states, files, and plan sections examined before saying no issue was found.

### Pass 1 — Information Architecture

Check what the user sees first, second, and third on every screen. Verify page purpose, primary action,
secondary context, navigation location, and the relationship between screens. Apply subtraction
before adding interface elements.

Write an information hierarchy and an ASCII screen/navigation diagram into the plan. If only three
items could remain above the fold, the plan must identify those three and explain why.

### Pass 2 — Interaction State Coverage

For every user-visible feature, specify what the user sees in loading, empty, error, success, and
partial states. Backend behavior alone is not a state design.

Write this table into the plan:

```text
FEATURE | LOADING | EMPTY | ERROR | SUCCESS | PARTIAL
--------|---------|-------|-------|---------|--------
...     | ...     | ...   | ...   | ...     | ...
```

Every empty state needs context and a useful next action. Errors state what happened and how the user
can recover. Loading and partial states preserve enough layout and status to prevent uncertainty.

### Pass 3 — User Journey & Emotional Arc

Trace the complete journey, including entry, first action, waiting, failure, recovery, completion, and
return use. Record where uncertainty, loss of trust, or unnecessary cognitive load appears.

Write a journey table into the plan:

```text
STEP | USER DOES | USER SEES | USER FEELS | RECOVERY OR NEXT ACTION
-----|-----------|------------|------------|------------------------
...  | ...       | ...        | ...        | ...
```

Check the first five seconds, first five minutes, and repeated long-term use. Each important action
must provide immediate and unambiguous feedback.

### Pass 4 — AI Slop Risk

Classify each screen as marketing/landing, app UI, or hybrid before applying its rules. Reject generic
patterns that do not serve this product: decorative card grids, centered-everything layouts, vague
"clean modern" language, decorative gradients without hierarchy, repeated section rhythm, hero copy
without a clear action, and cards used as layout rather than interaction.

Require concrete typography, color variables, spacing scale, layout, content hierarchy, and motion
behavior. Cards must earn their existence. Each section has one job. Labels remain visible when form
fields contain values. Body text is at least 16px with WCAG AA contrast.

If mockups exist, Read every actual image. Evaluate the image rather than its filename or brief. A
failed visual check carries concrete correction instructions into regeneration; an unreadable image
is `unchecked`, not pass.

### Pass 5 — Design System Alignment

When `DESIGN.md` exists, map each proposed token and component to it. Flag contradictions and new
components that duplicate existing vocabulary. When it does not exist, compare against repository
patterns and make the plan's local tokens explicit; absence of `DESIGN.md` is not a blocker and does
not authorize creating it.

Write a reuse table naming existing components, tokens, interaction patterns, and files. New elements
must explain why existing ones cannot satisfy the requirement.

### Pass 6 — Responsive & Accessibility

Specify intentional behavior for mobile, tablet, desktop, and wide layouts. "Stack on mobile" is not
a responsive plan. State what moves, collapses, changes priority, becomes scrollable, or remains
fixed at each breakpoint.

Specify keyboard order, focus management, visible focus, screen-reader landmarks and names, contrast,
error association, reduced motion, zoom/reflow, and touch targets of at least 44px. Navigation,
modals, forms, data tables, toasts, and asynchronous changes each need their own accessibility
behavior.

### Pass 7 — Unresolved Design Decisions

List every ambiguity that could make two implementers build materially different user experiences.
For each, state the visible result if deferred, the recommendation, and viable alternatives. Resolve
one decision per AskUserQuestion. Never silently pick a default.

Approved mockups are evidence, not a substitute for behavior. If a mockup shows desktop navigation
but the plan says nothing about 375px behavior, that remains unresolved.

## Required Plan Outputs

Before completion, the living plan must contain:

- a `What Already Exists` section naming reusable repository patterns and optional `DESIGN.md`
  constraints;
- a `Not in scope` section naming considered and deferred design work with one-line rationale;
- the hierarchy/navigation diagram, interaction-state table, journey table, responsive/accessibility
  requirements, and resolved design decisions from the passes above;
- exactly one `## Approved Mockups` section when images were approved;
- exactly one design-review run marker;
- an updated `## Implementation Tasks` section after task aggregation.

When mockups are approved, use this machine-managed table shape:

```markdown
## Approved Mockups

<!-- parax-design-review-run: <design-run-id> -->

| Screen/Section | Mockup Path | Run ID | Direction | Notes |
|----------------|-------------|--------|-----------|-------|
| <screen> | ~/.parax/projects/<slug>/designs/<run>/<approved-image.ext> | <run-id> | <direction> | <constraints> |
```

Upsert by screen and run. Never duplicate the heading or point at a non-approved variant. The path
must identify the approved image file, not only its directory. If no mockups were generated, keep the
run marker for the completed text review but omit the table section.

## Completion Summary

Report the initial and final score for all seven passes, resolved and deferred decision counts,
visual status, generated and approved mockup counts, and task count. Any unresolved decision remains
visible; `unchecked` or `unavailable` visual status is never described as a visual pass.
