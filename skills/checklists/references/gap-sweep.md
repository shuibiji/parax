# Gap Sweep

Scope: diff > 200 lines OR any checklist produced a CRITICAL finding OR the diff base could
not be resolved (scope unknown — sweep to be safe). Runs AFTER the other checklists, and
receives their merged findings.

Output: JSON objects, one finding per line. Schema:
`{"severity":"CRITICAL|INFORMATIONAL","confidence":N,"path":"file","line":N,"category":"...","summary":"...","fix":"...","fingerprint":"path:line:category","checklist":"gap-sweep"}`
Required fields: severity, confidence, path, category, summary, checklist.
Optional: line, fix, fingerprint, evidence, test_stub.
If no findings: output `NO FINDINGS` and nothing else.

---

This is NOT a per-domain checklist review. This is adversarial analysis.

You have the other checklists' findings in your prompt. Your job is to find what they
MISSED. Think like an attacker, a chaos engineer, and a hostile QA tester at the same
time. The per-domain checklists each look down their own lane; you look at the seams
between them.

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
