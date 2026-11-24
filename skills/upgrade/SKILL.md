---
name: upgrade
description: |
  Upgrades ParaX while preserving its recorded global npm, npx, or Git installation mode.
allowed-tools:
  - Bash
  - Read
  - AskUserQuestion
when_to_use: |
  Use when the user asks to upgrade ParaX or another skill reports a new ParaX release.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from upgrade/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs the words AI writes
itself and any paraphrase it is allowed to make, in every output. No task, language, format, or
channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

When paraphrasing, do not translate sentence by sentence or copy the source language's structure.
Preserve the meaning and express it as a fluent speaker of the target language would.

Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code
identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only
the explanation around it naturally.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before you finish, reread the text you wrote or paraphrased. If it still sounds unnatural or
AI-written, or if the wording changed the meaning, rewrite the complete thought instead of patching
individual words.

# /parax:upgrade

Update the owned ParaX installation, preserve its recorded source, and explain the
actual result. This works independently of Plan, CASE, design, review, or QA. The
current business project and its artifacts are not upgrade targets, unless that
project is itself the recorded ParaX Git source.

Use the host-provided PARAX_ROOT for commands. Keep the calling project's working
directory, state directory, and project slug; do not change into an installation
just to run this entry. Ordinary package and Git commands may use the user's
configured authentication, but do not read credentials, log in, change keys, or
change repository trust.

If the user only asks to inspect, or installation writes are prohibited, report
only readable installation/state information and the limitation. Do not turn an
inspection into installation permission or consume/write notification state when
writes are prohibited. A spawned session's automatic upgrade notice is skipped
silently. These rules do not turn an explicit upgrade request into an automatic
notice.

## Standalone invocation

For an explicit request to upgrade ParaX, run one forced check, even if a previous
preamble already printed an upgrade line. When calling from a source checkout,
run this check with PARAX_ROOT set to an owned installation: the current host's
Runtime if installed, otherwise the other installed host's Runtime. Use the owned
legacy Codex location if it is the only installation. This makes the notification
report the installed version. If no Runtime is installed, keep the checkout path;
the production upgrader will report the missing installation.

```bash
bun "${PARAX_ROOT}/bin/parax-upgrade-check.ts" --force
```

`--force` bypasses disabled automatic checks, cached results, and snooze state; it
does not change the saved update_check preference. It reports cleanup failures and
does not reuse residual cache or snooze data as a fresh check.

Handle every output line separately. JUST_UPGRADED reports a completed change;
UPGRADE_AVAILABLE reports an npm release, not the version available from a Git
installation's upstream. Both lines may appear together. No output or a failed
check means the latest release was not confirmed; neither means the recorded
installation is current.

The user's direct request already authorizes this upgrade. In all these check
outcomes, proceed to **Run the upgrade** to verify the recorded source. Do not ask
the inline four-option question again. A notification is not a substitute for
source verification.

## Inline upgrade flow

Other skills read this section after their preamble. Do not rerun the standalone
forced check. If SESSION_KIND is spawned, skip this automatic flow silently.
If the caller requested inspection only or installation writes are prohibited,
return to the original task without installing or changing preferences, even when
auto-upgrade is enabled. Use the caller's Runtime path for the commands below;
when the shell has no PARAX_ROOT, set it to that path in the same shell call.

The preamble has already handled JUST_UPGRADED. Continue with the pending release:

- Without UPGRADE_AVAILABLE, return to the original task without installation.
- With UPGRADE_AVAILABLE, use its exact old and new versions. Set NEW_VERSION from
  this valid notification, not from a guess.

### Step 1: Choose whether to upgrade

Check the current process override before the saved preference:

```bash
_AUTO="false"
if [ "${PARAX_AUTO_UPGRADE:-}" = "1" ]; then
  _AUTO="true"
else
  if ! _AUTO=$(bun "${PARAX_ROOT}/bin/parax-config.ts" get auto_upgrade); then
    printf '%s\n' 'Could not read auto-upgrade preference; an explicit choice is required.' >&2
    _AUTO="false"
  fi
fi
printf 'AUTO_UPGRADE=%s\n' "$_AUTO"
```

If AUTO_UPGRADE is true or 1, tell the user that the offered upgrade is starting,
then go to **Run the upgrade**. Auto-upgrade skips only this choice, never tool
permissions, ownership/source checks, backup, Repair, or result verification.

Otherwise ask once with AskUserQuestion: "ParaX v{new} is available; this notice
was produced while running v{old}. What would you like to do?" Give four options:
**Upgrade now**, **Always keep me up to date**, **Not now**, **Never ask again**.
If the tool is unavailable but conversation is possible, present the same choices
and wait for an explicit reply. No reply, cancellation, or inability to interact
means no installation and no saved preference. Do not choose or repeatedly ask on
the user's behalf. Honor an explicit choice already made for this notification.

**Upgrade now:** go to **Run the upgrade** once.

**Always keep me up to date:** first run:

```bash
bun "${PARAX_ROOT}/bin/parax-config.ts" set auto_upgrade true
```

Say the preference was saved only on success. If saving fails, say it was not
saved; this choice still authorizes the current upgrade. Continue to **Run the
upgrade** in either case.

