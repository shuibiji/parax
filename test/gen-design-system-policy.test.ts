/**
 * @fileoverview 验证设计系统模式、严格读取和最终发布确认
 */
import {describe, expect, test} from "bun:test";
import {genDesignSystemPolicy} from "../scripts/resolvers/gen-design-system-policy.ts";

describe("gen-design-system-policy", () => {

    test.each([undefined, "", "unknown", "constructor", "__proto__"])("rejects mode %s", (mode) => {
        expect(() => genDesignSystemPolicy(mode)).toThrow("DESIGN_SYSTEM_POLICY requires");
    });
    test.each(["consultation", "consumer", "review", "html"])("%s uses strict readers", (mode) => {
        const output = genDesignSystemPolicy(mode);
        expect(output).toContain('status:"missing"');
        expect(output).toContain('status:"canonical"');
        expect(output).toContain("Do not read root `DESIGN.md` directly");
        expect(output).toContain("PLAN_SNAPSHOT.proposedDesign");
    });
    test("consumer never offers a writer", () => {
        const output = genDesignSystemPolicy("consumer");
        expect(output).toContain("Do not create or overwrite");
        expect(output).not.toContain("system write");
    });
    test("HTML only offers to create a missing root system", () => {
        expect(genDesignSystemPolicy("html")).toContain("only when root DESIGN.md is absent");
        expect(genDesignSystemPolicy("review")).toContain("complete diff");
    });
    test("consultation confirms the entire document before preparing a Plan revision", () => {
        const output = genDesignSystemPolicy("consultation");
        expect(output).toContain("Obtain one final document confirmation before creating a Plan revision");
        expect(output).toContain("DESIGN_APPROVAL_RUN_DIR");
        expect(output).toContain("DESIGN_SYSTEM_TEXT_APPROVED=true");
        expect(output).toContain("Plan output leaves root DESIGN.md unchanged");
    });
});
