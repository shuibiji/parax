/**
 * @fileoverview 验证真实模型测试文件的命名、套件闸门和导入边界
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {basename, join} from "node:path";
import {
    directE2EDescribeCalls,
    scanDirectE2EDescribes,
    skillE2EModuleImports,
    skillE2ETestFiles,
} from "./helpers/e2e-file-boundary.ts";

const TEST_DIRECTORY = import.meta.dir;

describe("real-model test file boundary", () => {
    test("the AST check rejects unguarded suites and permits skipped or aliased suites", () => {
        const forbidden = directE2EDescribeCalls([
            'describe("plain", () => {});',
            'describe.only("focused", () => {});',
            'describe["only"]("computed", () => {});',
            'const text = "describe(ignored)";',
        ].join("\n"), "forbidden.ts");
        expect(forbidden.map((item) => item.expression)).toEqual([
            "describe(...)",
            "describe.only(...)",
            'describe["only"](...)',
        ]);
        expect(forbidden.map((item) => item.line)).toEqual([1, 2, 3]);

        expect(directE2EDescribeCalls([
            "const describeE2E = enabled ? describe : describe.skip;",
            'describeE2E("guarded", () => {});',
            'describe.skip("explicitly skipped", () => {});',
            "// describe(ignored)",
        ].join("\n"), "allowed.ts")).toEqual([]);
    });

    test("every real-model test file is scanned and has no direct describe call", () => {
        const expected = [
            ...new Bun.Glob("skill-e2e-*.test.ts").scanSync({
                cwd: TEST_DIRECTORY,
            }),
        ].sort();
        const scanned = skillE2ETestFiles(TEST_DIRECTORY);
        expect(scanned.length).toBeGreaterThan(0);
        expect(scanned).toEqual(expected);
        expect(scanDirectE2EDescribes(TEST_DIRECTORY)).toEqual([]);
    });

    test("ordinary test modules do not load real-model test modules", () => {
        const files = [
            ...new Bun.Glob("**/*.ts").scanSync({cwd: TEST_DIRECTORY}),
        ].filter((name) => !basename(name).startsWith("skill-e2e-"));
        const violations = files.flatMap((name) =>
            skillE2EModuleImports(
                readFileSync(join(TEST_DIRECTORY, name), "utf8"),
                name,
            )
        );
        expect(violations).toEqual([]);
    });

    test("the import check recognizes static, dynamic, and require forms", () => {
        const source = [
            'import "./skill-e2e-static.test.ts";',
            'export {x} from "./skill-e2e-export.test.ts";',
            'await import("./skill-e2e-dynamic.test.ts");',
            'require("./skill-e2e-required.test.ts");',
            'import "./ordinary.test.ts";',
            'const text = "import ./skill-e2e-string.test.ts";',
        ].join("\n");
        expect(skillE2EModuleImports(source, "imports.ts").map(
            (item) => item.expression,
        )).toEqual([
            "./skill-e2e-static.test.ts",
            "./skill-e2e-export.test.ts",
            "./skill-e2e-dynamic.test.ts",
            "./skill-e2e-required.test.ts",
        ]);
    });
});
