<!-- AUTO-GENERATED from qa/sections/intake.md.tmpl — do not edit directly -->
## Exact intake and run identity

Freeze one requested behavior, environment, target, mutation boundary, and optional exact Plan. Use the
shared Plan selection result once. An explicit unreadable Plan, ambiguous candidates, or a request mismatch
stops before execution. With a selected Plan, read the whole file, validate it through
`parax-case-validate.ts` when CASE exists, and retain the Plan as the primary requirement. Without CASE,
record `NOT_PROVIDED` and make no CASE-coverage claim.

Read project source, config, tests, entry points, and start commands only far enough to identify the real
observable boundaries. Build the complete selected-scope list before any executor starts. For each boundary,
state the exact assertion, safe target, command or request, timeout, and expected state effect. Ask only for
a missing target-specific decision that changes whether a write or real-world effect is permitted.

List open QA runs. Resume only an exact matching run; otherwise initialize a new one through the shared
baseline command. Freeze `QA_RUN_DIR` and `QA_RUN_ID` from executable output. Keep every staged JSON and
report outside the repository with private permissions. Do not hand-write hashes or reuse an old finalized
run as the current run.
