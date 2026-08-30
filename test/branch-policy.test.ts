/**
 * @fileoverview 验证默认保护分支和项目感知的分支建议
 */
import {describe, expect, test} from "bun:test";

import {
    branchMatchesPattern,
    DEFAULT_PROTECTED_BRANCHES,
    isProtectedBranch,
    suggestBranchName,
    suggestSmartBranchName,
    validateBranchName,
} from "../lib/branch-policy.ts";

describe("protected branch policy", () => {
    test("protects the exact defaults, detected base, and configured patterns", () => {
        expect(DEFAULT_PROTECTED_BRANCHES).toEqual([
            "main",
            "master",
            "develop",
            "developer",
            "uat",
            "test",
        ]);
        for (const branch of DEFAULT_PROTECTED_BRANCHES) {
            expect(isProtectedBranch(
                branch,
                "trunk",
                DEFAULT_PROTECTED_BRANCHES,
            )).toBe(true);
        }
        expect(isProtectedBranch("trunk", "trunk", DEFAULT_PROTECTED_BRANCHES))
            .toBe(true);
        expect(isProtectedBranch(
            "release/2.0",
            "trunk",
            [...DEFAULT_PROTECTED_BRANCHES, "release/*"],
        )).toBe(true);
    });

    test("does not protect descendants of an exact protected name", () => {
        expect(isProtectedBranch("test/fixture", "main", DEFAULT_PROTECTED_BRANCHES))
            .toBe(false);
        expect(isProtectedBranch("developer/tools", "main", DEFAULT_PROTECTED_BRANCHES))
            .toBe(false);
    });

    test("matches only complete branch patterns", () => {
        expect(branchMatchesPattern("release/2.0", "release/*")).toBe(true);
        expect(branchMatchesPattern("release-candidate", "release/*")).toBe(false);
        expect(branchMatchesPattern("develop", "develop")).toBe(true);
    });
});

describe("branch name suggestions", () => {
    test("uses conventional typed names as the smart fallback", () => {
        expect(suggestBranchName({
            type: "feat",
            slug: "checkout flow",
        })).toBe("feat/checkout-flow");
        expect(suggestBranchName({
            type: "fix",
            slug: "login timeout",
            ticket: "PROJ-42",
        })).toBe("fix/PROJ-42-login-timeout");
    });

    test("uses an explicit project template without adding a prefix", () => {
        expect(suggestBranchName({
            type: "feat",
            slug: "checkout flow",
            ticket: "PROJ-42",
            pattern: "{ticket}-{slug}",
        })).toBe("PROJ-42-checkout-flow");
    });

    test("infers a repeated project convention before using the fallback", () => {
        expect(suggestSmartBranchName({
            type: "feat",
            slug: "checkout flow",
            observedBranches: ["feature/login", "feature/checkout", "fix/session"],
        })).toEqual({
            name: "feature/checkout-flow",
            pattern: "feature/{slug}",
            source: "project",
        });
        expect(suggestSmartBranchName({
            type: "docs",
            slug: "routing guide",
            observedBranches: ["feat-login", "fix-session", "chore-release"],
        })).toEqual({
            name: "docs-routing-guide",
            pattern: "{type}-{slug}",
            source: "project",
        });
    });

    test("falls back when the observed branches do not establish a convention", () => {
        expect(suggestSmartBranchName({
            type: "feat",
            slug: "checkout flow",
            observedBranches: ["feature/login", "release/2.0", "main"],
        })).toEqual({
            name: "feat/checkout-flow",
            pattern: "{type}/{slug}",
            source: "fallback",
        });
    });

    test("infers a repeated project convention before using the fallback", () => {
        expect(suggestSmartBranchName({
            type: "feat",
            slug: "routing scope",
            observedBranches: ["feature/login", "feature/checkout", "fix/session"],
        })).toEqual({
            name: "feature/routing-scope",
            pattern: "feature/{slug}",
            source: "project",
        });
        expect(suggestSmartBranchName({
            type: "docs",
            slug: "routing guide",
            observedBranches: ["feat-login", "fix-session", "chore-release"],
        })).toEqual({
            name: "docs-routing-guide",
            pattern: "{type}-{slug}",
            source: "project",
        });
    });

    test("falls back when the observed branches do not establish a convention", () => {
        expect(suggestSmartBranchName({
            type: "feat",
            slug: "routing scope",
            observedBranches: ["feature/login", "release/2.0", "main"],
        })).toEqual({
            name: "feat/routing-scope",
            pattern: "{type}/{slug}",
            source: "fallback",
        });
    });

    test("validates exact user names and rejects invalid references", () => {
        expect(validateBranchName("team/checkout-flow")).toEqual({valid: true});
        expect(validateBranchName("bad name").valid).toBe(false);
        expect(validateBranchName("main..next").valid).toBe(false);
    });
});
