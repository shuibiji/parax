<!-- AUTO-GENERATED from qa/sections/execute-and-evidence.md.tmpl — do not edit directly -->
## Execute every selected boundary

Run records in dependency order so setup failures do not create misleading downstream failures. Use a real
project command or test for service, worker, CLI, library, migration, build, and startup behavior. Use HTTP
for request contracts and Browser only for page-observable behavior. For mixed scope, retain a separate
record for every boundary and never let one successful record erase another failure or unavailable path.

After each command, inspect the CLI exit and the returned record JSON. Preserve FAIL and UNVERIFIED exactly.
If execution was interrupted after evidence was written, leave the run open and resume from the recorded
identity; do not rerun completed write effects automatically. Only a transport or startup error receives one
unchanged retry. Record a no-safe-boundary path as UNVERIFIED rather than constructing an assertion from
source inspection or conversation text.

For Plan-bound runs, keep a scenario-to-record table. Every scenario and every Then must point to at least one
actual assertion. Approved visual targets use the exact mapped run ID and viewport after the CASE state is
reproduced. Preserve visual exit 0 as PASS, exit 2 as FAIL, and exit 3 as UNVERIFIED.
