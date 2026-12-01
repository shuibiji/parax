<!-- AUTO-GENERATED from design-review/sections/audit-and-fix.md.tmpl — do not edit directly -->
## Ordered audit and fix loop

Run all applicable baseline phases before editing. Phase 1: capture the actual full desktop page,
identify its purpose, first three noticeable details and one-word impression; check whether each
area's purpose is clear within two seconds. Phase 2: sample computed styles from at most 500
rendered elements (not an entire-site census), record font usage counts, warm/cool/mixed palette,
actual h1–h6, spacing, touch issues (show first 20) and performance. More than three fonts or
twelve non-grey colors warrants a consistency check. Use the Setup system check: offer export only
for missing or canonical. Use the page-derived proposal, full preview, existing-system diff and
separate document confirmation per Design System Policy. A read error skips the offer; a failed
export affects only export. Use `changed`, `approvalMode` and canonical content readback.

Phase 3: on each confirmed page measure performance and capture responsive views at the Running-page
Review Policy's viewports. Check the layout's 375/768/1024/1440 breakpoints separately. Save an
annotated PNG per page: use browser `js` to mark the observed elements with temporary numbered
labels, capture to an unused `screenshots/<page>-annotated.png` path, then remove the labels.
Read and show that actual image; cite its path and identify the marked element in each related
finding. Keep Console and failed-request evidence. Check six navigation
questions: application identity, current page, major sections, available options, current
location and search entry. Six clear answers pass; four or five are partial; three or fewer
fail and require a high-impact finding. Recognize real clickable elements even if they are divs.
Review the ten dimensions, recording observations rather than mechanically assigning passes:

- Visual Hierarchy: one primary action and visual anchor per view, a clear reading path,
  appropriate density, no competing emphasis or accidental overlap, purposeful white space,
  first-screen purpose clear within three seconds and hierarchy still visible when blurred.
- Typography: up to three fonts, 1.25/1.333 scale, body 16px+, support 12px+,
  body line height 1.5, heading line height 1.15–1.25, measure 45–75 characters (66 as a reference),
  no skipped heading levels and at least two weights. Check Papyrus, Comic Sans, Lobster, Impact, Jokerman;
  flag a potentially generic primary choice of Inter, Roboto, Open Sans or Poppins without
  overriding an explicit direction. Check balanced heading wrapping, curly quotes, a real ellipsis,
  tabular-nums on numeric columns and no unnecessary letter spacing on lowercase body text.
- Spacing & Layout: consistent grid/alignment at each breakpoint, 4/8px rhythm, related items
  grouped closely, radius hierarchy with inner radius equal to outer radius minus gap, safe area,
  maximum content width, no horizontal overflow and filters/tabs/pagination reflected in the URL.
  Use flex/grid for layout; Pretext measures and lays out text, not the whole page.
- Color & Contrast: at most twelve non-grey colors, consistent semantic colors and warm/cool
  neutrals, body contrast 4.5:1 and large-text/UI contrast 3:1. Never encode state by color alone
  or only red/green. Dark surfaces express elevation rather than inversion; use near-white text,
  an appropriate 10–20% reduction in accent saturation and a matching color-scheme.
- Interaction States: visible hover, focus-visible with a replacement for any removed outline,
  pressed and disabled states; disabled opacity and not-allowed cursor, pointer on clickable
  elements, loading skeletons matching the real layout, empty-state explanation/action/visual,
  specific errors with a next step and success confirmation with suitable dismissal. Touch
  targets are at least 44px. A decision requiring a guess about its result is high impact.
- Responsive: use the actual captured viewports, mobile layout designed for its content rather than stacked desktop
  columns, appropriate collapsed navigation, responsive srcset/sizes or image containment,
  44px touch targets, body 16px+, usable input types, no unwanted mobile autofocus or overflow.
  The viewport must not disable zoom with user-scalable=no or maximum-scale=1.
- Content Quality: specific active-voice labels and meaningful empty/error/recovery feedback,
  no production placeholders, accurate truncation/wrapping, real ellipsis in loading copy and
  destructive-action confirmation or undo. Flag empty welcome/promotional copy and instructions
  longer than one sentence together with the confusing interaction they compensate for. Report
  total visible words, filler-word count and percentage, not a subjective claim that copy is concise.
- AI Slop: inspect purple/indigo gradients, three-column icon/title/description grids, colored
  icon circles, all-centered layouts, identical large radii, decorative blobs/circles/waves,
  decorative emoji, colored left borders on cards, vague hero copy, repetitive section rhythms
  and unchosen generic system fonts against the actual confirmed direction.
