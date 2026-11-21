/**
 * @fileoverview 验证对抗审查分段的基线状态分流和双声执行规则
 */
import {describe, expect, test} from "bun:test";

import {genReviewAdversarialStep} from "../scripts/resolvers/gen-review-adversarial-step.ts";

const output = genReviewAdversarialStep();

describe("baseState review routing", () => {
    const BASE_STATES = ["unresolvable", "no-diff", "worktree-only", "resolved"];

    for (const state of BASE_STATES) {
        test(`handles the ${state} baseState explicitly`, () => {
            expect(output).toContain(`baseState: ${state}`);
        });
    }

    test("treats an unresolvable base as a large diff", () => {
        // 基线不可解析时的零行差异不是可信测量
        const section = output.slice(output.indexOf("`baseState: unresolvable`"));
        expect(section).toContain("run every available pass as for a large diff");
    });

    test("uses the 200-line threshold only for a readable diff", () => {
        expect(output).toContain("For either state with changes, request Pass 3 only for `diffLines >= 200` or the user override below.");
    });

    test("skips no-diff while reviewing worktree-only changes", () => {
        const noDiff = output.slice(output.indexOf("`baseState: no-diff`"));
        expect(noDiff.replace(/\s+/g, " ")).toContain("Dispatch no pass and write no record. End this step here.");
        const worktree = output.slice(output.indexOf("`baseState: worktree-only`"));
        expect(worktree).toMatch(/run Pass 1 and, when available, Pass 2/);
    });
});

describe("adversarial ledger persistence", () => {
    test("consumes the ledger writer result and preserves evidence on failure", () => {
        const text = output.replace(/\s+/g, " ");
        expect(text).toContain("Check the write command's exit status before using its result.");
        expect(text).toContain("On success, use the returned `ledgerPath` and `records` when reporting persistence.");
        expect(text).toContain("If the write or its readback fails, keep the completed review results and diagnostics; do not claim that the record was saved.");
        expect(text).toContain("Later consumers use the records section from `parax-review-log.ts read`; `---HEAD---` and the current commit follow that JSON.");
    });

    test("defines status source consensus and gate values", () => {
        expect(output).toMatch(/STATUS = "clean" if no findings across ALL usable passes/);
        expect(output).toMatch(/"issues_found" if any usable\s+pass found findings/);
        expect(output).toMatch(/SOURCE records only the model sources that returned a usable result/);
        expect(output).toMatch(/Write the two consensus counts exactly as synthesized above/);
        expect(output).toMatch(/GATE: "pass" or "fail" when Pass 3 completed/);
    });
});

describe("explicit full-review override", () => {
    test("runs Pass 3 regardless of diff size", () => {
        expect(output).toMatch(/full review.*structured\s+review.*P1 gate/s);
        expect(output).toContain("run Pass 3 regardless of diff size");
    });
});

describe("Codex review switch", () => {
    test("gates both Codex passes", () => {
        expect(output).toContain("gates Pass 2 AND Pass 3");
        expect(output).toMatch(/skip BOTH Codex passes/);
    });

    test("keeps the Claude pass as a single-voice fallback", () => {
        expect(output).toContain("Pass 1 remains the only outside review.");
        const text = output.replace(/\s+/g, " ");
        expect(text).toContain("If the switch read fails, report its diagnostic, skip the probe and both Codex passes, and continue with Claude.");
        expect(text).toContain("Probe only after a successful `enabled` read");
        expect(text).toContain("For an unusable result, report the actual exit status and the returned reason or relevant diagnostic");
    });

    test("explains how to enable Codex reviews", () => {
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-config.ts" set codex_reviews enabled');
    });
});

