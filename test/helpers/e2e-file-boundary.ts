/**
 * @fileoverview 检查付费测试入口和模块导入是否越过执行边界
 */
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import * as ts from "typescript";

/**
 * 源码边界违规位置
 */
export interface SourceViolation {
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
export function directE2EDescribeCalls(
    source: string,
    fileName = "source.ts",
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
    return /(?:^|\/)skill-e2e-[^/]+(?:\.test)?(?:\.ts)?$/.test(specifier);
}

/**
 * 发现导入付费测试入口的源码
 * @param source 测试源码
 * @param fileName 文件名
 * @returns 违规记录
 */
export function skillE2EModuleImports(
    source: string,
    fileName = "source.ts",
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

/**
 * 列出付费 Skill 测试入口
 * @param testDirectory 测试目录
 * @returns 文件名
 */
export function skillE2ETestFiles(testDirectory: string): string[] {
    return readdirSync(testDirectory)
        .filter((name) => /^skill-e2e-.*\.test\.ts$/.test(name))
        .sort();
}

/**
 * 扫描付费测试入口中的直接 describe 调用
 * @param testDirectory 测试目录
 * @returns 违规记录
 */
export function scanDirectE2EDescribes(
    testDirectory: string,
): SourceViolation[] {
    return skillE2ETestFiles(testDirectory).flatMap((name) =>
        directE2EDescribeCalls(readFileSync(join(testDirectory, name), "utf8"), name)
    );
}
