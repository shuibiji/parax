// Tier: gate · Cost: free · Method: pure policy checks and isolated Git repositories
/**
 * @fileoverview 分支策略必须保护项目基线并尊重明确命名规则
 */
import {describe, expect, test} from "bun:test";

import {
    branchMatchesPattern,
    isProtectedBranch,
    suggestBranchName,
    validateBranchName,
} from "../lib/branch-policy.ts";

describe("protected branch policy", () => {
    test("protects the detected base and configured wildcard patterns", () => {
        expect(isProtectedBranch("main", "main", [])).toBe(true);
        expect(isProtectedBranch(
            "release/2.0",
            "main",
            ["develop", "release/*"],
        )).toBe(true);
        expect(isProtectedBranch(
            "feat/demo",
            "main",
            ["develop", "release/*"],
        )).toBe(false);
    });

    test("matches only complete branch patterns", () => {
        expect(branchMatchesPattern("release/2.0", "release/*")).toBe(true);
        expect(branchMatchesPattern("release-candidate", "release/*")).toBe(false);
        expect(branchMatchesPattern("develop", "develop")).toBe(true);
    });
});

describe("branch name suggestions", () => {
    test("uses conventional typed names by default", () => {
        expect(suggestBranchName({
            type: "feat",
            slug: "routing scope",
        })).toBe("feat/routing-scope");
        expect(suggestBranchName({
            type: "fix",
            slug: "login timeout",
            ticket: "PROJ-42",
        })).toBe("fix/PROJ-42-login-timeout");
    });

    test("uses an explicit project template without adding a prefix", () => {
        expect(suggestBranchName({
            type: "feat",
            slug: "routing scope",
            ticket: "PROJ-42",
            pattern: "{ticket}-{slug}",
        })).toBe("PROJ-42-routing-scope");
    });

    test("validates exact user names and rejects invalid references", () => {
        expect(validateBranchName("team/routing-scope")).toEqual({valid: true});
        expect(validateBranchName("bad name").valid).toBe(false);
        expect(validateBranchName("main..next").valid).toBe(false);
    });
});
