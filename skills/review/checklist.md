# Pre-Landing Review Checklist

## Instructions

Review the branch diff for the issues listed below. Be specific — cite `file:line` and suggest fixes. Skip anything that's fine. Only flag real problems.

**Two-pass review:**
- **Pass 1 (CRITICAL):** Run SQL & Data Safety, Race Conditions, LLM Output Trust Boundary, Shell & Command Injection, and Enum Completeness first. Highest severity.
- **Pass 2 (INFORMATIONAL):** Run remaining categories below. Lower severity but still actioned.
- Use the shared dimension checklists in `${PARAX_ROOT}/skills/checklists/references/` for their respective checks.

Use Fix-First Review within the caller’s authorization. Follow the calling workflow for ASK decisions.

**Output format:** Use the title specified by the calling workflow.

```
<workflow title>: N issues (X critical, Y informational)

**AUTO-FIXED:**
- [file:line] Problem → fix applied

**NEEDS INPUT:**
- [file:line] Problem description
  Recommended fix: suggested fix
```

If no issues found: `<workflow title>: No issues found.`

Be terse. For each issue: one line describing the problem, one line with the fix. No preamble, no summaries, no "looks good overall."

---

## Review Categories

### Pass 1 — CRITICAL

#### SQL & Data Safety
- String interpolation in SQL (even if values are `.to_i`/`.to_f` — use parameterized queries (Rails: sanitize_sql_array/Arel; Node: prepared statements; Python: parameterized queries))
- Check-then-set races where a single conditional update would be atomic
- Bypassing model validations for direct DB writes (Rails: update_column; Django: QuerySet.update(); Prisma: raw queries)
- N+1 queries: Missing eager loading (Rails: .includes(); SQLAlchemy: joinedload(); Prisma: include) for associations used in loops/views

#### Race Conditions & Concurrency
- Read-then-insert without a uniqueness constraint or handling of concurrent duplicate inserts
- find-or-create without unique DB index — concurrent calls can create duplicates
- Status transitions that don't use atomic `WHERE old_status = ? UPDATE SET new_status` — concurrent updates can skip or double-apply transitions
- Unsafe HTML rendering (Rails: .html_safe/raw(); React: dangerouslySetInnerHTML; Vue: v-html; Django: |safe/mark_safe) on user-controlled data (XSS)

#### LLM Output Trust Boundary
- LLM-generated values (emails, URLs, names) written to DB or passed to mailers without format validation. Check the expected format before persistence or delivery.
- Structured tool output (arrays, hashes) accepted without type/shape checks before database writes.
- LLM-generated URLs fetched without allowlist — SSRF risk if URL points to internal network (Python: `urllib.parse.urlparse` → check hostname against blocklist before `requests.get`/`httpx.get`)
- LLM output stored in knowledge bases or vector DBs without sanitization — stored prompt injection risk

#### Shell & Command Injection
- Untrusted input interpolated into a shell command instead of passed as separate arguments
- Process calls that enable shell expansion for variable input or let it supply command options
- Generated code evaluated or executed without isolation

