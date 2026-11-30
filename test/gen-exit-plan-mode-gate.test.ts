/**
 * @fileoverview 验证退出计划模式前的自查在规划评审和通用版的差异
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";

import {genExitPlanModeGate} from "../scripts/resolvers/gen-exit-plan-mode-gate.ts";

describe("genExitPlanModeGate", () => {
    test("Case uses the generic writer with the shared planning report checks", () => {
        const output = genExitPlanModeGate("plan-case-review");
        expect(output).toContain("Confirm `parax-review-log.ts write` saved all records required for this run");
        expect(output).toContain('render-report "$PLAN_FILE"');
        expect(output).toContain("there is no\n   `## PARAX CASE REPORT` node");
        expect(output).not.toContain("before the optional CASE heading");
    });

    test("each planning review names its own ledger writer", () => {
        expect(genExitPlanModeGate("plan-eng-review")).toContain("Confirm `parax-review-log.ts write` saved all records required for this run");
        expect(genExitPlanModeGate("plan-review")).toContain("Confirm `parax-review-log.ts write-plan-review \"$PLAN_FILE\"` saved all records required for this run");
        expect(genExitPlanModeGate("plan-design-review")).toContain("Confirm `parax-review-log.ts write-plan-design-review \"$PLAN_FILE\"` saved all records required for this run");
    });

    test("planning reviews require the rendered report and its status line", () => {
        const output = genExitPlanModeGate("plan-review");
        expect(output.replace(/\s+/g, " ")).toContain("the exact unbolded `NO UNRESOLVED DECISIONS`, or a bullet of a final `**UNRESOLVED DECISIONS:**` block");
        expect(output).toContain("`parax-review-log.ts render-report \"$PLAN_FILE\"` succeeded");
        expect(output.replace(/\s+/g, " ")).toContain("Use the successful write result or the ledger step's confirmation that the complete write was saved. Do not repeat a confirmed write.");
        expect(output).toContain("`REVIEW_OUTPUT.dashboard` was displayed before `REVIEW_OUTPUT.reportPath` was published");
    });

    test("design review skips all six checks when no UI is in scope", () => {
        expect(genExitPlanModeGate("plan-design-review")).toContain("If the design review found no UI in scope, skip all six checks below. Publish and read back any confirmed changes to design references as the review requires.");
    });

    test("both versions skip every check without a selected Plan and block exit when an item fails", () => {
        expect(genExitPlanModeGate("codex")).toContain("the exact unbolded `NO UNRESOLVED DECISIONS`");
        for (const skill of ["plan-review", "codex"]) {
            const output = genExitPlanModeGate(skill).replace(/\s+/g, " ");
            expect(output).toContain("If no Plan is selected for this invocation, skip the checks below.");
            expect(output).toContain("Before leaving plan mode, check the results from this run. If a required item is missing or failed, finish only the missing work before exiting.");
        }
    });

    test("Autoplan uses the saved batch, separate Case record, same report and strict snapshot", () => {
        const output = genExitPlanModeGate("autoplan").replace(/\s+/g, " ");
        expect(output).toContain("VERDICT, MODE, and SCOPE lines.");
        expect(output).toContain('`parax-review-log.ts write-autoplan "$PLAN_FILE" "$AUTOPLAN_REVIEW_INPUT"`');
        expect(output).toContain('Use its returned `ledgerPath` and `records`. Separately confirm the Case `parax-review-log.ts write` for the `plan-case-review` record with `via:"autoplan"` and any applicable Case outside-voice record.');
        expect(output).toContain("Use the same `REVIEW_OUTPUT` returned by this run's `render-report \"$PLAN_FILE\" --review plan-eng-review`");
        expect(output).toContain("Confirm that its `dashboard` was displayed and its `reportPath` supplied the report published to this formal Plan.");
        expect(output).toContain("Use the strict snapshot after publication to check the report and its exact independent CASE link.");
        expect(output).toContain("Do not repeat a confirmed write, render a second report, or reread a snapshot you already have.");
        expect(output).not.toContain("succeeded at least once");
    });

    test("the codex version keeps its generic report and ledger checks", () => {
        const output = genExitPlanModeGate("codex").replace(/\s+/g, " ");
        expect(output).toContain("For this skill, the checks apply only to an authorized report published to the selected Plan. Skip them when this invocation calls for no Plan report. If a required publication failed or its outcome is still unknown, follow the report's recovery instructions and leave the dependent exit pending.");
        expect(output).toContain("In-body prose that mentions outside voice or Codex findings does not count.");
        expect(output).toContain("a Runs / Status / Findings table and a VERDICT line (CODEX / CROSS-MODEL absorbed when applicable)");
        expect(output).toContain("Confirm `parax-review-log.ts write` succeeded and `parax-review-log.ts read` succeeded at least once.");
        expect(output).toContain("A successfully validated empty array is the optional no-review state");
    });

    test("reuses the latest strict snapshot and keeps the fallback read arguments intact", () => {
        for (const skill of ["codex", "plan-review"]) {
            const gate = genExitPlanModeGate(skill).replace(/\s+/g, " ");
            expect(gate).toContain("Use the strict snapshot taken after the latest write to that Plan, normally `REPORT_PLAN_SNAPSHOT`.");
            expect(gate).toContain("If publication is uncertain, follow the report's recovery instructions first.");
            expect(gate).toContain("If publication is confirmed but you have no such snapshot, complete the strict readback with");
            expect(gate).toContain("exactly one `## PARAX REVIEW REPORT` section");
            expect(gate).toContain("`## PARAX REVIEW REPORT` is the final `## ` section");
        }
        const command = genExitPlanModeGate("codex").match(/`(bun [^`]+read-published "\$PLAN_FILE")`/)?.[1];
        expect(command).toBeDefined();
        const root = "/runtime with spaces";
        const plan = "/plans/selected plan.md";
        const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", `bun() {
    printf '%s\\n' "$@"
}
${command}`], {
            env: {...process.env, PARAX_ROOT: root, PLAN_FILE: plan},
            encoding: "utf8",
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout.trim().split("\n")).toEqual([
            `${root}/bin/parax-plan.ts`, "read-published", plan,
        ]);
    });

    test("a broken ledger blocks exit in both versions", () => {
        for (const skill of ["plan-review", "codex"]) {
            expect(genExitPlanModeGate(skill).replace(/\s+/g, " ")).toMatch(/A malformed, ambiguous, or unreadable [Ll]edger blocks exit; it is never equivalent to an empty history/);
        }
    });
});
