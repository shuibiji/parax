# Gap Sweep

The shared review step owns activation, dispatch, merging, and the later Fix-First
handling. Before checking, read this material in full and obtain the actual merged
normal findings and simplification suggestions, with their advisory attributes, plus
the complete review target. Check the five groups below for additional omissions.

Return only additional findings using the calling step's ordinary finding protocol
with `checklist:"gap-sweep"`. Preserve the supplied findings' advisory attributes;
a distinct real defect does not become a suggestion because it overlaps a category.
A successful sweep with no additional findings outputs only `NO FINDINGS`. If the
material, merged results, or required target cannot be read, report that failure and
the unchecked scope under the caller's protocol, not a successful empty result.
A proposed `test_stub` is not an executed test.

## Approach

### 1. Attack the happy path

- What happens under 10x the normal load?
- What happens when two requests hit the same resource at the same moment?
- What happens when the database is slow (a query taking > 5s)?
- What happens when an external service returns garbage instead of an error?

### 2. Find the silent failures

- Error handling that swallows the exception (a catch-all that only logs).
- Operations that can half-complete (3 of 5 items processed, then a crash).
- State transitions that leave a record inconsistent when a step fails.
- Background work that fails without telling anyone.

### 3. Exploit the trust assumptions

- Data validated on the client but not on the server.
- Internal entry points called without a check, on the assumption that "only our own
  code calls this".
- Config values assumed present, never validated.
- File paths or URLs built out of user input without sanitizing.

### 4. Break the edge cases

- The maximum possible input size.
- Zero items, empty string, null.
- The very first run, when no prior data exists.
- The user clicking the button twice within 100ms.

### 5. Find what the other checklists missed

- Read each checklist's findings. What falls into the gap between their categories?
- Cross-category issues — a performance problem that is also a security problem.
- Issues at integration boundaries, where two systems meet.
- Issues that only appear under a specific deployment configuration.