- Motion: ease-out for entry, ease-in for exit and ease-in-out for movement; generally 50–700ms
  except page transitions. Every animation explains state, attention or spatial change. Check
  actual reduced-motion behavior, explicit transition properties rather than transition: all,
  and transform/opacity rather than animated width, height, top or left.
- Performance Feel: observed load/response, LCP (<2.0s app, <1.5s information), CLS <0.1,
  matching loading skeletons, image dimensions/lazy loading/WebP or AVIF, font swap/preconnect,
  critical-font preload and visible fallback-text changes. Without measurement do not claim a pass.

Classify the actual page as marketing/landing, app UI or hybrid before applying hard rules.
Marketing pages need clear identity, first-screen composition and action, and purposeful showcases
and motion. App UI needs restrained hierarchy, readable density, little distraction and concrete
task copy. Across both, check CSS tokens, deliberate fonts, one job per section, necessary cards,
visible form labels, visited/unvisited links and heading-to-content spacing. Existing systems and
explicit user direction remain constraints, not permission to rewrite their choices.
Apply the seven actual litmus checks (clear purpose, visual anchor, scannable headings, one job
per section, necessary cards, purposeful motion, design without decorative shadows). Reject a
generic card-grid opening, unclear identity behind imagery, headline without action, noisy text
background, repeated empty slogans, purposeless carousel and stacked-card app layout when observed.
Phase 4: exercise 2–3 critical flows in Full or every in-scope flow in Deep; inspect focus,
keyboard/pointer, loading/error/empty, form validation and recovery. For each actual interaction
step, show the friction heuristic starting at 70 and the reasons for changes: hidden information
−15, format penalty −10, unnecessary request −10, blocked content −15, careless finish −10,
unclear choice −5; clear task +10, disclosed limits +5, saved step +5, error recovery +10,
appropriate apology +5. Below 30 is critical, 30–60 needs work, above 60 healthy; this is
not measured user satisfaction. Show each step's running balance and record the largest gains and
losses as concrete findings. Phase 5: compare navigation, footers, shared components, tone and spacing.
Quick does only its declared reduced checklist, never claims a Full pass.

Each finding must be written when confirmed, with its own actual screenshot, observation,
concrete recommendation and page. For a Phase 3–5 finding that deviates from root DESIGN.md
without applicable approval, raise its severity when recording it; use that impact for grading,
baseline and triage. A source-only observation cannot masquerade as a browser
finding. Group duplicate symptoms. Phase 6: grade all ten categories and both headline scores.
Each category starts at A. Each high-impact finding lowers it by one letter grade; each medium
finding lowers it by half a letter grade. Polish does not lower the grade. Minimum is F.
A means intentional and polished; B solid with minor inconsistencies; C functional but generic;
D visibly unfinished; F harmful to usability. Explain the judgment rather than inventing a
machine rounding rule for half grades. Design Score uses hierarchy/typography/spacing 15% each,
color/interaction/responsive/content 10% each, and AI slop/motion/performance 5% each.
AI Slop also receives its own headline grade and a short verdict. Keep actual reasons with the scores.
Write Quick Wins with 3–5 real high-impact fixes taking under 30 minutes each; if fewer exist,
say so rather than inventing findings. Prefer the supplied old baseline path. When Regression
has only a URL, look through this project's `designs/design-audit-YYYYMMDD/` directories newest
first for the previous baseline with that URL. Read each candidate through `audit baseline-read`,
check its returned URL, and use the exact matching file. In any mode compare an applicable
same-URL baseline with actual page evidence before `audit baseline-write`; never infer a resolved
issue from a reused ID. A matching old file at the destination stays intact until the Regression
section is saved; a comparison error at another path leaves the new baseline writable. Without a
matching baseline skip comparison. If the new baseline is not saved, defer fixes, final grades
and publication. On success, keep the exact `path` and complete six-field `baseline` returned by
this `audit baseline-write` as the pre-fix record and pass that receipt to publication.
Regression without its comparison remains unpublished.

After the saved baseline and before triage, supply the actual pages, baseline observations,
applicable design constraints and exact frontend source paths to the following source check.
Keep its real source/status and limitations distinct from browser observations when triaging:

### Independent Frontend Source Check

Immediately after the Phase 6 browser baseline and before triage, run a read-only check of
relevant frontend source. This check cannot replace Browser evidence or the final report.
Supply the actual pages, baseline observations, applicable design constraints and exact source
paths to both calls; no Plan is required. Codex checks spacing systems, typography, color tokens,
responsive rules, accessibility, motion and whether cards serve a real interaction. The Claude
subagent independently checks cross-file spacing, color, breakpoints and accessibility consistency,
without reading Codex's conclusions. Both return concrete issue, impact, severity, correction and
file:line. Do not send either call to audit the Plan or repeat the running-page browser audit.

