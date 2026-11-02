/**
 * @fileoverview 用单点变异验证生成器覆盖校验会报告对应缺口
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {checkResolverRegistry} from "./helpers/resolver-coverage-checks.ts";
import {RESOLVER_COVERAGE, type ResolverCoverage} from "./helpers/resolver-coverage-registry.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 复制真实登记表并应用一个局部变异
 * @param fn 修改复制后登记表的函数
 * @returns 完成变异的登记表
 */
function mutate(fn: (rows: ResolverCoverage[]) => void): ResolverCoverage[] {
    const rows = RESOLVER_COVERAGE.map((row) => ({
        ...row,
        exports: [...row.exports],
        guards: [...row.guards],
    }));
    fn(rows);
    return rows;
}

describe("resolver coverage validator mutations", () => {
    test("accepts the production registry before applying mutations", () => {
        expect(checkResolverRegistry(ROOT), "Production registry is not clean").toEqual([]);
    });

    test("reports an unregistered generator", () => {
        const rows = mutate((entries) => {
            entries.shift();
        });
        const failures = checkResolverRegistry(ROOT, rows);
        expect(
            failures.some((message) => message.includes("not registered")),
            failures.join("\n"),
        ).toBe(true);
    });

    test("reports a registry entry without a source file", () => {
        const rows = mutate((entries) => {
            entries.push({
                file: "scripts/resolvers/gen-does-not-exist.ts",
                exports: [],
                guards: [],
                todo: "x".repeat(20),
                upstream: "unknown",
            });
        });
        const failures = checkResolverRegistry(ROOT, rows);
        expect(
            failures.some((message) => message.includes("missing from disk")),
            failures.join("\n"),
        ).toBe(true);
    });

    test("reports exports that differ from the source file", () => {
        const rows = mutate((entries) => {
            entries[0]!.exports = ["genSomethingElse"];
        });
        const failures = checkResolverRegistry(ROOT, rows);
        expect(
            failures.some((message) => message.includes("registered exports")),
            failures.join("\n"),
        ).toBe(true);
    });

    test("reports a missing guard file", () => {
        const rows = mutate((entries) => {
            const entry = entries.find((candidate) => candidate.guards.length > 0)!;
            entry.guards = ["test/this-file-does-not-exist.test.ts"];
        });
        const failures = checkResolverRegistry(ROOT, rows);
        expect(
            failures.some((message) => message.includes("registered guard file is missing")),
            failures.join("\n"),
        ).toBe(true);
    });

    test("reports a guard that does not reference the generator", () => {
        const rows = mutate((entries) => {
            const entry = entries.find((candidate) => candidate.guards.length > 0)!;
            entry.guards = ["test/helpers/resolver-coverage-checks.ts"];
        });
        const failures = checkResolverRegistry(ROOT, rows);
        expect(
            failures.some((message) => message.includes("references none of")),
            failures.join("\n"),
        ).toBe(true);
    });

    test("reports a via assembler that does not use the generator", () => {
        const rows = mutate((entries) => {
            const entry = entries.find((candidate) => candidate.via)!;
            entry.via = "scripts/resolvers/gen-review-scope-drift.ts";
        });
        const failures = checkResolverRegistry(ROOT, rows);
        expect(
            failures.some((message) => message.includes("via assembler")),
            failures.join("\n"),
        ).toBe(true);
    });

    test("reports a guard that does not exercise its via path", () => {
        const rows = mutate((entries) => {
            const entry = entries.find((candidate) => candidate.via)!;
            entry.guards = ["test/scope-drift-contract.test.ts"];
        });
        const failures = checkResolverRegistry(ROOT, rows);
        expect(
            failures.some((message) => message.includes("via exports")),
            failures.join("\n"),
        ).toBe(true);
    });

    test("reports a via assembler without a source file", () => {
        const rows = mutate((entries) => {
            const entry = entries.find((candidate) => candidate.via)!;
            entry.via = "scripts/resolvers/gen-nope.ts";
        });
        const failures = checkResolverRegistry(ROOT, rows);
        expect(
            failures.some((message) => message.includes("via assembler")),
            failures.join("\n"),
        ).toBe(true);
    });

    test("reports an unguarded entry without a todo reason", () => {
        const rows = mutate((entries) => {
            const entry = entries.find((candidate) => candidate.guards.length > 0)!;
            entry.guards = [];
            entry.todo = "   ";
        });
        const failures = checkResolverRegistry(ROOT, rows);
        expect(
            failures.some((message) => message.includes("no guard and no concrete todo")),
            failures.join("\n"),
        ).toBe(true);
    });
});