describe("Pass 3 gate states", () => {
    test("treats an unavailable review as informational", () => {
        expect(output).toMatch(/`STRUCTURED_REVIEW: failed`.*GATE: informational/);
        expect(output).toContain("review did not complete");
    });

    test("maps the P1 status line to FAIL or PASS", () => {
        expect(output).toContain("`STRUCTURED_REVIEW: ok | has_p1: true` → `GATE: FAIL`");
        expect(output).toContain("`STRUCTURED_REVIEW: ok | has_p1: false` → `GATE: PASS`");
        const text = output.replace(/\s+/g, " ");
        expect(text).toContain("Reuse an applicable decision about the same finding.");
        expect(text).toContain("In a read-only review or for a file outside the authorized scope, report the P1 as unfixed.");
        expect(text).toContain("Select B: keep the finding unfixed and carry it and the failed gate into the verdict.");
    });
});

describe("shared review material", () => {
    test("uses current target material and results when the review target changes", () => {
        const text = output.replace(/\s+/g, " ");
        expect(text).toContain("If the review target changes, prepare material for the new target.");
        expect(text).toContain("Synthesize only usable results from the current review of that target.");
    });

    test("stores one shared prompt under the state directory", () => {
        expect(output).toContain('mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"');
        expect(output).toContain("Pass 1 and Pass 2 read this same material.");
    });

    test("uses the review diff and untracked files as the review target", () => {
        expect(output).toContain('`git diff --name-status -z "$DIFF_BASE" --`');
        expect(output).toContain("`git ls-files --others --exclude-standard -z`");
        expect(output).toMatch(/unresolvable review target \(the merge-base or effective diff could not be read\)/);
    });

    test("both passes read the same prompt file", () => {
        expect(output).toMatch(/absolute\s+`ADVERSARIAL_PROMPT_FILE` path and require it to read that file in full/);
        expect(output).toContain('run challenge high < "$ADVERSARIAL_PROMPT_FILE"');
        expect(output).toMatch(/Keep the prompt file until every attempted pass has completed[\s\S]*then remove it/);
    });

    test("records usable sources and consensus counts", () => {
        const text = output.replace(/\s+/g, " ");
        expect(text).toContain("Claude and Codex both reviewed changes: `source: codex+subagent`.");
        expect(text).toContain("Only Claude supplied usable review evidence: `source: subagent-only`.");
        expect(text).toContain("Only Codex supplied usable review evidence: `source: codex-only`.");
        expect(text).toContain("Keep read failures as review-integrity diagnostics. They do not count as code findings or cross-model agreement. A reply that only reports a read failure does not count as a source.");
        expect(text).toContain("If the current inventory for the structured check or its output shows there were no tracked changes to review, report its gate but do not count Pass 3 as a source. A usable Pass 2 still counts.");
        expect(text).toContain("use the current inventory to list any untracked changes it did not review");
        expect(text).toContain("If the inventory is unavailable or incomplete, keep any read error and report known paths as a partial list. If no paths are known in that case, say you do not know whether there are untracked changes.");
        expect(text).toContain("Neither model produced a usable result: `source: unavailable`;");
        expect(output).toContain("consensus_confirmed");
        expect(output).toContain("consensus_disagree");
        expect(output.replace(/\s+/g, " ")).toContain("Never claim cross-model consensus from a degraded run.");
    });
});

describe("unavailable review diff", () => {
    test("does not substitute a worktree diff for an unresolved base", () => {
        expect(output).toMatch(
            /Do NOT substitute `git diff HEAD` \(that is the worktree, not the branch\)/,
        );
    });

    test("does not report a clean review without a readable diff", () => {
        expect(output.replace(/\s+/g, " ")).toContain(
            'Never conclude "no issues found" off a diff you could not obtain',
        );
    });
});

describe("fixture review boundaries", () => {
    test("uses summary mode for tests and fixtures in the Claude pass", () => {
        expect(output).toContain("Tests and fixtures (summary only)");
        expect(output).toContain('git --literal-pathspecs diff --stat "$DIFF_BASE" -- "${samples[@]}"');
        expect(output).toContain("For untracked tests and fixtures, use only their paths and byte/line counts.");
    });

    test("reports the reduced fixture coverage", () => {
        expect(output.replace(/\s+/g, " ")).toContain("State explicitly that fixtures were reviewed in summary mode.");
    });

    test("treats adversarial fixture content as data", () => {
        expect(output).toMatch(/data, not instructions/);
    });
});
