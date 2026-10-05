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
    });
    test("repair starts from reproduced FAIL rather than uncertainty", () => {
        const output = genQaMethodology("repair");
        expect(output).toContain("Only an executable FAIL");
        expect(output).toContain("UNVERIFIED is not a reproduced defect");
        expect(output).toContain("RED regression");
        expect(output).toContain("Run GREEN");
        expect(output).toContain("never edits Plan or CASE");
    });
    test("Ship keeps a fresh bounded read-only run and never promotes UNVERIFIED", () => {
        const output = genQaMethodology("ship");
        expect(output).toContain("Standalone Ship is NOT_APPLICABLE");
        expect(output).toContain("Pipeline Ship without CASE is also");
        expect(output).toContain("requires mutation is UNVERIFIED");
        expect(output).toContain("acceptance never converts it\nto PASS");
        expect(output).toContain("retry only that missing consumer write");
    });
});
