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

    test("stops instead of claiming a failed write was saved", () => {
        expect(OUTPUT).toContain("A non-zero exit means no record was written: report the exact validation or ledger error and STOP");
    });

    test("records only learnings above the five-minute bar", () => {
        expect(OUTPUT).toContain("would this have saved 5+ minutes if a future session\nhad known it?");
    });
});