#### Enum & Value Completeness
When the diff introduces a new enum value, status string, tier name, or type constant:
- **Trace it through every consumer.** Read (don't just grep — READ) each file that switches on, filters by, or displays that value. If any consumer doesn't handle the new value, flag it. Common miss: adding a value to the frontend dropdown but the backend model/compute method doesn't persist it.
- **Check allowlists and filters.** Find lists of sibling values and verify the new value is included where needed.
- **Check conditional branches.** Does the new value fall through to a wrong default?
Search for sibling values and read each consumer, including those outside the diff.

### Pass 2 — INFORMATIONAL

#### Async/Sync Mixing (Python-specific)
- Synchronous `subprocess.run()`, `open()`, `requests.get()` inside `async def` endpoints — blocks the event loop. Use `asyncio.to_thread()`, `aiofiles`, or `httpx.AsyncClient` instead.
- `time.sleep()` inside async functions — use `asyncio.sleep()`
- Sync DB calls in async context without `run_in_executor()` wrapping

#### Column/Field Name Safety
- Verify column names in ORM queries (`.select()`, `.eq()`, `.gte()`, `.order()`) against actual DB schema — wrong column names silently return empty results or throw swallowed errors
- Check `.get()` calls on query results use the column name that was actually selected
- Cross-reference with schema documentation when available

#### Dead Code & Consistency (version/changelog only — other items handled by the maintainability checklist)
- Version mismatch between PR title and VERSION/CHANGELOG files
- CHANGELOG entries that describe changes inaccurately (e.g., "changed from X to Y" when X never existed)

#### LLM Prompt Issues
- 0-indexed lists in prompts (LLMs reliably return 1-indexed)
- Prompt text listing available tools/capabilities that don't match what's actually wired up in the `tool_classes`/`tools` array
- Word/token limits stated in multiple places that could drift

#### Completeness Gaps
- Required behavior left incomplete, such as a missing error path
- Missing negative-path or boundary tests for required behavior
- Features implemented at 80-90% when 100% is achievable with modest additional code

#### Time Window Safety
- Date-key lookups that assume "today" covers 24h — report at 8am PT only sees midnight→8am under today's key
- Mismatched time windows between related features — one uses hourly buckets, another uses daily keys for the same data

#### Type Coercion at Boundaries
- Values serialized with a different type than the consumer expects
- For example, sending `{ "cores": "8" }` to a consumer expecting a number makes `cores + 1` produce `"81"`

#### View/Frontend
- Inline style blocks in repeated components that require parsing on every render
- O(n*m) lookups in views that scan a collection per row instead of using an index
- Filtering fetched records in memory when the query could apply the same filter efficiently

#### Distribution & CI/CD Pipeline
- CI/CD workflow changes (`.github/workflows/`): verify build tool versions match project requirements, artifact names/paths are correct, secrets use `${{ secrets.X }}` not hardcoded values
- New artifact types (CLI binary, library, package): verify a publish/release workflow exists and targets correct platforms
- Cross-platform builds: verify CI matrix covers all target OS/arch combinations, or documents which are untested
- Version tag format consistency: `v1.2.3` vs `1.2.3` — must match across VERSION file, git tags, and publish scripts
- Publish step idempotency: re-running the publish workflow should not fail (e.g., `gh release delete` before `gh release create`)

**DO NOT flag:**
- Web services with existing auto-deploy pipelines (Docker build + K8s deploy)
- Internal tools not distributed outside the team
- Test-only CI changes (adding test steps, not publish steps)

---

## Severity Classification

```
CRITICAL (highest severity):      INFORMATIONAL (this checklist):
├─ SQL & Data Safety              ├─ Async/Sync Mixing
├─ Race Conditions & Concurrency  ├─ Column/Field Name Safety
├─ LLM Output Trust Boundary      ├─ Dead Code (version only)
├─ Shell & Command Injection      ├─ LLM Prompt Issues
└─ Enum & Value Completeness      ├─ Completeness Gaps
                                  ├─ Time Window Safety
                                  ├─ Type Coercion at Boundaries
                                  ├─ View/Frontend
                                  └─ Distribution & CI/CD Pipeline

Use severity to order findings. Apply the calling workflow’s Fix-First rules.
```

---

## Fix-First Heuristic

Review and Ship use this heuristic within their own authorization and decision rules.
Follow the caller’s question format and grouping. Ask before changing how model output is accepted or rejected.

```
AUTO-FIX (agent fixes without asking):     ASK (needs human judgment):
├─ Dead code / unused variables            ├─ Security (auth, XSS, injection)
├─ N+1 queries (missing eager loading)      ├─ Race conditions
├─ Stale comments contradicting code       ├─ Design decisions
├─ Magic numbers → named constants         ├─ Large fixes (>20 lines)
├─ Version/path mismatches                 ├─ Enum completeness
├─ Variables assigned but never read       ├─ Removing functionality
└─ Inline styles, O(n*m) view lookups      └─ Anything changing user-visible
                                             behavior
```

**Rule of thumb:** If the fix is mechanical and would be applied without discussion,
it's AUTO-FIX. If the fix could reasonably be disputed, it's ASK.

**Critical findings default toward ASK** (they're inherently riskier).
**Informational findings default toward AUTO-FIX** (they're more mechanical).