**Not now:** run:

```bash
bun "${PARAX_ROOT}/bin/parax-upgrade-check.ts" --snooze "$NEW_VERSION"
```

Only success with `SNOOZED <version> <level> <duration-seconds>` confirms saving.
Use the returned duration: the same version progresses through 86400, 172800,
and 604800 seconds (24 hours, 48 hours, one week), then remains at one week; a new
version starts at the first level. On failure, report that snoozing was not saved.
Return to the original task without installing. Do not write the state file yourself.

**Never ask again:** run:

```bash
bun "${PARAX_ROOT}/bin/parax-config.ts" set update_check false
```

On success, explain that automatic checks are disabled, direct upgrades still
work, and `bun "${PARAX_ROOT}/bin/parax-config.ts" set update_check true` enables
checks again. On failure, report that the preference was not saved. Return to the
original task without installing.

## Run the upgrade

After the direct request, enabled automatic preference, or positive inline choice,
run the production upgrader once:

```bash
bun "${PARAX_ROOT}/bin/parax-upgrade.ts"
```

The upgrader reads valid Setup ownership markers and actual package versions.
Package identity is the name parax-skills; descriptions are not identity. All
owned Runtime directories must agree on source and identity, but may have different
versions, including the owned legacy Codex directory at `$HOME/.codex/skills/parax`.
Include it even when a current Runtime also exists; an absent or unowned legacy
directory is left alone, as in Setup Repair. The lowest actual Runtime version is
the old version, not the old notification.
Missing/invalid ownership or conflicting sources stop the operation.

The production command preserves the recorded source:

- npm global installs the verified exact version, then runs that package's
  `setup.ts --repair --quiet` for the previously owned hosts.
- npx uses the verified exact package version only to repair persistent Runtimes,
  retaining npx mode.
- Git requires a clean source, its actual upstream, a fetch, and a verified
  fast-forward target. It does not stash, reset, discard work, or change upstream.
  An already-current source still repairs older Runtimes. No host is downgraded.

Before mutation it backs up every owned Runtime directory and records any absent
current destination. Setup Repair moves an owned legacy Codex installation to the
current directory. Verify each host's current identity/version/source and removal
of the owned legacy directory. Installation, Repair, or final verification failure
restores each original Runtime location and removes a current Runtime created by
this attempt at an originally absent location. Report whether restoration actually
succeeded; its promise covers only those Runtime directories, not the global npm
package, npx cache, Git source commit, or host registrations.
Keep the original error and any retained backup paths. Do not retry automatically.

After installation verification, the command checks the current project's browser
through the new Runtime's status/stop CLI. None or same-version needs no stop;
only an identified, idle, non-stopping old process gets an ordinary stop. Busy,
stopping, unresponsive, unknown, or failed-stop cases warn without force/restart.
A staleRecovered result means registration was cleared, not proof of process exit;
status/stop cannot identify the old process and the next command is not proof of a
version switch. Only a still-registered busy process warrants suggesting ordinary
stop after its work finishes. This does not inspect or kill other projects' processes.

The command then writes just-upgraded-from and clears last-update-check and
update-snoozed under the state lock. Do not write these files again. Notification
maintenance follows the verified installation. Notification failures warn and continue
through backup cleanup, the actual installation result, and available release notes.
Report the incomplete notification state without retrying or undoing the installation.
Backup-cleanup warnings do not roll back the verified new Runtimes; report the
retained paths.

Consume the real exit code and exact result, not an incidental word like "success":

- Nonzero, missing, or conflicting results: report the actual failure/state. Do not
  claim upgrade success or show **Show what's new**. Inline failure returns to the
  original task only if its required Runtime is actually usable; otherwise name
  that limitation. An automatic failure can be retried later with an explicit
  `/parax:upgrade` request, not by an automatic second attempt.
- `PARAX_ALREADY_CURRENT <local> <remote>`: the recorded source has no higher
  installable version. Distinguish this from any npm-release notification. Do not
  reinstall or claim every possible source is latest; finish below.
- `PARAX_UPGRADE_OK <source> <old> <new>`: installation passed verification. Keep
  any notification or backup-cleanup warnings in the report. Source is npm:global,
  npm:npx, or git. Use these actual versions for the summary, then finish below.

## Show what's new

Only after PARAX_UPGRADE_OK, read CHANGELOG.md from the verified new installed
Runtime, not an old package or Git checkout. Read from a host that was actually
updated (Claude: `$HOME/.parax/runtime`; Codex: `$HOME/.codex/parax`). Prefer the
calling host if it was updated; otherwise use the other updated host.

Summarize only real entries in `(old, new]`. Prefer 5–7 user-visible changes grouped
by theme, but do not invent extra bullets when there is less material or dress up
internal refactoring as a user benefit. If the file is absent, report only the
actual version change. If reading fails or the version interval is missing, say
that the interval's release summary could not be provided.

## Finish

For an inline invocation, return to the original task and continue according to
its actual usable Runtime and outcome. A skipped, snoozed, disabled, or failed
upgrade does not complete that task. For a standalone invocation, finish after
explaining this result; do not start unrelated project work or publication.
