<!-- AUTO-GENERATED from codex/sections/challenge-mode.md.tmpl — do not edit directly -->
## Step 3 — Challenge mode

Confirm the shared base resolves, preferring its origin reference and otherwise the
verified local ref. Check that the real diff against it can be read. No remote is
acceptable when the local ref is confirmed. A missing base or failed diff stops;
do not substitute `git diff HEAD` or say there were no changes.

Build one prompt beginning with the full filesystem boundary from the entry. Name
the current repository and verified baseline, include the actual diff and untracked changes for read-only tools, ask the reviewer to inspect them against that ref, then cover edge cases, races, security, resource leaks,
failure handling, and silent data corruption. Preserve the user's optional focus.
Send the prompt as data in PROMPT_FILE; do not interpolate user text into
executable shell. Set CODEX_EFFORT to xhigh only for an explicit --xhigh, otherwise leave it empty.
Set CODEX_MODEL to the explicit model or empty, and RESULT_FILE to the private capture path. Wait beyond
the 600000 ms inner budget using the host's tracked background task when its
foreground limit cannot accommodate 660000 ms:

```bash
umask 077
mkdir -p "$(dirname "$RESULT_FILE")" || exit $?
effort=()
if [ "${CODEX_EFFORT:-}" = xhigh ]; then
  effort=(xhigh)
fi
model=()
if [ -n "${CODEX_MODEL:-}" ]; then
  model=(--model "$CODEX_MODEL")
fi
PARAX_CODEX_EXPLICIT=1 CODEX_TIMEOUT_MS=600000 bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude run challenge --agent "${REVIEW_AGENT:?set the preflight agent}" "${effort[@]}" "${model[@]}" < "$PROMPT_FILE" > "$RESULT_FILE"
rc=$?
printf 'ADAPTER_EXIT: %s\n' "$rc"
exit "$rc"
```

Preserve the actual result and exit, then clean this prompt file. Show the complete
answer, necessary trace, actual usage, and completeness before the main-session
Recommendation. Challenge is advisory, never a code PASS/FAIL gate.

A failed or incomplete result remains partial. Finish the shared failure handling,
including observed timeout learning only when applicable, give an evidence-based
next-step Recommendation, clean unneeded capture files, and end without an advisory
record or Plan report. For complete success, return to the entry's record/report
rules: advisory is written only with an exact relevant Plan and an allowed report.
