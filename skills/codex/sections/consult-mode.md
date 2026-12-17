<!-- AUTO-GENERATED from codex/sections/consult-mode.md.tmpl — do not edit directly -->
## Step 4 — Consult mode

Before preparing the consultation, read this project's continuity pointer. It is
not a prerequisite: missing means a new conversation. Use the actual business cwd
and state directory. When ParaX state writes are forbidden, export CODEX_SAVE_SESSION=0
for the reader and each business call. Leave corrupt or stale pointers in place.

```bash
if [ "${CODEX_SAVE_SESSION:-1}" != 0 ]; then
  umask 077
  SLUG=$(bun "${PARAX_ROOT}/bin/parax-slug.ts") || exit $?
  mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp" || exit $?
else
  : "${SLUG:?set the read-only project slug}"
fi
SESSION_FILE="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/${REVIEW_AGENT:?set the preflight agent}-session.json"
export SESSION_FILE
bun -e '
  const fs = require("node:fs");
  const file = process.env.SESSION_FILE;
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      console.log("NO_SESSION");
      process.exit(0);
    }
    throw error;
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const valid = value && typeof value === "object" && !Array.isArray(value)
    && typeof value.session_id === "string" && uuid.test(value.session_id)
    && typeof value.branch === "string" && value.branch.trim().length > 0
    && typeof value.saved_at === "string" && Number.isFinite(Date.parse(value.saved_at));
  if (!valid) {
    if (process.env.CODEX_SAVE_SESSION === "0") {
      console.log("CORRUPT_SESSION_RETAINED");
      process.exit(0);
    }
    fs.unlinkSync(file);
    console.log("CORRUPT_SESSION");
  } else {
    console.log(JSON.stringify(value));
  }
' || exit $?
```

NO_SESSION starts fresh. CORRUPT_SESSION means an already-read invalid record was
removed; explain that and start fresh. CORRUPT_SESSION_RETAINED leaves the invalid pointer untouched;
start fresh only with complete input and saving disabled. A nonzero read or failed removal ends that
pointer operation. Report the actual error and preserve the pointer. If the user has
explicitly requested a new consultation and the question and required materials are
complete, continue with the existing new-conversation call and CODEX_SAVE_SESSION=0.
If resuming lacks an exact session ID or necessary context, stop only the dependent
resume steps and continue other independent work. With a valid record, display its
branch and saved_at, warn if the current
branch differs, and ask to start new or continue. Wait for a valid choice; do not
switch branches or resume automatically. Do not remove a valid old pointer when the
user selects a new conversation; replace it only after successful publication.

For a Plan review, use the entry's shared selection policy BEFORE either a new or resumed call.
Supply the current task and any existing exact Plan reference, then consume its returned inputs.
Never pass the reference as a filesystem path. New sessions embed the full snapshot body, including existing
failure modes, engineering failure modes, tasks, and approved design information.
List actual repository source paths referenced by the Plan. A full Plan does not
mean linked artifacts have been read.

Every new and resumed prompt starts with the FULL filesystem boundary. For a new
session, include the complete user question and focus. A Plan review also explicitly
asks about logical gaps, unstated assumptions, error handling and edge cases,
unnecessary complexity, feasibility, dependencies, and execution order. For a resume,
send only this round's question and necessary changed facts after the boundary;
do not repeat an unchanged full Plan. Continuity does not promise token savings.

### Session continuity (consult only)

Set CODEX_EFFORT to xhigh only for an explicit --xhigh, otherwise leave it empty.
Set CODEX_MODEL to the explicit model or empty. Keep the actual prompt in PROMPT_FILE and private result in RESULT_FILE.
For a new conversation, pass CODEX_SAVE_SESSION=1 normally, or CODEX_SAVE_SESSION=0
for the authorized independent call after a pointer failure described above.
Both paths have a 600000 ms inner deadline; use a 660000 ms outer wait if supported,
otherwise the host's tracked background task and wait for its actual exit.

