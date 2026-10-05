/**
 * @fileoverview 验证测试失败的归属判断和三种处理
 */
import {describe, expect, test} from "bun:test";

import {genTestFailureTriage} from "../scripts/resolvers/gen-test-failure-triage.ts";
import {genTodosPolicy} from "../scripts/resolvers/gen-todos-policy.ts";

const OUTPUT = genTestFailureTriage();

describe("genTestFailureTriage", () => {
    test("treats an unresolved base as unknown and attributes everything to the branch", () => {
        expect(OUTPUT).toContain("`BASE_UNRESOLVED` means the branch's file list is **unknown**, NOT empty.");
        expect(OUTPUT).toContain("classify every failure as in-branch (T2)");
    });

    test("stops on in-branch failures and defaults ambiguous ones to the branch", () => {
        expect(OUTPUT).toContain("**STOP.** These are your failures.");
        expect(OUTPUT).toContain("**When ambiguous, default to in-branch.**");
    });

    test("offers three options for pre-existing failures", () => {
        expect(OUTPUT).toContain("- Options: A) Investigate and fix now (human ~2-4h / CC ~15min) —\n  B) Add as P0 TODO, fix after this branch lands — C) Skip — I know about\n  this, ship anyway.");
        expect(OUTPUT).toContain("- Recommendation: A (fix now while the context is fresh), Completeness: 9/10.");
    });

    test("commits a fix separately", () => {
        expect(OUTPUT).toContain("`git commit -m \"fix: pre-existing test failure in <test-file>\"`");
    });

    test("records a TODO through the failure-mode policy", () => {
        expect(OUTPUT).toContain(genTodosPolicy("failure"));
    });

    test("notes a skipped failure", () => {
        expect(OUTPUT).toContain("Note in output: \"Pre-existing test failure skipped: <test-name>\"");
    });
});
