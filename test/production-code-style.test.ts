/**
 * @fileoverview 检查生产代码的注释、文档标签、固定字符串和本地抛接
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import ts from "typescript";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// 不参与自有注释语言检查的第三方源码
const THIRD_PARTY_COMMENT_FILES = new Set(["assets/pretext/pretext.js"]);

// 必须单独具有函数文档的语法节点
type DocumentableFunction =
    | ts.FunctionDeclaration
    | ts.MethodDeclaration
    | ts.ConstructorDeclaration
    | ts.GetAccessorDeclaration
    | ts.SetAccessorDeclaration
    | ts.ArrowFunction
    | ts.FunctionExpression;

/**
 * 运行 Git 命令并返回非空输出行
 * @param args Git 参数
 * @returns 标准输出中的非空行
 */
function gitLines(args: readonly string[]): string[] {
    const result = Bun.spawnSync(["git", ...args], {
        cwd: ROOT,
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
    }
    return result.stdout.toString().split("\n").filter(Boolean);
}

// Git 输出行读取函数
type GitLineReader = (args: readonly string[]) => string[];

/**
 * 返回生产代码审计范围内的已跟踪和未忽略源码
 * @param readGitLines Git 输出行读取函数
 * @returns 仓库相对源码路径
 */
function productionFiles(readGitLines: GitLineReader = gitLines): string[] {
    const requireExisting = readGitLines === gitLines;
    return readGitLines([
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        "*.ts",
        "*.js",
    ])
        .filter((path) => (
            (!requireExisting || existsSync(join(ROOT, path)))
            && !path.startsWith("test/")
            && !path.includes("/test/")
            && !THIRD_PARTY_COMMENT_FILES.has(path)
        ));
}

/**
 * 返回节点所在的一基行号
 * @param sourceFile TypeScript 语法树
 * @param node 待定位节点
 * @returns 一基行号
 */
function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
    return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

/**
 * 判断节点是否属于必须单独写函数文档的声明
 * @param node 待检查节点
 * @returns 是否需要函数文档
 */
function isDocumentableFunction(node: ts.Node): node is DocumentableFunction {
    return ts.isFunctionDeclaration(node)
        || ts.isMethodDeclaration(node)
        || ts.isConstructorDeclaration(node)
        || ts.isGetAccessorDeclaration(node)
        || ts.isSetAccessorDeclaration(node)
        || (
            (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
            && ts.isVariableDeclaration(node.parent)
        );
}

/**
 * 返回函数文档实际附着的语法节点
 * @param node 函数声明节点
 * @returns 函数节点或包含箭头函数的变量语句
 */
function documentationAnchor(node: DocumentableFunction): ts.Node {
    if (!ts.isVariableDeclaration(node.parent)) {
        return node;
    }
    const declarationList = node.parent.parent;
    if (ts.isVariableDeclarationList(declarationList) && ts.isVariableStatement(declarationList.parent)) {
        return declarationList.parent;
    }
    return node.parent;
}

/**
 * 读取紧邻节点之前的最后一段 JSDoc
 * @param sourceFile TypeScript 语法树
 * @param node 文档附着节点
 * @returns JSDoc 文本，不存在时返回空字符串
 */
function documentationBefore(sourceFile: ts.SourceFile, node: ts.Node): string {
    const prefix = sourceFile.text.slice(node.getFullStart(), node.getStart(sourceFile));
    const matches = [...prefix.matchAll(/\/\*\*[\s\S]*?\*\//g)];
    return matches.at(-1)?.[0] ?? "";
}

/**
 * 收集语法树识别出的真实注释范围
 * @param sourceFile TypeScript 语法树
 * @param includeTokens 是否检查标点和关键字旁的注释
 * @returns 去重后的注释范围
 */
function commentRanges(sourceFile: ts.SourceFile, includeTokens = false): ts.CommentRange[] {
    const ranges = new Map<string, ts.CommentRange>();
    /**
     * 登记一组可选注释范围
     * @param values TypeScript 返回的注释范围
     */
    function add(values: readonly ts.CommentRange[] | undefined): void {
        for (const value of values ?? []) {
            ranges.set(`${value.pos}:${value.end}`, value);
        }
    }
    /**
     * 遍历节点并登记前后注释
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        add(ts.getLeadingCommentRanges(sourceFile.text, node.pos));
        add(ts.getTrailingCommentRanges(sourceFile.text, node.end));
        if (includeTokens) {
            for (const child of node.getChildren(sourceFile)) {
                visit(child);
            }
        } else {
            ts.forEachChild(node, visit);
        }
    }
    visit(sourceFile);
    return [...ranges.values()];
}

/**
 * 从原始注释中提取正文
 * @param raw 带定界符的注释文本
 * @returns 去除定界符与行首星号的正文
 */
function commentBody(raw: string): string {
    return raw
        .replace(/^\/\*\*?/, "")
        .replace(/\*\/$/, "")
        .replace(/^\/\/\/?/, "")
        .replace(/^\s*\*\s?/gm, "")
        .trim();
}

/**
 * 审计单个生产源码的机械规范
 * @param file 仓库相对路径
 * @param source 源码文本
 * @returns 带规则名与位置的违规项
 */
function auditSource(file: string, source: string): string[] {
    const sourceFile = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith(".js") ? ts.ScriptKind.JS : ts.ScriptKind.TS,
    );
    const issues: string[] = [];
    const comments = commentRanges(sourceFile);
    const commentTexts = comments.map((range) => source.slice(range.pos, range.end));

    if (!commentTexts.some((comment) => /@fileoverview\b/.test(comment))) {
        issues.push(`fileoverview:${file}:1`);
    }
    for (let index = 0; index < comments.length - 1; index++) {
        const current = comments[index]!;
        const next = comments[index + 1]!;
        const currentText = source.slice(current.pos, current.end);
        if (
            currentText.startsWith("/**")
            && !/@fileoverview\b/.test(currentText)
            && source.slice(current.end, next.pos).trim() === ""
            && source.slice(next.pos, next.end).startsWith("/**")
        ) {
            const line = source.slice(0, current.pos).split("\n").length;
            issues.push(`shadowed-jsdoc:${file}:${line}`);
        }
    }
    for (const range of commentRanges(sourceFile, true)) {
        const {line, character} = sourceFile.getLineAndCharacterOfPosition(range.pos);
        if (/\S/.test(source.slice(range.pos - character, range.pos))) {
            issues.push(`trailing-comment:${file}:${line + 1}`);
        }
        const raw = source.slice(range.pos, range.end);
        if (/^\/\*\*[^\n]*\*\/$/.test(raw)) {
            issues.push(`one-line-jsdoc:${file}:${line + 1}`);
        }
    }
    for (const range of comments) {
        const raw = source.slice(range.pos, range.end);
        if (raw.startsWith("/**")) {
            const lines = raw
                .split("\n")
                .slice(1, -1)
                .map((line) => line.replace(/^\s*\*\s?/, "").trim())
                .filter(Boolean);
            const summary = lines.find((line) => !line.startsWith("@"));
            if (summary && /[。！？]$/.test(summary)) {
                const line = source.slice(0, range.pos).split("\n").length;
                issues.push(`summary-punctuation:${file}:${line}`);
            }
        }
        if (
            !THIRD_PARTY_COMMENT_FILES.has(file)
            && !raw.startsWith("/// <reference")
            && commentBody(raw)
            && !/[㐀-鿿]/u.test(commentBody(raw))
        ) {
            const line = source.slice(0, range.pos).split("\n").length;
            issues.push(`comment-language:${file}:${line}`);
        }
    }

    const imports = new Map<string, number[]>();
    for (const statement of sourceFile.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
            continue;
        }
        const lines = imports.get(statement.moduleSpecifier.text) ?? [];
        lines.push(lineOf(sourceFile, statement));
        imports.set(statement.moduleSpecifier.text, lines);
    }
    for (const [moduleName, lines] of imports) {
        if (lines.length > 1) {
            issues.push(`duplicate-import:${file}:${lines.join(",")}:${moduleName}`);
        }
    }

    /**
     * 遍历语法树并检查本地抛接、函数文档与固定字符串
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        if (ts.isThrowStatement(node)) {
            let child: ts.Node = node;
            while (child.parent && !ts.isFunctionLike(child.parent)) {
                const parent = child.parent;
                if (ts.isTryStatement(parent) && parent.tryBlock === child && parent.catchClause) {
                    issues.push(`local-throw-in-try:${file}:${lineOf(sourceFile, node)}`);
                    break;
                }
                child = parent;
            }
        }
        if (
            (
                ts.isStringLiteral(node)
                || ts.isNoSubstitutionTemplateLiteral(node)
                || ts.isTemplateHead(node)
                || ts.isTemplateMiddle(node)
                || ts.isTemplateTail(node)
            )
            && /[㐀-鿿]/u.test(node.text)
        ) {
            issues.push(`runtime-chinese:${file}:${lineOf(sourceFile, node)}`);
        }
        if (isDocumentableFunction(node)) {
            const line = lineOf(sourceFile, node);
            const documentation = documentationBefore(sourceFile, documentationAnchor(node));
            if (!documentation) {
                issues.push(`function-doc:${file}:${line}`);
            } else {
                const parameterTags = [...documentation.matchAll(
                    /@param\s+(?:\{[^}]*\}\s*)?(?:\[)?([^\]\s=]+)/g,
                )].map((match) => match[1]!);
                for (const parameter of node.parameters) {
                    if (ts.isIdentifier(parameter.name)) {
                        if (!parameterTags.includes(parameter.name.text)) {
                            issues.push(`param-doc:${file}:${line}:${parameter.name.text}`);
                        }
                    } else if (parameterTags.length < node.parameters.length) {
                        issues.push(`param-doc:${file}:${line}:${parameter.name.getText(sourceFile)}`);
                    }
                }
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(sourceFile);
    return issues;
}

describe("production code style", () => {
    test("tracked and untracked production sources satisfy documentation and language rules", () => {
        const issues = productionFiles().flatMap(
            (file) => auditSource(file, readFileSync(join(ROOT, file), "utf8")),
        );
        expect(issues).toEqual([]);
    });

    test("the production inventory requests tracked and untracked sources", () => {
        let requestedArgs: readonly string[] = [];
        const files = productionFiles((args) => {
            requestedArgs = args;
            return [
                "lib/untracked.ts",
                "test/ignored.test.ts",
                "assets/pretext/pretext.js",
            ];
        });
        expect(requestedArgs).toEqual([
            "ls-files",
            "--cached",
            "--others",
            "--exclude-standard",
            "--",
            "*.ts",
            "*.js",
        ]);
        expect(files).toEqual(["lib/untracked.ts"]);
    });

    test("reports only real one-line JSDoc comments at their source lines", () => {
        const issues = auditSource("bin/comments.ts", [
            "/**",
            " * @fileoverview 检查注释位置",
            " */",
            "const globs = `git diff -- ':(glob)**/test/**' ':(glob)**/fixtures/**'`;",
            "const example = '/** example */';",
            "// 注释示例 /** example */",
            "/**/",
            "try {} catch {",
            "    /** 块尾注释 */",
            "}",
            "const value = /** @type {number} */ (1);",
        ].join("\n"));
        expect(issues.filter((issue) => issue.startsWith("one-line-jsdoc:"))).toEqual([
            "one-line-jsdoc:bin/comments.ts:9",
            "one-line-jsdoc:bin/comments.ts:11",
        ]);
    });

    test("reports only throws caught by a try in the same function", () => {
        const issues = auditSource("bin/throws.ts", [
            "function run() {",
            "    try {",
            "        throw new Error();",
            "    } catch {}",
            "    try { const f = () => { throw new Error(); }; f(); } catch {}",
            "    try { function f() { throw new Error(); } f(); } catch {}",
            "    try { class C { run() { throw new Error(); } } } catch {}",
            "    try { throw new Error(); } finally {}",
            "    try {} catch (error) { throw error; }",
            "    throw new Error();",
            "}",
        ].join("\n"));
        expect(issues.filter((issue) => issue.startsWith("local-throw-in-try:"))).toEqual([
            "local-throw-in-try:bin/throws.ts:3",
        ]);
    });

    test("the guard rejects each mechanical violation", () => {
        const missing = auditSource("bin/missing.ts", "export function missing(value: string) { return value; }\n");
        expect(missing.some((issue) => issue.startsWith("fileoverview:"))).toBe(true);
        expect(missing.some((issue) => issue.startsWith("function-doc:"))).toBe(true);

        const malformed = auditSource("bin/malformed.ts", [
            "/** @fileoverview Bad */",
            "import {a} from 'same';",
            "import {b} from 'same';",
            "/**",
            " * 错误说明。",
            " * @param other 错误参数",
            " */",
            "export function malformed(value: string): string {",
            "    return '中文';",
            "}",
            "const value = 1; // 行尾注释",
        ].join("\n"));
        for (const rule of [
            "one-line-jsdoc:",
            "trailing-comment:",
            "summary-punctuation:",
            "comment-language:",
            "duplicate-import:",
            "param-doc:",
            "runtime-chinese:",
        ]) {
            expect(malformed.some((issue) => issue.startsWith(rule)), rule).toBe(true);
        }

        const shadowed = auditSource("bin/shadowed.ts", [
            "/**",
            " * @fileoverview 测试重复文档",
            " */",
            "/**",
            " * 第一份函数说明",
            " */",
            "/**",
            " * 第二份函数说明",
            " * @param value 参数值",
            " * @returns 参数值",
            " */",
            "export function shadowed(value: string): string { return value; }",
        ].join("\n"));
        expect(shadowed.some((issue) => issue.startsWith("shadowed-jsdoc:"))).toBe(true);
    });
});