Give Codex the following checks: classify the page as marketing/landing, app UI, or hybrid,
apply the matching design rules, and answer all seven litmus checks:
1. Is the application, service, or screen purpose immediately recognizable?
2. Is there one strong visual anchor?
3. Can the page be understood by scanning headlines alone?
4. Does each section have one job?
5. Is every card necessary?
6. Does motion improve hierarchy or atmosphere?
7. Would the design still feel premium with all decorative shadows removed?
Check seven hard rejections separately: a generic SaaS card-grid first screen; beautiful imagery with weak identity; a strong headline without a clear action; busy imagery behind text; sections repeating the same mood or promotional claim; a carousel without a narrative purpose; app UI that stacks cards instead of providing a layout. Answer from actual source and baseline evidence;
mark what cannot be established rather than guessing from source alone.

Use the standalone review preflight below first. When Codex is unavailable, report the reason,
dispatch neither call, record source `unavailable` below, and continue the primary audit.

For this standalone check only, read the setting before probing or dispatching either voice:

```bash
if REVIEW_SETTING=$(bun "${PARAX_ROOT}/bin/parax-config.ts" get codex_reviews); then
  if [ "$REVIEW_SETTING" = enabled ]; then
    bun "${PARAX_ROOT}/bin/parax-codex.ts" probe
  else
    echo CODEX_DISABLED
  fi
fi
```

On CODEX_DISABLED or a setting read error, skip both calls, report the reason (including the original
error if present), and follow the unavailable path through synthesis and audit. Only a successful probe
with JSON exitCode 0 enables dispatch. A failed probe follows the same unavailable path.

When available, dispatch Codex through Bash and the Claude subagent through the Agent tool
simultaneously. Prepare both complete inputs before dispatch. In one assistant turn, submit the
Agent call first with `run_in_background:true`, then the Codex Bash call with
`run_in_background:false`. Both use the current repository root and read-only access. Assign the
fully serialized Codex input to `DESIGN_CHECK_PROMPT`, and allow 300000ms for the adapter and set the outer Bash timeout to `360000ms`.

```bash
rc=0
DESIGN_RESULT=$(printf '%s\n\n%s' "Review the maintainer's repository in read-only mode. Do not read or execute
installed assistant files under ~/.claude/ or ~/.agents/, or at .claude/skills/ or agents/openai.yaml
at the repository root. Review the repository's own source, including its skills/ directory." "$DESIGN_CHECK_PROMPT" | CODEX_TIMEOUT_MS=300000 bun "${PARAX_ROOT}/bin/parax-codex.ts" run review high) || rc=$?
printf '%s' "$DESIGN_RESULT" | jq -r '.stderr_tail // empty' >&2
if [ "$rc" -ne 0 ]; then
  printf '%s' "$DESIGN_RESULT" | jq -r '.reason // .status' >&2
  exit "$rc"
fi
DESIGN_ANSWER=$(printf '%s' "$DESIGN_RESULT" | jq -er 'select(.status == "ok") | .agent_text | strings | select(test("[^[:space:]]"))') || exit $?
printf 'CODEX SAYS:\n'
printf '%s\n' "$DESIGN_ANSWER" | sed 's/^/> /'
```

Wait for the Agent's native completion notification; its launch receipt is not a check result.
Use only the final quoted answer under `CODEX SAYS:` from a successful call. Other output is diagnostic;
without a quoted answer, no Codex opinion is available. Report
authentication failures, timeouts, and empty responses separately. Keep the existing model, provider,
and authentication boundary. Wait for both dispatched calls to reach success, failure, timeout, or
empty response before synthesizing. Missing results are not findings. A dispatched Codex that fails
authentication, times out, or returns empty output is unavailable: keep a usable Claude result and mark
it as a single voice. Failures of these calls do not block the main audit.

### Synthesis and Audit

Present usable findings under `[codex]` and `[subagent]`, and tag findings both voices raised
`[cross-model]`. Fill this scorecard from the actual outputs, using `CONFIRMED` for agreement,
`DISAGREE` for different judgments, and `NOT SPEC'D` when the outputs lack enough information. A
missing voice or an unanswered check is not consensus or a pass:

```text
INDEPENDENT DESIGN CHECKS — LITMUS SCORECARD

Check                                         Claude  Codex  Consensus
Application or screen purpose unmistakable     —       —      —
One strong visual anchor                      —       —      —
Scannable by headlines only                    —       —      —
Each section has one job                      —       —      —
Cards actually necessary                       —       —      —
Motion improves hierarchy                      —       —      —
Feels premium without decorative shadows       —       —      —
Hard rejections triggered                      —       —      —
```

