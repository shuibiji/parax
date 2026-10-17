/**
 * @fileoverview 验证方向产物语义示例、宿主复核和归档确认
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
const ctx: BuildContext = {skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};
import {genPlanDirection} from "../scripts/resolvers/gen-plan-direction.ts";
import {parsePlanDirectionInput} from "../bin/parax-plan-direction.ts";

describe("gen-plan-direction", () => {

    test("generated semantic example passes the production parser", () => {
        const output = genPlanDirection(ctx);
        const sample = output.match(/```json\n(\{\n[\s\S]*?)\n```/)?.[1];
        expect(sample).toBeDefined();
        const parsed = parsePlanDirectionInput(JSON.parse(sample!));
        expect(parsed.mode).toBe("SCOPE_EXPANSION");
        expect(parsed.scopeDecisions[0]?.decision).toBe("ACCEPTED");
    });
    test("keeps archive approval and bounded review", () => {
        const output = genPlanDirection(ctx);
        expect(output).toContain("only after the user explicitly");
        expect(output).toContain("Never archive automatically");
        expect(output).toContain("at most three review rounds");
        expect(output).toContain("two consecutive rounds");
        expect(output).toContain("write plan-review");
        expect(output).toContain("does not affect Plan Direction");
        expect(output).toContain("report saving as unconfirmed and do not automatically");
        expect(output).toContain("append the input again");
        expect(output).toContain("This interface has no public metrics reader");
    });
    test("Codex never substitutes a local self-review or statistics", () => {
        const output = genPlanDirection({...ctx, hostName: "codex"});
        expect(output).toContain("Spec Review unavailable on the Codex host");
        expect(output).not.toContain("parax-spec-review.ts write");
        expect(output).toContain("without a Spec Review metrics record");
    });
});
