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
1. Is the application or task clear in the first viewport?
2. Is there one strong visual anchor?
3. Can someone understand the page by scanning headings?
4. Does each section have one job?
5. Does every card serve an interaction or necessary grouping?
6. Does motion improve hierarchy or atmosphere?
7. Would the design still feel premium with all decorative shadows removed?
Check seven hard rejections separately: generic first-screen card grid; attractive imagery
without a clear identity; strong headline without an action; busy text-background image;
sections repeating the same generic claim; carousel without a narrative purpose; cards
substituting for an application layout. Answer from actual source and baseline evidence;
mark what cannot be established rather than guessing from source alone.

Check `command -v codex` first. When Codex is unavailable, report the reason, dispatch neither call,
record source `unavailable` below, and continue the primary audit. When it is available, prepare both
complete inputs, dispatch the Claude subagent through the Agent tool with `run_in_background:true`
and read-only access in the project root, then run Codex through Bash with
`run_in_background:false` in the same assistant turn so the calls overlap.
The Codex input must name the exact source paths and actual
baseline context; set `DESIGN_CHECK_PROMPT` to that complete input before this command:

```bash
TMPERR_DESIGN=$(mktemp "${TMPDIR:-/tmp}/parax-design-check.XXXXXXXX")
_REPO_ROOT=$(git rev-parse --show-toplevel) || exit $?
codex exec "$DESIGN_CHECK_PROMPT" -C "$_REPO_ROOT" -s read-only   -c 'model_reasoning_effort="high"' -c 'web_search="cached"' < /dev/null 2>"$TMPERR_DESIGN"
```

Use a 300000ms Bash timeout; inspect the exit status, actual stdout and stderr, then remove
`TMPERR_DESIGN`. Preserve the existing authentication boundary and never pass credentials.
Wait for the Agent's actual completion notification, not its launch receipt. A dispatched Codex
that fails authentication, times out or returns empty output is unavailable, not clean: keep a
usable Claude subagent result and mark it as a single voice. If neither dispatched call yields a
usable result, report both failures and continue the primary audit. Wait for both dispatched
calls to finish before synthesis.

Present usable results under `[codex]` and `[subagent]`. Tag agreement `[cross-model]`;
show genuine disagreements without treating either as proven. Fill this scorecard from actual
outputs, using CONFIRMED for agreement, DISAGREE for different judgments and NOT SPEC'D when
evidence is missing. A missing voice is not consensus or a pass:

```text
INDEPENDENT FRONTEND SOURCE CHECK
Check                                      Claude  Codex  Consensus
Application or task clear on first screen     —       —      —
One strong visual anchor                      —       —      —
Scannable by headings                         —       —      —
Each section has one job                      —       —      —
Cards necessary                               —       —      —
Motion improves hierarchy or atmosphere       —       —      —
Feels premium without decorative shadows      —       —      —
Hard rejections triggered                     —       —      —
```

Check cited source and relevant browser evidence before merging a source issue into triage;
an unverified source opinion is not a screenshot finding. This Phase 6 handoff runs before
triage, not after publication.

Choose `clean` or `issues_found` from actual usable outputs and the corresponding
`codex+subagent`, `codex-only`, `subagent-only` or `unavailable` source.
Only after both results finish, record exactly one independent-check row through the shared
TypeScript writer. Use the no-Plan command for standalone review:

```bash
printf '%s' '{"designOutsideVoices":{"status":"<clean|issues_found>","source":"<source>"}}' |
  bun ${PARAX_ROOT}/bin/parax-review-log.ts write-design-outside-voices || exit $?
bun ${PARAX_ROOT}/bin/parax-review-log.ts read || exit $?
```

Only if an exact formal Plan was read, pass its path instead:

```bash
printf '%s' '{"designOutsideVoices":{"status":"<clean|issues_found>","source":"<source>"}}' |
  bun ${PARAX_ROOT}/bin/parax-review-log.ts write-design-outside-voices "$PLAN_FILE" || exit $?
bun ${PARAX_ROOT}/bin/parax-review-log.ts read || exit $?
```

TypeScript obtains the actual timestamp and commit and strictly reads the result back. If the
write succeeded but readback failed, finish only the reader, not another append. This row is
independent-check evidence, not a complete Design Review result or a Dashboard gate.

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
