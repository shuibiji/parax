---
name: upgrade
description: |
  Upgrades ParaX while preserving its recorded release or Git installation mode.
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


# /parax:upgrade

Update the owned ParaX installation, use its recorded source unless a release base is explicitly supplied, and explain the
actual result. This works independently of Plan, CASE, design, review, or QA. The
current business project and its artifacts are not upgrade targets, unless that
project is itself the recorded ParaX Git source.

Use the host-provided PARAX_ROOT for commands. Keep the calling project's working
directory, state directory, and project slug; do not change into an installation
just to run this entry. Git commands may use the user's
configured authentication, but do not read credentials, log in, change keys, or
change repository trust.

If the user only asks to inspect, or installation writes are prohibited, report
only readable installation/state information and the limitation. Do not turn an
inspection into installation permission or consume/write notification state when
writes are prohibited. A spawned session's automatic upgrade notice is skipped
silently. These rules do not turn an explicit upgrade request into an automatic
notice.

## Standalone invocation

If the user requests a specific version, skip the latest-release check and go
straight to **Run the upgrade**. For an unpinned request, run one forced check,
even if a previous preamble already printed an upgrade line:

```bash
bun "${PARAX_ROOT}/bin/parax-upgrade-check.ts" --force
```

`--force` bypasses disabled automatic checks, cached results, and snooze state; it
does not change the saved update_check preference. It reports cleanup failures and
does not reuse residual cache or snooze data as a fresh check.

Handle every output line separately. JUST_UPGRADED reports a completed change;
UPGRADE_AVAILABLE reports the latest version from the configured ParaX release source
(GitHub Releases by default). For a Git installation, verify the recorded checkout's
upstream separately. Both lines may appear together.
No output or a failed
check means the latest release was not confirmed; neither means the recorded
installation is current.

The user's direct request already authorizes this upgrade. In all these check
outcomes, proceed to **Run the upgrade** to verify the recorded source. Do not ask
the inline question again. A notification is not a substitute for source verification.
The CLI command `parax upgrade` runs the production upgrader directly.

## Inline upgrade flow

Other skills read this section after their preamble. Do not rerun the standalone
forced check. If SESSION_KIND is spawned, skip this automatic flow silently.
A shell without a TTY does not by itself make the session spawned.
If the caller requested inspection only or installation writes are prohibited,
return to the original task without installing or changing preferences.
Use the caller's Runtime path for the commands below; when the shell has no
PARAX_ROOT, set it to that path in the same shell call.

The preamble has already handled JUST_UPGRADED. Continue with the pending release:

- Without UPGRADE_AVAILABLE, return to the original task without installation.
- With UPGRADE_AVAILABLE, use its exact old and new versions. Set NEW_VERSION from
  this valid notification, not from a guess.

### Step 1: Choose whether to upgrade

Honor an explicit choice already made by the user for this notification without
asking again. Otherwise ask once with the host's native question tool: "ParaX v{new} is available;
this notice was produced while running v{old}. What would you like to do?"
Offer **Upgrade now**, **Not now**, **Never ask again**. Do not mark any choice as
recommended.
If the tool is unavailable but conversation is possible, present the same choices
and wait for an explicit reply. No reply, cancellation, or inability to interact
means no installation and no saved preference. Do not repeatedly ask.

**Upgrade now:** run `parax upgrade` without arguments as shown below. Never pass
the notification version to `--version`. Do not pass `--base-url` or save a future preference.

**Not now:** run:

```bash
bun "${PARAX_ROOT}/bin/parax-upgrade-check.ts" --snooze "$NEW_VERSION"
```

Only success with `SNOOZED <version> <level> <duration-seconds>` confirms saving.
Use the returned version, level, and duration: the same version progresses through
86400, 172800, and 604800 seconds (24 hours, 48 hours, one week), then remains at
one week; a new version starts at the first level. On failure, report the actual
error and that snoozing was not saved.
Return to the original task without installing. Do not write the state file yourself.

**Never ask again:** run:

```bash
bun "${PARAX_ROOT}/bin/parax-config.ts" set update_check false
```

On success, explain that automatic checks are disabled, direct upgrades still
work, and `bun "${PARAX_ROOT}/bin/parax-config.ts" set update_check true` enables
checks again. On failure, report the actual error and that the preference was not
saved. Return to the original task without installing.

## Run the upgrade

For a direct request with an explicit release base, append `--base-url "$REQUESTED_BASE_URL"`
to the applicable upgrade command below, using the exact supplied URL. Never add it for inline upgrades.

For an unpinned direct upgrade request or the user's explicit **Upgrade now** choice for
this notification, run the production upgrader once (`parax upgrade`):

```bash
bun "${PARAX_ROOT}/bin/parax-upgrade.ts"
```

The upgrader reads valid Setup ownership markers and actual package versions.
Package identity is the name parax-skills; descriptions are not identity. All
owned Runtime directories must agree on source and identity, but may have different
versions. Only the three current Runtime locations are checked. Start from the
lowest installed Runtime version, or the previous current-version
pointer for an explicit release switch.
Missing/invalid ownership or conflicting sources stop the operation.

