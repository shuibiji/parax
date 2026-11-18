<!-- AUTO-GENERATED from design-review/sections/audit-and-fix.md.tmpl — do not edit directly -->
## Ordered audit and fix loop

Run all applicable baseline phases before editing. Phase 1: capture the actual full desktop page,
identify its purpose, first three noticeable details and one-word impression; check whether each
area's purpose is clear within two seconds. Phase 2: sample computed styles from at most 500
rendered elements (not an entire-site census), record fonts, colors, h1–h6, spacing, touch
issues (show first 20) and performance. More than three fonts or twelve non-grey colors warrants
a consistency check. Offer DESIGN.md export from this inferred system, subject to complete
proposal, preview and separate document confirmation.

Phase 3: visit each selected page and applicable 375, 768, 1024 and 1440 widths. Capture separate
actual screenshots per report/page/state, Console and failed requests. Check six navigation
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
- Responsive: four real widths, mobile layout designed for its content rather than stacked desktop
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
not measured user satisfaction. Phase 5: compare real cross-page navigation and components.
Quick does only its declared reduced checklist, never claims a Full pass.

Each finding must be written when confirmed, with its own actual screenshot, observation,
concrete recommendation and page. A source-only observation cannot masquerade as a browser
finding. Group duplicate symptoms. Phase 6: grade all ten categories and both headline scores.
Each category starts at A. Each high-impact finding lowers it by one letter grade; each medium
finding lowers it by half a letter grade. Polish does not lower the grade. Minimum is F.
A means intentional and polished; B solid with minor inconsistencies; C functional but generic;
D visibly unfinished; F harmful to usability. Explain the judgment rather than inventing a
machine rounding rule for half grades. Design Score uses hierarchy/typography/spacing 15% each,
color/interaction/responsive/content 10% each, and AI slop/motion/performance 5% each.
AI Slop also receives its own headline grade and a short verdict. Keep actual reasons with the scores.
Write Quick Wins with 3–5 real high-impact fixes taking under 30 minutes each; if fewer exist,
say so rather than inventing findings, then persist the six-field pre-fix baseline.
For Regression, compare against the already read
old baseline before replacing the fixed baseline path; describe changed categories and actual
new/resolved issues rather than matching finding IDs across reports.

### Independent Frontend Source Check

Immediately after the Phase 6 browser baseline and before triage, run a read-only check of
relevant frontend source. This check cannot replace Browser evidence or the final report.
Supply the actual pages, baseline observations, applicable design constraints and exact source
paths to both calls; no Plan is required. Codex checks spacing systems, typography, color tokens,
responsive rules, accessibility, motion and whether cards serve a real interaction. The Claude
subagent independently checks cross-file spacing, color, breakpoints and accessibility consistency,
without reading Codex's conclusions. Both return concrete issue, impact, severity, correction and
file:line. Do not send either call to audit the Plan or repeat the running-page browser audit.

Include these criteria in both complete inputs. First classify marketing/landing, app UI or
hybrid, then apply its relevant design rules and answer all seven litmus checks:
1. Is the application, service, or screen purpose immediately recognizable?
2. Is there one strong visual anchor?
3. Can the page be understood by scanning headlines alone?
4. Does each section have one job?
5. Is every card necessary?
6. Does motion improve hierarchy or atmosphere?
7. Would the design still feel premium with all decorative shadows removed?
Check seven hard rejections separately: a generic SaaS card-grid first screen; beautiful imagery with weak identity; a strong headline without a clear action; busy imagery behind text; sections repeating the same mood or promotional claim; a carousel without a narrative purpose; app UI that stacks cards instead of providing a layout. Answer from actual source and baseline evidence;
mark what cannot be established rather than guessing from source alone.

Check availability with `command -v codex` first. When Codex is unavailable, report the reason,
dispatch neither call, record source `unavailable` below, and continue the primary audit.

When available, dispatch Codex through Bash and the Claude subagent through the Agent tool
simultaneously. Prepare both complete inputs before dispatch. In one assistant turn, submit the
Agent call first with `run_in_background:true`, then the Codex Bash call with
`run_in_background:false`. Both use the current repository root and read-only access. Assign the
fully serialized Codex input to `DESIGN_CHECK_PROMPT`, and set the Bash tool timeout to `300000ms`.

```bash
_REPO_ROOT=$(git rev-parse --show-toplevel) || exit $?
DESIGN_ANSWER=$(codex exec "$DESIGN_CHECK_PROMPT" -C "$_REPO_ROOT" -s read-only \
  -c 'model_reasoning_effort="high"' -c 'web_search="cached"' < /dev/null) || exit $?
if [[ "$DESIGN_ANSWER" =~ [^[:space:]] ]]; then
  printf 'CODEX SAYS:\n'
  printf '%s\n' "$DESIGN_ANSWER" | sed 's/^/> /'
fi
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

For each authorized fix, preserve before evidence and reproduction steps, locate its smallest
source owner, and use a target mockup through the existing Codex image backend only when
nontrivial hierarchy/layout/spacing calls for one. A target image does not prove a fix. Make
the smallest source change; if authorized, commit only this finding's files using
`style(design): FINDING-NNN — <description>`. Reload and retest the same state/viewport; capture
actual after evidence and neighboring regressions. Classify verified, best-effort, or reverted,
with unresolved work deferred. Revert only the current issue's commit with authorization when
it regresses. JS behavior changes need a targeted regression test and, when authorized, separate
`test(design): regression test for FINDING-NNN`; CSS-only changes do not force one.

Every five fixes or after a revert, calculate risk: +15% per revert, +0% per CSS-only file,
+5% per JSX/TSX/component file, +1% per fix after ten, +20% for unrelated files. Above 20%,
stop and ask; stop after 30 fixes. In the final audit, revisit every affected page. Save and Read
all new final-audit screenshots under the current report's `screenshots/` directory, using an
unused report/page/state filename rather than a temporary scratch directory. Compare actual
after screenshots with any generated target using available real comparison capability,
record pass/fail or unverified with reasons, and compute final scores from real observations.
Warn if either score worsens; never rewrite the Phase 6 baseline to hide it.
