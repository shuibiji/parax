import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import * as ts from "typescript";

export interface SourceViolation {
    file: string;
    line: number;
    expression: string;
}

function sourceFile(source: string, file: string): ts.SourceFile {
    return ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
    );
}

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

export function directE2EDescribeCalls(
    source: string,
    fileName = "source.ts",
): SourceViolation[] {
    const file = sourceFile(source, fileName);
    const violations: SourceViolation[] = [];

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

function isE2EModule(specifier: string): boolean {
    return /(?:^|\/)skill-e2e-[^/]+(?:\.test)?(?:\.ts)?$/.test(specifier);
}

export function skillE2EModuleImports(
    source: string,
    fileName = "source.ts",
): SourceViolation[] {
    const file = sourceFile(source, fileName);
    const violations: SourceViolation[] = [];

    function record(node: ts.Node, specifier: ts.Expression): void {
        if (ts.isStringLiteralLike(specifier) && isE2EModule(specifier.text)) {
            violations.push(violation(file, node, specifier.text));
        }
    }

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

export function skillE2ETestFiles(testDirectory: string): string[] {
    return readdirSync(testDirectory)
        .filter((name) => /^skill-e2e-.*\.test\.ts$/.test(name))
        .sort();
}

export function scanDirectE2EDescribes(
    testDirectory: string,
): SourceViolation[] {
    return skillE2ETestFiles(testDirectory).flatMap((name) =>
        directE2EDescribeCalls(
            readFileSync(join(testDirectory, name), "utf8"),
            name,
        )
    );
}