The production command keeps the recorded installation method:

- `release`: `parax upgrade` moves forward only, using the latest release from the
  recorded release source. For an explicit version, the CLI is `parax upgrade --version <X.Y.Z>`.
  It can upgrade or downgrade, reusing a cached copy of the requested version offline.
  Setup Repair must succeed before activation. `--base-url <url>` selects the
  release source for Repair and verification; successful Repair records that base in
  `.parax-owned.json`. An early already-current return leaves the recorded base unchanged. Git rejects it.
- `git`: `--version` is for release installs only. Git requires a clean source,
  its actual upstream, a fetch, and a verified fast-forward target. It does not
  stash, reset, discard work, or change upstream.
  An already-current source still repairs older Runtimes. No host is downgraded.

For an explicit target, set REQUESTED_VERSION to the requested version and run:

```bash
bun "${PARAX_ROOT}/bin/parax-upgrade.ts" --version "$REQUESTED_VERSION"
```

Before mutation it backs up every owned Runtime directory and records any absent
current destination. For AGY, it also backs up the owned plugin directory and
refuses to overwrite a foreign plugin. Repair refreshes the plugin without
changing its enablement. It verifies the plugin name, ownership, and version.
It verifies each host's current identity/version/source.
Installation, Repair, or final verification failure
restores each original Runtime location and removes a current Runtime created by
this attempt at an originally absent location. The same applies to the AGY plugin.
Report whether restoration actually succeeded. Rollback covers only those Runtime
directories and the AGY plugin, not cached releases, the Git source commit, or
other host registrations.
Keep the original error and any retained backup paths. Do not retry automatically.

After installation verification, the command checks the current project's browser
through the new Runtime's status/stop CLI. None or same-version needs no stop;
only an identified, idle, non-stopping process whose version differs from the target
gets an ordinary stop, whether switching up or down. Busy,
stopping, unresponsive, unknown, or failed-stop cases warn without force/restart.
A staleRecovered result means registration was cleared, not proof of process exit;
status/stop cannot identify the old process and the next command is not proof of a
version switch. Only a still-registered busy process warrants suggesting ordinary
stop after its work finishes. This does not inspect or kill other projects' processes.

On upgrade, the command writes just-upgraded-from and clears last-update-check and
update-snoozed under the state lock. On downgrade, it clears old notices without
writing just-upgraded-from. Same-version Repair preserves all three files. Do not write these files again. Notification
maintenance follows the verified installation. Notification failures warn and continue
through backup cleanup, the actual installation result, and available release notes.
Report the incomplete notification state without retrying or undoing the installation.
Backup-cleanup warnings do not roll back the verified new Runtimes; report the
retained paths.

Consume the real exit code and exact result. When stdin and stdout are both terminals, the CLI
prints `ParaX <local> is already current (verified target: <remote>)`, `ParaX repaired at <version> using <source>`,
`ParaX upgraded from <old> to <new> using <source>` or `ParaX downgraded from <old> to <new> using <source>`.
Use that final message instead of expecting a machine receipt. Otherwise use the receipts below:

- Nonzero, missing, or conflicting results: report the actual failure/state. Do not
  claim upgrade success or show **Show what's new**. Inline failure returns to the
  original task only if its required Runtime is actually usable; otherwise name
  that limitation. The user can retry later with an explicit `/parax:upgrade` request.
- `PARAX_ALREADY_CURRENT <local> <remote>`: no switch is needed for a forward-only update. Distinguish this from the release notification. Do not
  reinstall or claim every possible source is latest; finish below.
- `PARAX_UPGRADE_OK <source> <old> <new>`: installation passed verification. Keep
  any notification or backup-cleanup warnings in the report. Source is `release` or `git`.
  Use the reported versions below.

## Show what's new

For same-version Repair, report the version and skip the change interval.
On downgrade, report the switch from old to new. Only after a verified forward upgrade (terminal message or PARAX_UPGRADE_OK),
read CHANGELOG.md from the verified new installed Runtime, not an old package or Git checkout.
Prefer the updated calling host, otherwise another updated host
(Claude: `$HOME/.parax/runtimes/claude`; Codex: `$HOME/.parax/runtimes/codex`; AGY: `$HOME/.parax/runtimes/agy`).

Summarize only real entries in `(old, new]`. Prefer 5 to 7 user-visible changes grouped
by theme, but do not invent extra bullets when there is less material or dress up
internal refactoring as a user benefit. If the file is absent, report only the
actual version change. If reading fails or the version interval is missing, say
that the interval's release summary could not be provided.

## Finish

For an inline invocation, return to the original task and continue according to
its actual usable Runtime and outcome. A skipped, snoozed, disabled, or failed
upgrade does not complete that task. For a standalone invocation, finish after
explaining this result; do not start unrelated project work or publication.