Show genuine disagreements without treating either as proven. Check cited source and relevant
browser evidence before merging a source issue into triage; an unverified source opinion is not a
screenshot finding. This Phase 6 handoff runs before triage, not after publication.

Use `codex+subagent` for two usable outputs, `codex-only` or `subagent-only` for one, and
`unavailable` for none. Once both calls finish, or Codex is unavailable, write exactly one
audit row. Set `issues_found` when any usable output raised a design issue, otherwise `clean`:

```bash
printf '%s' '{"designOutsideVoices":{"status":"<clean|issues_found>","source":"<source>"}}' |
  bun "${PARAX_ROOT}/bin/parax-review-log.ts" write-design-outside-voices || exit $?
```

Use it for standalone review. Only if an exact formal Plan was read, use this command instead:

```bash
printf '%s' '{"designOutsideVoices":{"status":"<clean|issues_found>","source":"<source>"}}' |
  bun "${PARAX_ROOT}/bin/parax-review-log.ts" write-design-outside-voices "$PLAN_FILE" || exit $?
```

Consume the writer's strict readback. TypeScript derives type, timestamp, and current short commit,
plus the verified Plan basename when the command has a Plan argument. The same branch Review Log
holds this ordinary audit row. It is not a Dashboard, Report, or completion-gate result.

If a confirmed write lacks its read result, finish the shared reader:

```bash
bun "${PARAX_ROOT}/bin/parax-review-log.ts" read || exit $?
```

Use the retained facts to identify this design-outside-voices row by source, status and applicable Plan.
If no row matches or multiple rows remain indistinguishable, leave the readback unconfirmed and continue
with the available findings. Do not replay a successful or unconfirmed append. If the audit write or read fails, report the error and continue to triage
with the available findings; leave the audit unconfirmed.

Triage high, medium and polish in that order; mark unfixable, unauthorized or report-only
items deferred with reasons. Report-only skips only the fix loop, not final publication.

For each authorized fix, preserve the actual before and reproduction steps. For nontrivial
layout, hierarchy or spacing, if generation is authorized and the single-image backend is
available, describe the corrected component and applicable DESIGN.md constraints in a complete
brief. On Claude use `bun "${PARAX_ROOT}/bin/parax-design.ts" imagegen --brief "<complete brief>" --output "<exact target PNG>"`;
on Codex use `$imagegen` and save the selected result at that path. Use one unused
`screenshots/finding-NNN-target.png` path per issue (choose an unused name on collision).
Read and show the generated target with the actual before. Skip trivial changes and unavailable
backends; report a generation failure without using an old file as a success.

Prefer CSS and edit only the smallest source owner. Immediately patch `filesChanged` on the
same finding, leaving `commitSha` blank until the commit exists. Wait for commit authorization
if needed; stage only this issue's changed files and commit `style(design): FINDING-NNN — <description>`.
Patch that ID with the actual commit, then repeat the affected action at the same page/state and
viewport, inspect snapshot changes and Console, and retain the real after. Record the actual
disposition on that ID before moving on: verified for a working fix with no new errors,
best-effort for limited verification. Revert only the current issue's commit with authorization
if it regresses; record reverted and follow up as deferred. Wait before an unauthorized revert.

Only for verified JS behavior fixes with a test foundation, read the closest 2–3 tests and follow
their conventions. Trace the triggering state, action, expected result and observed adjacent
boundaries. Add an appropriately numbered unit/integration/component regression file, isolating
external dependencies; leave existing tests and CI untouched. Run only that file. If it passes,
commit it separately when authorized as `test(design): regression test for FINDING-NNN` and record
the test commit in Fix Result. If it fails, fix once; on continued failure delete the new test and
defer with the reason. Defer after two minutes of unsuccessful exploration. Skip CSS-only and
unverified fixes or a declined missing framework. Test commits do not count toward fix risk.

Every five fixes or after a revert, calculate risk: +15% per revert, +0% per CSS-only file,
+5% per JSX/TSX/component file, +1% per fix after ten, +20% for unrelated files. Above 20%,
stop and ask; stop after 30 fixes. In the final audit, revisit every affected page. Save and Read
all new final-audit screenshots under the current report's `screenshots/` directory, using an
unused report/page/state filename rather than a temporary scratch directory. Compare actual
after screenshots with any generated target using available real comparison capability,
record pass/fail or unverified with reasons, and compute final scores from real observations.
Warn if either score worsens; never rewrite the Phase 6 baseline to hide it.
