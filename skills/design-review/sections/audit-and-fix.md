<!-- AUTO-GENERATED from design-review/sections/audit-and-fix.md.tmpl — do not edit directly -->
## Confirmed issue and fix loop

Complete every in-scope dimension before editing so one early fix does not distort later baseline
evidence. Group duplicate symptoms under one root issue. A confirmed issue needs reproducible browser
evidence and a concrete violated requirement, Design rule, accessibility requirement, or interaction
contract.

In report-only mode, stop at findings and proposals.

In fix mode, handle one confirmed issue at a time:

1. preserve the before screenshot and exact reproduction steps;
2. trace the smallest source owner through codegraph and read its tests;
3. make only the issue's source/test change;
4. run the smallest relevant test, then the owning suite;
5. reload the same browser tab and reproduce the same CASE state and target viewport;
6. register an after screenshot, rerun the exact target comparison when the scenario carries one,
   and verify the issue is gone without neighboring regressions;
7. revert this issue's source change if tests, browser proof, or comparison evidence fail;
8. commit only this issue after mechanical proof, rendered proof, and any required comparison pass.

Do not commit screenshots, audit state, or temporary reports to the business repository unless that
repository already tracks such evidence and the user explicitly chose it. The Design audit remains in
project state.

For responsive defects, retest 375, 768, 1024, and 1440. For interaction defects, retest keyboard and
pointer paths plus loading/error states. For Console/network defects, clear buffers before the
reproduction and capture only the new evidence.

After each proven existing TODO fix, annotate the exact marker as fixed-pending-ship through the shared
TODO command. A partial or uncertain fix remains open and unannotated.
