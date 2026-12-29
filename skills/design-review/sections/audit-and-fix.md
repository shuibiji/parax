<!-- AUTO-GENERATED from design-review/sections/audit-and-fix.md.tmpl — do not edit directly -->
## Ordered audit and fix loop

Run all applicable baseline phases before editing. Phase 1: capture the actual full desktop page,
identify its purpose, first three noticeable details and one-word impression; check whether each
area's purpose is clear within two seconds. Phase 2: sample computed styles from the first 500
rendered elements. Report the actual sample size and record font usage counts, warm/cool/mixed palette,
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
- Typography: up to three fonts (two by default on marketing pages), 1.25/1.333 scale, body 16px+, support 12px+,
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
Apply the rules by region on hybrid pages. Marketing pages need clear identity, first-screen composition and action, and purposeful showcases
and motion. App UI needs restrained hierarchy, readable density, little distraction and concrete
task copy. Keep cards out of marketing heroes. Elsewhere use cards only as interactive objects. Across both, check CSS tokens, deliberate fonts, one job per section, necessary cards,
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
Use the Review Policy for grade deductions, the minimum grade and category weights.
A means intentional and polished; B solid with minor inconsistencies; C functional but generic;
D visibly unfinished; F harmful to usability. Explain the judgment rather than inventing a
machine rounding rule for half grades.
AI Slop also receives its own headline grade and a short verdict. Keep actual reasons with the scores.
Write Quick Wins with 3–5 real high-impact fixes taking under 30 minutes each; if fewer exist,
say so rather than inventing findings. Prefer the supplied old baseline path. When Regression
has only a URL, run `bun "${PARAX_ROOT}/bin/parax-design.ts" audit baseline-list`. Use the newest
matching `url` in `baselines` and pass its logical `path` to `audit baseline-read`.
Check the returned URL and use the exact matching record. In any mode compare an applicable
same-URL baseline with actual page evidence before `audit baseline-write`; never infer a resolved
issue from a reused ID. A matching old record at the destination stays intact until the Regression
section is saved; a comparison error at another path leaves the new baseline writable. Without a
matching baseline skip comparison. If the new baseline is not saved, defer fixes, final grades
and publication. On success, keep the exact `path` and complete six-field `baseline` returned by
this `audit baseline-write` as the pre-fix record and pass that receipt to publication.
Regression without its comparison remains unpublished.

### Independent Frontend Source Check

Immediately after the Phase 6 browser baseline and before triage, run a read-only check of
relevant frontend source. This check cannot replace Browser evidence or the final report.
Supply the actual pages, baseline observations, applicable design constraints and exact source
paths to both calls; no Plan is required. The external agent checks spacing systems, typography, color tokens,
responsive rules, accessibility, motion and whether cards serve a real interaction. The Claude
subagent independently checks cross-file spacing, color, breakpoints and accessibility consistency,
without reading the external agent's conclusions. Both return concrete issue, impact, severity, correction and
file:line. Do not send either call to audit the Plan or repeat the running-page browser audit.

Give the external agent the following checks: classify the page as marketing/landing, app UI, or hybrid,
apply the matching design rules, and judge the first check on the first screen. Answer all seven litmus checks:
1. Is the application, service, or screen purpose immediately recognizable?
2. Is there one strong visual anchor?
3. Can the page be understood by scanning headlines alone?
4. Does each section have one job?
5. Is every card necessary?
6. Does motion improve hierarchy or atmosphere?
7. Would the design still feel premium with all decorative shadows removed?
Check seven hard rejections separately: a generic SaaS card-grid first screen; beautiful imagery with weak identity; a strong headline without a clear action; busy imagery behind text; sections repeating the same mood or promotional claim; a carousel without a narrative purpose; app UI that stacks cards instead of providing a layout. Answer from actual source and baseline evidence;
mark what cannot be established rather than guessing from source alone.

Use the standalone review preflight below first.

Use a fresh Claude subagent for the local check. Keep the preflight JSON's `agent` as `REVIEW_AGENT` for every external call.
Use that value for `<agent>` (codex, claude, or agy). Only `REVIEW_AGENT = codex` uses `web_search="cached"`.
Never try a third agent. Keep image generation and visual comparison on Codex.

For this standalone check only, read the setting before probing or dispatching either voice:

```bash
REVIEW_SETTING=$(bun "${PARAX_ROOT}/bin/parax-config.ts" get external_reviews) || exit $?
if [ "$REVIEW_SETTING" = enabled ]; then
  bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude preflight
else
  echo REVIEWS_DISABLED
fi
```

On REVIEWS_DISABLED or a setting read error, skip both calls, report the reason (including the original
error if present), and follow the unavailable path through synthesis and audit. When enabled, prepare both complete
inputs before dispatch. Both use the current repository root and read-only access. If preflight fails,
report the reason and run only the local check. Only on `exitCode === 0`, dispatch both calls in parallel:
submit the local call first and the external command in the same turn.
For the local check use the Agent tool with `run_in_background:true`.
Set `REVIEW_AGENT` from preflight. Assign the fully serialized external input to `DESIGN_CHECK_PROMPT`, and allow 300000ms for the adapter.
If the host supports a 360000ms foreground timeout, use it.
Otherwise start the command in the background and wait for the same call to finish. For a foreground external command, set `run_in_background:false`.