New conversation <!-- parax-decision:codex-continuity:new-session -->:

```bash
effort=()
if [ "${CODEX_EFFORT:-}" = xhigh ]; then
  effort=(xhigh)
fi
model=()
if [ -n "${CODEX_MODEL:-}" ]; then
  model=(--model "$CODEX_MODEL")
fi
CODEX_SAVE_SESSION="${CODEX_SAVE_SESSION:-1}" PARAX_CODEX_EXPLICIT=1 CODEX_TIMEOUT_MS=600000 bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude consult --agent "${REVIEW_AGENT:?set the preflight agent}" "${effort[@]}" "${model[@]}" < "$PROMPT_FILE" > "$RESULT_FILE"
rc=$?
printf 'ADAPTER_EXIT: %s\n' "$rc"
exit "$rc"
```

Continue <!-- parax-decision:codex-continuity:resume-delta -->:

```bash
effort=()
if [ "${CODEX_EFFORT:-}" = xhigh ]; then
  effort=(xhigh)
fi
model=()
if [ -n "${CODEX_MODEL:-}" ]; then
  model=(--model "$CODEX_MODEL")
fi
CODEX_SAVE_SESSION="${CODEX_SAVE_SESSION:-1}" PARAX_CODEX_EXPLICIT=1 CODEX_TIMEOUT_MS=600000 bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude consult --agent "${REVIEW_AGENT:?set the preflight agent}" --resume "$SESSION_ID" "${effort[@]}" "${model[@]}" < "$PROMPT_FILE" > "$RESULT_FILE"
rc=$?
printf 'ADAPTER_EXIT: %s\n' "$rc"
exit "$rc"
```

Resume uses the actual repository cwd and read-only config; the adapter does not
pass unsupported -C or -s to resume. Explicit model and effort are passed each time.
Only a complete successful explicit Consult with a real valid UUID and
CODEX_SAVE_SESSION=1 saves the three-field pointer atomically. On resume the returned session_id must match the requested ID.
A different returned ID leaves the old pointer intact: report unverified continuity,
show any partial answer, and do not start a new session. When no ID is returned,
follow the stale-session rule below only if the selected agent explicitly identifies the requested
session as missing or invalid. Otherwise retain the pointer and stop the resume.
A valid answer with saving disabled, without a valid session_id, or with a save failure
is still an answer. Explain the actual reason and that continuation was not saved. Other skills' run/resume calls
do not set the save flag and must not overwrite this independent conversation.

After preserving each returned result, clean the actual prompt file. An explicitly
invalid or missing saved session <!-- parax-decision:codex-continuity:stale-session-restart -->
when state writes are authorized allows clearing only the inspected pointer with
`bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude reset-session --agent "$REVIEW_AGENT"` and starting fresh once with COMPLETE
confirmed context. If state writes are forbidden, retain the stale pointer and stop the
failed resume. A separate new consultation needs explicit authorization and complete input.
If that full context cannot be recovered, explain what is missing
and stop, never send only the old delta as a replacement for a full conversation.

Authentication, timeout, interrupted streams, format errors, other failures, and
model rejection without a usable migration preserve a valid pointer
<!-- parax-decision:codex-continuity:failure-preserves-pointer -->. A nonzero return
with answer text <!-- parax-decision:codex-continuity:failed-with-content --> is
partial, not recovered success. No content <!-- parax-decision:codex-continuity:no-content-rejected -->
is not evidence of session expiry. Finish the entry's failure display, real usage,
observed timeout logging where applicable, Recommendation, and cleanup; then end
without advisory or report publication.

For complete success, show the full answer, process and usage, explain any grounded
disagreement with the main session, then give a concrete Recommendation. Do not use
the Review finding-comparison table for a consultation. Return to the entry's ledger
and optional Plan-report rules, keeping the same selected Plan.
