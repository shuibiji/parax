/**
 * @fileoverview 验证动态构建函数的覆盖登记和零欠账棘轮
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {
    checkResolverRegistry,
    discoverResolvers,
    resolversWithoutGuards,
} from "./helpers/resolver-coverage-checks.ts";
import {RESOLVER_COVERAGE} from "./helpers/resolver-coverage-registry.ts";

const ROOT = join(import.meta.dir, "..");

// 动态构建函数覆盖欠账只允许减少
const MAX_UNGUARDED = 0;

describe("resolver coverage registry", () => {
    test("reconciles the registry with disk in both directions", () => {
        const failures = checkResolverRegistry(ROOT);
        expect(
            failures,
            `Registry reconciliation failed with ${failures.length} errors:\n  ${failures.join("\n  ")}`,
        ).toEqual([]);
    });

    test("contains exactly one entry for every resolver on disk", () => {
        expect(RESOLVER_COVERAGE.length, "Registry size differs from resolver inventory")
            .toBe(discoverResolvers(ROOT).length);
    });
});

describe("unguarded resolver ratchet", () => {
    test("does not exceed the unguarded resolver limit", () => {
        const unguarded = resolversWithoutGuards();
        expect(
            unguarded.length,
            `${unguarded.length} unguarded resolvers exceed limit ${MAX_UNGUARDED}. ` +
            `New resolvers require a guard. Current list:\n  ${unguarded.join("\n  ")}`,
        ).toBeLessThanOrEqual(MAX_UNGUARDED);
    });

    test("keeps the limit equal to the actual debt", () => {
        const count = resolversWithoutGuards().length;
        expect(
            MAX_UNGUARDED,
            `Actual unguarded count is ${count}, but MAX_UNGUARDED is ${MAX_UNGUARDED}`,
        ).toBe(count);
    });
});

describe("unguarded resolver debt descriptions", () => {
    test("requires a substantive todo for every unguarded resolver", () => {
        const invalid = RESOLVER_COVERAGE
            .filter((record) => record.guards.length === 0)
            .filter((record) => (record.todo ?? "").trim().length < 15)
            .map((record) => record.file);
        expect(
            invalid,
            `These unguarded entries lack a substantive todo:\n  ${invalid.join("\n  ")}`,
        ).toEqual([]);
    });
});
