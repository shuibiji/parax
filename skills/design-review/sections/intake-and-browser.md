<!-- AUTO-GENERATED from design-review/sections/intake-and-browser.md.tmpl — do not edit directly -->
## Running-page intake and browser setup

Require the exact running URL or exact local start command. If a start command is supplied, run it in
the business project and wait for a positive readiness signal; a silent or crashed process is not
ready. Redact credential-like query and fragment values before persistence.

If the user supplied an exact Plan, freeze and read it completely, including its terminal CASE and
Approved Mockups. Every `parax-visual-target` marker identifies the exact approved image for that CASE
state; do not map by screen name, path similarity, or mtime. A finalized HTML/TSX/Svelte/Vue artifact
remains implementation context, not an image target, unless an exact rendered snapshot was separately
approved into Approved Mockups. Otherwise do not search for or select a Plan automatically. If a
prototype comparison is requested, require an exact run ID or list all validated finalized candidates
and ask; never select by mtime. Record the explicit no-comparison branch when declined.

Ask for review mode and report-only/fix mode. Before fix mode, inspect `git status --short`. Any
unrelated dirty state blocks source edits until the user resolves it or chooses report-only. Record
the baseline commit and exact in-scope pages and flows.

Read root/Plan Design sources through the shared policy, open canonical TODO items through the shared
checker, and read relevant frontend source/tests. Start one Design audit with exact comparison IDs,
then initialize `visual-comparisons.json` when the Plan has approved targets. Use one project browser
Profile for the whole run. Confirm the target page, title, visible text, accessibility snapshot,
Console, network, current viewport, and primary interaction before scoring.

Authentication setup must be explicit. Cookie import, sensitive headers, or value access require
current-run authorization and remain redacted in output. Never persist a secret-bearing URL.
