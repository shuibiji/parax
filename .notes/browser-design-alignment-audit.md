# Browser and Design Alignment Audit

> Status: implemented and verified local Browser/Design contract. Scope remains the local Browser contract used by Design and later QA. Remote Side Panel, pair-agent, terminal-agent, tunnel, browser/domain-skill, and other remote product surfaces remain outside this local contract, as bounded in `.notes/design-browser-pretext-audit.md:67-75` and `:246-258`.

## Upstream local contract

The reference flow is `Skill -> browse CLI -> local daemon -> Playwright -> Chromium` (`.notes/design-browser-pretext-audit.md:43-63`). The required local behaviors are automatic daemon startup; persistent Profile/Cookie/storage/history/tabs; headed/headless and local Chrome/CDP; the navigation/read/interaction/Console/network/viewport/screenshot commands used by Design and QA; Cookie import; daemon state/version/PID/port/profile coordination; crash/stale/disconnect handling; multiple tabs; and cross-command state.

Verified upstream facts:

- Project runtime state and console/network/dialog/audit logs live under `<project>/.gstack/` (`~/.cache/parax-gstack-ref/browse/src/config.ts:53-78`).
- Profile resolution is explicit argument, then `CHROMIUM_PROFILE`, then global `$GSTACK_HOME/chromium-profile` (`~/.cache/parax-gstack-ref/browse/src/config.ts:157-180`).
- Chromium singleton cleanup is guarded and requires external coordination that proves no live peer owns the Profile (`~/.cache/parax-gstack-ref/browse/src/config.ts:183-220`).
- Handoff saves cookies, pages, localStorage, sessionStorage, loaded HTML, active page, and tab ownership in memory, relaunches headed, restores that state, and resumes from the resulting page (`~/.cache/parax-gstack-ref/browse/src/browser-manager.ts:1261-1360`, `:1530-1665`). It does not use a project `session.json` for this handoff.
- JSON Cookie import defaults missing domains to the current page and rejects a supplied domain that is not the current host or its parent domain (`~/.cache/parax-gstack-ref/browse/src/write-commands.ts:661-683`). Browser Cookie import applies the same current-target check (`:686-718`).
- Navigation blocks non-HTTP(S)/validated local file schemes, metadata host aliases, numeric encodings, IPv4-mapped IPv6, ULA/link-local IPv6, and DNS records resolving to metadata addresses while retaining localhost/private development targets (`~/.cache/parax-gstack-ref/browse/src/url-validation.ts:10-109`, `:227-297`).
- Page output is marked untrusted, strips hidden/ARIA injection content, escapes forged envelope sentinels, and runs content filters (`~/.cache/parax-gstack-ref/browse/src/content-security.ts:16-373`).
- Local file operations resolve absolute paths and symlinks under the current repository or temporary directory (`~/.cache/parax-gstack-ref/browse/src/path-security.ts:1-122`).
- Screenshots larger than 2000 pixels on either dimension are downscaled rather than returned unchecked (`~/.cache/parax-gstack-ref/browse/src/screenshot-size-guard.ts:23-106`).
- Setup launch-probes Chromium, installs only Chromium through the installed Playwright CLI when absent, and probes again (`~/.cache/parax-gstack-ref/setup:252-265`).

Reference production and test source supplied the contract and verification methods. ParaX delivery is proved by ParaX tests; the reference test suite is not a delivery gate.

## Aligned ParaX result

- `resolveBrowserProfileDir` uses explicit absolute path, then `PARAX_CHROMIUM_PROFILE`, then the shared default `<state-root>/chromium-profile`. Project daemon state and bounded logs remain isolated (`lib/browser-state.ts:20-72`).
- The Profile lock and guarded Chromium singleton cleanup follow the resolved Profile (`lib/browser-state.ts:75-83,215-251`). Browser has no disk `session.json`; legacy project Profiles remain untouched and can be selected only through an explicit absolute override (`test/browser-alignment-contract.test.ts:32-80`).
- Navigation blocks metadata aliases, encoded forms, IPv4-mapped IPv6, ULA/link-local IPv6, and DNS answers resolving to blocked metadata addresses while retaining local/private development targets (`lib/browser-commands.ts:203-278`; `test/browser-alignment-contract.test.ts:98-120`).
- Page-derived read fields are untrusted-envelope wrapped, forged sentinels are escaped, and hidden/ARIA injection content is removed (`lib/browser-content-security.ts:40-174`; `test/browser-manager.test.ts:199-237`).
- Cookie import is bound to the current page domain (`lib/browser-manager.ts:859-897`; `test/browser-manager.test.ts:266-286`).
- `handoff`, `state`, and `resume` preserve live tabs, Cookies, localStorage, and sessionStorage in memory. Headed launch failure restores headless control (`lib/browser-manager.ts:414-450`; `test/browser-manager.test.ts:288-361`). Linux headed execution can create and safely release an owned Xvfb display (`lib/browser-xvfb.ts`; `test/browser-xvfb.test.ts`).
- Console, network, dialog, and command audit evidence is persisted as bounded private JSONL (`lib/browser-logs.ts`; `test/browser-manager.test.ts:239-264`).
- Screenshots are downscaled to a 2000-pixel longest dimension (`lib/browser-commands.ts:11`; `lib/browser-manager.ts:773-841`).
- Explicit selected-host setup launch-probes Chromium, installs only Chromium after a failed probe, and requires the second probe to pass (`lib/browser-setup.ts:8-39`; `setup.ts:609-629`; `test/browser-setup.test.ts:16-29`).

