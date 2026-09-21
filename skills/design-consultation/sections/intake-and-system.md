<!-- AUTO-GENERATED from design-consultation/sections/intake-and-system.md.tmpl — do not edit directly -->
## Context and Existing System

Read project CLAUDE.md, README, frontend package information, existing pages and components, styles,
assets, and relevant constraints. Use CodeGraph for repository discovery. Consume the selected Plan's
complete strict snapshot for the requirement, intended users, scope, `proposedDesign`,
`approvedDesignDirection`, and applicable `approvedMockups`. Project files and the user's request are
the context when no Plan was selected.

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts system check || exit $?
```

Retain its actual result. `canonical` supplies the exact target, complete system content, sections,
and digest; consume all of them. `missing` means a system remains to be established. Any unreadable
or malformed existing file stops. If a system exists, ask whether to adjust it, propose a fresh
direction, or cancel. A fresh direction still preserves the existing file and Decisions Log until
final confirmation and normal publication. Show conflicts between root and Plan sources and resolve
them with the user before drafting.

### Existing Image References

If existing approvals are needed as reference, discover canonical design-directory `approved.json`
paths at two-level depth below `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs/`. Show at
most five in reverse path order, not mtime order. Strictly read each shown directory with
`parax-design.ts approval read "<exact-design-dir>"` and display all five returned fields before the
user selects one or chooses a new direction. A missing root or no candidates is empty; discovery,
read, or parse failure stops. For a selected approval, Read the exact chosen PNG and consume its
observable design information and confirmed feedback in the proposal; reference reuse does not
approve this round or write Taste.

For a Plan mockup reference, first use its exact `path`, `direction`, and `notes`, then read approval
in the image's parent directory and compare the referenced image with the current approved label.
Show a mismatch and wait for the user's source choice. A retained Plan reference is not necessarily
the currently approved directory image. Missing selected approval or actual PNG stops that input.

## Confirm Context

In one question prefill the known purpose, intended users, domain, and interface type: application,
dashboard, landing page, editorial interface, or internal tool. Ask the user only to correct or fill
gaps, and include whether they want domain research. Reuse context already confirmed. Keep the
technical task and required implementation scope central to each design choice.

## Memorable Characteristic

Ask what single characteristic or experience the user most wants someone to remember after using
this interface. Reuse an explicit prior answer. Connect later deliberate differences to this answer.
Consume the Learning evidence already read at entry, then read current preferences before proposing:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts taste show || exit $?
```

Use approved and rejected fonts, colors, layouts, and aesthetics with returned confidence and counts.
The reader applies decay and top-three ordering without a write. Empty input is valid; bad data stops.
Preferences are prior evidence, not approval. Surface opposing preferences and any proposed departure
with its reason tied to the task, then follow the user's choice.

## Optional Research

Only when the user chose research, use WebSearch for 5–10 related products in the same domain.
Before visiting pages, run this status command once and consume `available` and `reason`:

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts status
```

When available, choose 3–5 relevant sites. For each one use the exact URL and managed screenshot path:

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts goto "<exact-reference-url>"
bun ${PARAX_ROOT}/bin/parax-browser.ts screenshot "<exact-research-png>"
bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot
```

Use `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/browser/design-research-<site-name>.png`.
Check each command's actual result before the next step; a failure is not a current screenshot.
Read the actual screenshot and consume the snapshot's visible text and structure. Record the exact
URL, observed typography/colors/layout/spacing, actual screenshot path, and whether opening, capture,
and image reading succeeded. Research images are reference evidence, not design variants or approval.
Report the actual number visited if fewer than intended.

Skip a login-blocked or inaccessible site and explain why. Report individual failures and keep real
evidence already obtained. With unavailable browser use search results only. A status error or
unparseable response is a failed probe, not availability. With unavailable or failed search, say
there is no current network evidence and proceed from project materials and existing knowledge.
If research was declined, skip all search and browser calls. Research gaps do not block the proposal.
Distinguish general design principles, current observations, and task-specific suggestions; cite only
reference URLs actually obtained this round. Return to the main template's independent-suggestions
step before forming the complete proposal.
