<!-- AUTO-GENERATED from qa-only/sections/intake.md.tmpl — do not edit directly -->
## Report-only intake and checkout baseline

Freeze one requested behavior, environment, target, mutation boundary, and optional exact Plan. Use the
shared Plan selection result once. An explicit unreadable Plan, ambiguous candidates, or a request mismatch
stops before execution. With a selected Plan, read it completely and validate its embedded CASE. Without
CASE, record `NOT_PROVIDED` and make no CASE-coverage claim.

Read source, config, tests, entry points, and start commands as needed to identify the real observable
boundaries. Report-only means no mutation, not artificial blindness. Build the complete selected-scope list
before any executor starts. A backend-only run must contain no Browser or visual command.

List open QA runs and resume only an exact identity match. Initialize outside the checkout and freeze the
returned run ID and directory. The executable captures HEAD, refs, local Git config, index, tracked bytes,
and pre-existing untracked bytes. Host tool restrictions are only a first boundary; this fingerprint is the
machine guard against changes through any allowed tool.