The local command surface now covers goto/load-html, text/html/links/forms/snapshot/accessibility, CSS/attributes/state inspection, JavaScript, interaction, Console/network/Cookies/storage/perf/dialog, viewport/screenshots/responsive, tabs, Cookie/header/user-agent, upload/download, daemon status/restart/stop, and handoff/resume/state. Remote connect/disconnect/inbox/watch/terminal-agent/domain-skill surfaces remain excluded because current Design and proposed QA do not consume them.

## Design impact

Verified Design Browser calls are in `skills/design-review/SKILL.md:704-755` and `skills/design-html/SKILL.md:663-664`:

- goto, load-html, responsive, snapshot, Console, network, viewport, screenshot, and user handoff/resume;
- shared default authenticated Profile with project-local daemon/log evidence;
- exact audit screenshot evidence.

Design has no production dependency on a Browser `session.json` or stable tab IDs across daemon restarts. Removing disk Browser session persistence did not change Design artifact identity, approvals, mockup hashes, CASE mapping, or currentness.

The former evidence-path defect is closed. Browser writes admit only the repository, project Browser directory, and exact project `design-audits` subtree (`bin/parax-browser.ts:387-397`); the generated Design block now performs real goto/responsive/snapshot/console/network commands and registers the resulting PNG (`test/design-prose-commands.test.ts:194-274`). Browser is not allowed to write across all of `~/.parax`.

The global default Profile changes login reuse and contention exactly once: project daemons contend on the Profile lock, while explicit absolute `--profile` selects another Profile. Existing project Profiles are never copied or deleted automatically (`test/browser-alignment-contract.test.ts:32-80`; `test/browser-manager.test.ts:153-197`).

The 2000-pixel screenshot boundary is reconciled with Design evidence. Audit records preserve the declared viewport while accepting only the deterministic downscaled PNG (`lib/design-audit.ts:141-155`; `test/design-audit.test.ts:79-136`). Approved comparison targets above the executable boundary are rejected before comparison rather than silently resized (`lib/design-visual-comparison.ts:327-335`; `test/design-visual-comparison.test.ts:95-108`).

## Verification

- Profile/metadata/content contract: `test/browser-alignment-contract.test.ts`.
- Real Profile contention, native persistence, untrusted reads, bounded logs, Cookie binding, handoff/resume/rollback, screenshot downscale, and retained Design commands: `test/browser-manager.test.ts`.
- Every retained CLI command through one daemon, including Design audit writes and handoff: `test/browser-cli.test.ts`.
- Xvfb ownership and Chromium probe/install/re-probe: `test/browser-xvfb.test.ts`, `test/browser-setup.test.ts`, and `test/npm-install-setup.test.ts`.
- Generated Design production command flow: `test/design-prose-commands.test.ts:194-274`.
- Design audit/visual boundary: `test/design-audit.test.ts:79-136` and `test/design-visual-comparison.test.ts:95-108`.
- Generated Claude/Codex products: `bun run skill:check` reported 26 Claude Skills plus 22 sections and 22 Codex Skills in sync.
- `bun run typecheck` and `bun run lint` passed.
- Browser set: 45 pass, 0 fail across 9 files.
- Design impact set: 173 pass, 24 skip, 0 fail across 45 files.
- Packaged selected-host setup: 8 pass, 0 fail.
- Full free gate after bounded Browser-test concurrency and daemon-stop recovery fixes: 3229 pass, 2 skip, 0 fail across 268 files; repository-clean guard passed.

No QA production source was added in this phase. The final QA proposal now treats this verified Browser/Design contract as an existing dependency rather than a future QA subtask.
