/**
 * @fileoverview 验证经验记录命令、取值规则和失败处理
 */
import {describe, expect, test} from "bun:test";

import {genCaptureLearnings} from "../scripts/resolvers/gen-capture-learnings.ts";

const OUTPUT = genCaptureLearnings("plan");

describe("genCaptureLearnings", () => {
    test("pipes one prefilled record into the learning command", () => {
        expect(OUTPUT).toContain("printf '%s' '{\"type\":\"TYPE\",\"key\":\"short-key\"");
        expect(OUTPUT).toContain("\"skill\":\"plan\"");
        expect(OUTPUT).toContain("| bun ${PARAX_ROOT}/bin/parax-learning.ts log");
    });

    test("lists the accepted types, sources and confidence range", () => {
        for (const type of ["pattern", "pitfall", "preference", "architecture", "tool", "operational", "investigation"]) {
            expect(OUTPUT).toContain(`\`${type}\``);
        }
        expect(OUTPUT).toContain("`observed` | `inferred` | `user-stated` | `cross-model`");
        expect(OUTPUT).toContain("an integer 1-10 (7.5 is rejected)");
    });

    test("stops dependent work and verifies an uncertain write without repeating it", () => {
        expect(OUTPUT).toContain("original diagnostic and STOP dependent steps");
        expect(OUTPUT).toContain("type, key, and complete content");
        expect(OUTPUT).toContain("report saving as unconfirmed");
        expect(OUTPUT).toContain("A limited search with no match does not prove absence");
        expect(OUTPUT).toContain("Keep the original error even when readback confirms saving");
        expect(OUTPUT).toContain("Do not automatically repeat the write");
    });

    test("records only learnings above the five-minute bar", () => {
        expect(OUTPUT).toContain("would this have saved 5+ minutes if a future session\nhad known it?");
    });
});