```bash
: "${REVIEW_AGENT:?set REVIEW_AGENT from preflight}"
rc=0
DESIGN_RESULT=$(printf '%s\n\n%s' "Review the maintainer's repository in read-only mode. Do not read or execute
installed assistant files under ~/.claude/, ~/.agents/ or ~/.gemini/, or at .claude/skills/ or agents/openai.yaml
at the repository root. Review the repository's own source, including its skills/ directory." "$DESIGN_CHECK_PROMPT" | CODEX_TIMEOUT_MS=300000 bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude run review --agent "$REVIEW_AGENT") || rc=$?
printf '%s' "$DESIGN_RESULT" | jq -r '.stderr_tail // empty' >&2
if [ "$rc" -ne 0 ]; then
  printf '%s' "$DESIGN_RESULT" | jq -r '.reason // .status' >&2
  exit "$rc"
fi
DESIGN_ANSWER=$(printf '%s' "$DESIGN_RESULT" | jq -er '.agent_text') || exit $?
printf '%s SAYS:\n' "$(printf '%s' "$DESIGN_RESULT" | jq -r '.agent | ascii_upcase')"
printf '%s\n' "$DESIGN_ANSWER" | sed 's/^/> /'
```

Wait for the local subagent's final answer; its launch receipt is not a check result.
Use only the final quoted answer under `<AGENT> SAYS:` from a successful call. Other output is diagnostic;
without a quoted answer, no external opinion is available. Report
authentication failures, timeouts, and empty responses separately. Keep the existing model, provider,
and authentication boundary. Wait for all dispatched calls to reach success, failure, timeout, or
empty response before synthesizing. Missing results are not findings. An external call that fails
authentication, times out, or returns empty output is unavailable: keep a usable Claude result and mark
it as a single voice. Failures of these calls do not block the main audit.

### Synthesis and Audit

Present usable findings under `[<agent>]` and `[subagent]`, and tag findings both voices raised
`[cross-model]`. Fill this scorecard from the actual outputs, using `CONFIRMED` for agreement,
`DISAGREE` for different judgments, and `NOT SPEC'D` when the outputs lack enough information. A
missing voice or an unanswered check is not consensus or a pass:

```text
INDEPENDENT DESIGN CHECKS — LITMUS SCORECARD

Check                                         Local   External  Consensus
App/service/screen purpose clear above the fold —       —      —
One strong visual anchor                      —       —      —
Scannable by headlines only                    —       —      —
Each section has one job                      —       —      —
Cards actually necessary                       —       —      —
Motion improves hierarchy or atmosphere        —       —      —
Feels premium without decorative shadows       —       —      —
Hard rejections triggered                      —       —      —
```

Show genuine disagreements without treating either as proven. Check cited source and relevant
browser evidence before merging a source issue into triage; an unverified source opinion is not a
screenshot finding. This Phase 6 handoff runs before triage, not after publication.

Use `<agent>+subagent` for two usable outputs, `<agent>-only` or `subagent-only` for one, and
`unavailable` for none. After the source check, write exactly one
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

Use the writer's returned `ledgerPath` and `records`. This ordinary audit row stays in the branch Review Log
and stays outside the Dashboard, Report, and completion gate. Do not replay a successful or unconfirmed
append. If the audit write fails or its result is unconfirmed, report the error and continue to triage
with the available findings.

Triage high, medium and polish in that order; mark unfixable, unauthorized or report-only
items deferred with reasons. Report-only skips fixes, post-fix review and project writes. Separately authorized test setup on a writable project is outside report-only scope; follow the intake rules for that setup.
Publish once the baseline, required sections and finding dispositions are complete.

For each authorized fix, preserve the actual before and reproduction steps. For nontrivial
layout, hierarchy or spacing, if generation is authorized and the single-image backend is
available, describe the corrected component and applicable DESIGN.md constraints in a complete
brief. On Claude and AGY use `bun "${PARAX_ROOT}/bin/parax-design.ts" imagegen --brief '<complete brief>' --output "<exact target PNG>"`;
on Codex use `$imagegen` and save the selected result at that path. Use one unused
`screenshots/finding-NNN-target.png` path per issue (choose an unused name on collision).
Read and show the generated target with the actual before. Skip trivial changes and unavailable
backends; report a generation failure without using an old file as a success.

Prefer CSS and edit only the smallest source owner. Immediately patch `filesChanged` on the
same finding, omitting `commitSha` until the commit exists. Wait for commit authorization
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
unverified fixes or when no framework exists and the user declined setup. Test commits do not count toward fix risk.

Every five fixes or after a revert, calculate risk: +15% per revert, +0% per CSS-only file,
+5% per JSX/TSX/component file, +1% per fix after ten, +20% for unrelated files. Above 20%,
stop and ask; stop after 30 fixes. In the final audit, revisit every affected page. Save and read
all new final-audit screenshots under the current report's `screenshots/` directory, using an
unused report/page/state filename rather than a temporary scratch directory. Compare actual
after screenshots with any generated target using available real comparison capability,
record pass/fail or unverified with reasons, and compute final scores from real observations.
Warn if either score worsens; never rewrite the Phase 6 baseline to hide it.
