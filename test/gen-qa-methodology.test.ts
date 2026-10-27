/**
 * @fileoverview 验证 QA 三类规则的状态、执行权限和错误分支
 */
import {describe, expect, test} from "bun:test";
import {genQaMethodology, QA_METHODOLOGY_MODES} from "../scripts/resolvers/gen-qa-methodology.ts";

describe("gen-qa-methodology", () => {

    test.each([undefined, "", "unknown", "constructor"])("rejects mode %s", (mode) => {
        expect(() => genQaMethodology(mode)).toThrow("QA_METHODOLOGY requires");
    });
    test.each([...QA_METHODOLOGY_MODES])("renders %s independently", (mode) => {
        expect(genQaMethodology(mode)).toContain("parax-qa-run.ts");
    });
    test("baseline preserves real record states and safe executable boundaries", () => {
        const output = genQaMethodology("baseline");
        expect(output).toContain("browser | http | command | visual");
        expect(output).toContain("PASS | FAIL | UNVERIFIED | NOT_APPLICABLE");
        expect(output).toContain("Never run load or DoS tests");
        expect(output).toContain("never read run.json directly".replace("never", "Never"));
        expect(output).toContain("exit 2 is FAIL, and exit 3 is UNVERIFIED");
        const flat = output.replace(/\s+/g, " ");
        expect(flat).toContain("Mixed behavior requires every applicable boundary. One passing boundary never covers another.");
        expect(flat).toContain("A backend-only run records Browser and visual as NOT_APPLICABLE, starts no Browser or Chromium process, and creates no Browser or visual evidence.");
    });
    test("baseline requires the exact independent CASE and distinguishes absence from invalid input", () => {
        const output = genQaMethodology("baseline");
        expect(output).toContain("independent\nCASE path from that exact canonical Plan filename");
        expect(output).toContain("read the complete existing CASE even if the report is unfinished");
        expect(output).toContain("full approvedMockups collection, not a filtered subset");
        expect(output).toContain("Only absence of both the file and its reference means NOT_PROVIDED");
        expect(output).toContain("production reader cannot consume the required material");
        expect(output).toContain("never fall back to an embedded CASE");
    });
    test("recovery preserves authorized QA repairs without relaxing read-only owners", () => {
        const output = genQaMethodology("baseline");
        expect(output).toContain("Multiple recoverable candidates require exact selection");
        expect(output).toContain("repair decisions, execution evidence, actual Git diff, and commits");
        expect(output).toContain("then continue the same\nopen run");
        expect(output).toContain("Preserve source and checkout.start as initialization facts");
        expect(output).toContain("QA-only and Ship remain read-only");
        expect(output).toContain("changed commit or checkout requires a new read-only run");
        expect(output).toContain("interruption does not prove it remains open");
        expect(output).toContain("a read confirming it is open");
        const flat = output.replace(/\s+/g, " ");
        expect(flat).toContain("Changed requirements, Plan, independent CASE, Design, target, or selected scope require a new run; a finalized run is never resumed.");
        expect(flat).toContain("If initialization is confirmed and only report creation failed before any execution, complete that creation without initializing another run.");
    });
    test("baseline preserves initial failures through safe confirmation and separates tool retries", () => {
        const output = genQaMethodology("baseline");
        expect(output).toContain("repeat the failing behavior once under the same safe");
        expect(output).toContain("Do not replay successful prerequisite writes");
        expect(output).toContain("If it recurs, retain both results");
        expect(output).toContain("If it does not recur, retain both");
        expect(output).toContain("confirmation was not completed");
        expect(output).toContain("count the issue once");
        expect(output).toContain("a later PASS does not erase it");
        expect(output).toContain("Two actual business\nFAILs are reproduction evidence");
        expect(output).toContain("This confirmation grants no additional repair or Ship permissions");
        expect(output.replace(/\s+/g, " ")).toContain("Tool transport or startup failure may retry unchanged once. Address deterministic tool errors first; after two tool failures on the same external path, change paths or retain UNVERIFIED.");
    });
    test.each(["baseline", "ship"])("%s maintains one report and reads actual state after a save error", (mode) => {
        const output = genQaMethodology(mode);
        const runDir = mode === "ship" ? "$SHIP_QA_RUN_DIR" : "$QA_RUN_DIR";
        expect(output).toContain(`${runDir}/report.md`);
        expect(output).toContain("${PARAX_ROOT}/skills/qa/templates/qa-report-template.md");
        expect(output).toContain(`QA_REPORT="${runDir}/report.md"`);
        expect(output).toMatch(/read (?:the saved report|it) back/i);
        expect(output).toContain("Final Status");
        expect(output).toContain("all three");
        expect(output).toContain("Confirmed finalized");
        expect(output).toMatch(/[Cc]onfirmed open/);
        expect(output).toContain("unconfirmed");
        expect(output).not.toContain("exit leaves the run open");
        expect(output).not.toContain("QA_STAGED_REPORT");
    });
    test("repair starts from reproduced FAIL rather than uncertainty", () => {
        const output = genQaMethodology("repair");
        expect(output).toContain("Only an executable FAIL");
        expect(output).toContain("UNVERIFIED is not a reproduced defect");
        expect(output).toContain("RED regression");
        expect(output).toContain("Run GREEN");
        expect(output).toContain("never edits Plan or CASE");
        expect(output).toContain("Account for every related failed execution, including confirmation");
        expect(output).toContain("Do not repeat a confirmed saved annotation");
        expect(output).toContain("If uncertain, stop dependent steps");
        expect(output).toContain("Count the product issue once in the report");
        const flat = output.replace(/\s+/g, " ");
        expect(flat).toContain("Never supersede a deferred failure.");
        expect(flat).toContain("When the user explicitly defers a reproduced issue, use the shared Add or Skip flow");
        expect(flat).toContain("Only transport or startup failure gets one unchanged retry; deterministic tool failures are addressed before rerun, and the same external path is changed or retained UNVERIFIED after two tool failures.");
    });
    test("Ship keeps a fresh bounded read-only run and never promotes UNVERIFIED", () => {
        const output = genQaMethodology("ship");
        expect(output).toContain("Standalone Ship is NOT_APPLICABLE");
        expect(output).toContain("Pipeline Ship without CASE is also");
        expect(output).toContain("requires mutation is UNVERIFIED");
        expect(output).toContain("never becomes PASS");
        expect(output).toContain("retry only that missing consumer write");
    });
    test("Ship asks only on FAIL and carries UNVERIFIED into the ledger and PR", () => {
        const output = genQaMethodology("ship").replace(/\s+/g, " ");
        expect(output).toContain("FAIL shows the failures and their evidence, then uses AskUserQuestion");
        expect(output).toContain("A) Fix the failures before shipping (recommended for functional, security, or data-integrity failures)");
        expect(output).toContain("B) Ship anyway and state the known issues in the PR body");
        expect(output).toContain("UNVERIFIED asks no question: continue, write the unverified count into the Ship ledger and the count with each reason into the PR body.");
    });
});
