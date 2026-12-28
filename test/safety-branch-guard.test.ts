/**
 * @fileoverview 验证默认保护分支和项目感知的分支建议
 */
import {describe, expect, test} from "bun:test";

import {
    DEFAULT_PROTECTED_BRANCHES,
    protectionStatus,
    suggestBranchName,
    suggestSmartBranchName,
    validateBranchName,
} from "../lib/safety/branch-guard.ts";

describe("protected branch guard", () => {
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
            expect(protectionStatus(
                branch,
                "trunk",
                DEFAULT_PROTECTED_BRANCHES,
            )).toBe(true);
        }
        expect(protectionStatus("trunk", "trunk", DEFAULT_PROTECTED_BRANCHES))
            .toBe(true);
        expect(protectionStatus(
            "release/2.0",
            "trunk",
            [...DEFAULT_PROTECTED_BRANCHES, "release/*"],
        )).toBe(true);
    });

    test("does not protect descendants of an exact protected name", () => {
        expect(protectionStatus("test/fixture", "main", DEFAULT_PROTECTED_BRANCHES))
            .toBe(false);
        expect(protectionStatus("developer/tools", "main", DEFAULT_PROTECTED_BRANCHES))
            .toBe(false);
    });

    test("matches only complete branch patterns", () => {
        expect(protectionStatus("release/2.0", "main", ["release/*"])).toBe(true);
        expect(protectionStatus("release-candidate", "main", ["release/*"])).toBe(false);
        expect(protectionStatus("release-candidate", null, ["release/*"])).toBeNull();
        expect(protectionStatus("develop", "main", ["develop"])).toBe(true);
    });
});

describe("branch name suggestions", () => {
    test("uses conventional typed names as the smart fallback", () => {
        expect(suggestSmartBranchName({
            observedBranches: [],
            type: "feat",
            slug: "checkout flow",
        }).name).toBe("feat/checkout-flow");
        expect(suggestSmartBranchName({
            observedBranches: [],
            type: "fix",
            slug: "login timeout",
            ticket: "PROJ-42",
        }).name).toBe("fix/PROJ-42-login-timeout");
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

    test.each([
        ["{ticket}-{slug}", "checkout-flow"],
        ["{ticket}/{slug}", "checkout-flow"],
        ["{ticket}/{ticket}-{slug}", "checkout-flow"],
        ["{type}/{ticket}-{slug}", "feat/checkout-flow"],
        ["{type}-{ticket}/{slug}", "feat/checkout-flow"],
    ])("omits the separators of a missing ticket in %s", (pattern, expected) => {
        expect(suggestBranchName({type: "feat", slug: "checkout flow", pattern})).toBe(expected);
    });

    test("counts the same local and remote branch only once", () => {
        expect(suggestSmartBranchName({
            type: "feat",
            slug: "checkout flow",
            observedBranches: ["feature/login", "feature/login"],
        })).toEqual({name: "feat/checkout-flow", pattern: "{type}/{slug}", source: "fallback"});
    });

    test("validates exact user names and rejects invalid references", () => {
        expect(validateBranchName("team/checkout-flow")).toEqual({valid: true});
        expect(validateBranchName("bad name").valid).toBe(false);
        expect(validateBranchName("main..next").valid).toBe(false);
    });
});
