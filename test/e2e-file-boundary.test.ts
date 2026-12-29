/**
 * @fileoverview 验证真实模型测试文件的命名、套件闸门和导入边界
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {basename, join} from "node:path";
import * as ts from "typescript";

/**
 * 源码边界违规位置
 */
interface SourceViolation {
    file: string;
    line: number;
    expression: string;
}

/**
 * 解析测试源码
 * @param source 测试源码
 * @param file 文件名
 * @returns TypeScript 语法树
 */
function sourceFile(source: string, file: string): ts.SourceFile {
    return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

/**
 * 构建源码边界违规记录
 * @param file TypeScript 语法树
 * @param node 违规节点
 * @param expression 违规表达式
 * @returns 违规记录
 */
function violation(
    file: ts.SourceFile,
    node: ts.Node,
    expression: string,
): SourceViolation {
    return {
        file: file.fileName,
        line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
        expression,
    };
}

/**
 * 发现直接调用 describe 的付费测试源码
 * @param source 测试源码
 * @param fileName 文件名
 * @returns 违规记录
 */
function directE2EDescribeCalls(
    source: string,
    fileName: string,
): SourceViolation[] {
    const file = sourceFile(source, fileName);
    const violations: SourceViolation[] = [];

    /**
     * 遍历语法树并记录 describe 调用
     * @param node 当前节点
     */
    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node)) {
            const target = node.expression;
            if (ts.isIdentifier(target) && target.text === "describe") {
                violations.push(violation(file, node, "describe(...)"));
            } else if (
                ts.isPropertyAccessExpression(target) &&
                ts.isIdentifier(target.expression) &&
                target.expression.text === "describe" &&
                target.name.text === "only"
            ) {
                violations.push(violation(file, node, "describe.only(...)"));
            } else if (
                ts.isElementAccessExpression(target) &&
                ts.isIdentifier(target.expression) &&
                target.expression.text === "describe" &&
                ts.isStringLiteral(target.argumentExpression) &&
                target.argumentExpression.text === "only"
            ) {
                violations.push(violation(file, node, 'describe["only"](...)'));
            }
        }
        ts.forEachChild(node, visit);
    }

    visit(file);
    return violations;
}

/**
 * 判断模块路径是否指向付费测试入口
 * @param specifier 模块路径
 * @returns 是否为付费测试模块
 */
function isE2EModule(specifier: string): boolean {
    return /(?:^|\/)skill-e2e-[^/]+$/.test(specifier);
}

/**
 * 发现导入付费测试入口的源码
 * @param source 测试源码
 * @param fileName 文件名
 * @returns 违规记录
 */
function skillE2EModuleImports(
    source: string,
    fileName: string,
): SourceViolation[] {
    const file = sourceFile(source, fileName);
    const violations: SourceViolation[] = [];

    /**
     * 记录付费测试模块路径
     * @param node 导入节点
     * @param specifier 模块路径节点
     */
    function record(node: ts.Node, specifier: ts.Expression): void {
        if (ts.isStringLiteralLike(specifier) && isE2EModule(specifier.text)) {
            violations.push(violation(file, node, specifier.text));
        }
    }

    /**
     * 遍历所有静态和动态导入
     * @param node 当前节点
     */
    function visit(node: ts.Node): void {
        if (ts.isImportDeclaration(node)) {
            record(node, node.moduleSpecifier);
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
            record(node, node.moduleSpecifier);
        } else if (
            ts.isCallExpression(node) &&
            node.arguments.length === 1 &&
            (
                node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) && node.expression.text === "require")
            )
        ) {
            record(node, node.arguments[0]!);
        }
        ts.forEachChild(node, visit);
    }

    visit(file);
    return violations;
}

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
        const files = [
            ...new Bun.Glob("skill-e2e-*.test.ts").scanSync({
                cwd: TEST_DIRECTORY,
            }),
        ].sort();
        expect(files.length).toBeGreaterThan(0);
        expect(files.flatMap((file) => directE2EDescribeCalls(readFileSync(join(TEST_DIRECTORY, file), "utf8"), file))).toEqual([]);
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
