/**
 * @fileoverview 计算完成度看板的四个固定维度
 */

import {existsSync, readFileSync, readdirSync} from "node:fs";
import {basename, dirname, join} from "node:path";
import type * as TypeScript from "typescript";
import type {Expression, Node, SourceFile} from "typescript";
import {RESOLVER_COVERAGE} from "./resolver-coverage-registry.ts";

/**
 * 完成度维度的当前读数
 */
export interface Dimension {
    // 维度显示名称
    name: string;
    // 当前读数
    current: number;
    // 达标方向
    direction: "down" | "up";
    // 读数计算来源
    source: string;
    // 尚未完成的具体条目
    items: string[];
}

// 需要测试守卫的非生成器脚本
const SCRIPT_GUARD_TODO = [
    "scripts/test-select.ts",
] as const;

// 上游付费用例密度下限
export const UPSTREAM_PAID_DENSITY = 149 / 54;

/**
 * 读取测试目录中的 TypeScript 源码
 * @param root 仓库根目录
 * @returns 排除看板自身后的测试源码
 */
function testSources(root: string): string[] {
    const output: string[] = [];

    /**
     * 递归读取目录中的测试源码
     * @param directory 当前目录
     */
    const walk = (directory: string): void => {
        for (const entry of readdirSync(directory, {withFileTypes: true})) {
            const entryPath = join(directory, entry.name);
            if (entry.isDirectory()) {
                walk(entryPath);
            } else if (entry.name.endsWith(".ts") && entry.name !== "completion-board.ts") {
                output.push(readFileSync(entryPath, "utf8"));
            }
        }
    };

    walk(join(root, "test"));
    return output;
}

/**
 * 列出没有测试守卫的生成器
 * @returns 没有测试守卫的生成器路径
 */
function unguardedResolvers(): string[] {
    return RESOLVER_COVERAGE
        .filter((resolver) => resolver.guards.length === 0)
        .map((resolver) => resolver.file)
        .sort();
}

/**
 * 列出尚未完成上游比对的生成器
 * @returns 上游比对状态未知的生成器路径
 */
function upstreamUnknownResolvers(): string[] {
    return RESOLVER_COVERAGE
        .filter((resolver) => resolver.upstream === "unknown")
        .map((resolver) => resolver.file)
        .sort();
}

/**
 * 列出待办清单中仍未被测试引用的脚本
 * @param root 仓库根目录
 * @returns 仍缺少测试引用的脚本路径
 */
function scriptsWithoutGuards(root: string): string[] {
    const sources = testSources(root);
    return SCRIPT_GUARD_TODO.filter((relativePath) => {
        const baseName = basename(relativePath, ".ts");
        return !sources.some((source) => source.includes(baseName));
    }).sort();
}

/**
 * 静态展开付费入口的登记项，跳过测试正文和入口外的夹具自测
 * @param path 评测源码路径
 */
function paidCases(path: string): number {
    const source = readFileSync(path, "utf8");
    if (!source.includes("evalsEnabled(")) {
        return (source.match(/^\s*test\(/gm) ?? []).length;
    }
    const ts = require("typescript") as typeof TypeScript;
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const aliases = new Map<string, string>();
    const arrays = new Map<string, Expression>();

    /**
     * 收集顶层用例表和受开关控制的登记函数
     * @param unit 声明所在的源码
     */
    function declarations(unit: SourceFile): void {
        for (const statement of unit.statements) {
            if (!ts.isVariableStatement(statement)) {
                continue;
            }
            for (const {name, initializer} of statement.declarationList.declarations) {
                if (!initializer) {
                    continue;
                }
                if (ts.isConditionalExpression(initializer) && /(?:evals|recovery)Enabled\(/.test(initializer.condition.getText())) {
                    aliases.set(name.getText(), initializer.whenTrue.getText());
                }
                arrays.set(name.getText(), initializer);
            }
        }
    }
    declarations(file);
    // 评审底线套件从同名助手导入用例表
    if (source.includes("REVIEW_FINDING_FLOOR_CASES as CASES")) {
        const helper = join(dirname(path), "helpers/review-finding-floor.ts");
        declarations(ts.createSourceFile(helper, readFileSync(helper, "utf8"), ts.ScriptTarget.Latest, true));
        arrays.set("CASES", arrays.get("REVIEW_FINDING_FLOOR_CASES")!);
    }

    /**
     * 计算循环或参数化测试使用的数组长度
     * @param expr 用例数组或其引用
     */
    function rows(expr: Expression): number {
        if (ts.isIdentifier(expr) && arrays.has(expr.text)) {
            return rows(arrays.get(expr.text)!);
        }
        if (ts.isAsExpression(expr)) {
            return rows(expr.expression);
        }
        if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) && expr.expression.name.text === "map") {
            return rows(expr.expression.expression);
        }
        if (ts.isArrayLiteralExpression(expr)) {
            return expr.elements.reduce((total, item) => total + (ts.isSpreadElement(item) ? rows(item.expression) : 1), 0);
        }
        throw new Error(`Unknown case table in ${path}: ${expr.getText()}`);
    }

    /**
     * 只进入套件回调和登记用的循环
     * @param node 当前语法节点
     * @param paid 是否位于付费套件内
     */
    function count(node: Node, paid: boolean): number {
        if (ts.isSourceFile(node) || ts.isBlock(node)) {
            return node.statements.reduce((sum, statement) => sum + count(statement, paid), 0);
        }
        if (ts.isForOfStatement(node)) {
            return rows(node.expression) * count(node.statement, paid);
        }
        if (!ts.isExpressionStatement(node) || !ts.isCallExpression(node.expression)) {
            return 0;
        }
        const {expression, arguments: args} = node.expression;
        if (paid && ts.isCallExpression(expression) && expression.expression.getText() === "test.each") {
            return rows(expression.arguments[0]!);
        }
        const name = expression.getText();
        const callback = args[1];
        if ((aliases.get(name) === "describe" || name.startsWith("suite(")) && callback && ts.isArrowFunction(callback)) {
            return count(callback.body, true);
        }
        return Number(aliases.get(name) === "test" || (paid && name === "test"));
    }
    return count(file, false);
}

/**
 * 计算每个 Skill 对应的付费用例密度
 * @param root 仓库根目录
 * @returns 付费用例数量 Skill 数量和平均密度
 */
function paidDensity(root: string): {cases: number; skills: number; perSkill: number} {
    const testDirectory = join(root, "test");
    let cases = 0;
    for (const file of readdirSync(testDirectory)) {
        if (!file.startsWith("skill-e2e-") || !file.endsWith(".test.ts")) {
            continue;
        }
        cases += paidCases(join(testDirectory, file));
    }
    const skillsDirectory = join(root, "skills");
    const skills = readdirSync(skillsDirectory, {withFileTypes: true})
        .filter((entry) => entry.isDirectory() && existsSync(join(skillsDirectory, entry.name, "SKILL.md")))
        .length;
    return {cases, skills, perSkill: skills ? cases / skills : 0};
}

/**
 * 计算完成度看板的四个固定维度
 * @param root 仓库根目录
 * @returns 四个完成度维度的当前读数
 */
export function board(root: string): Dimension[] {
    const unguarded = unguardedResolvers();
    const unknown = upstreamUnknownResolvers();
    const scripts = scriptsWithoutGuards(root);
    const density = paidDensity(root);
    return [
        {
            name: "Resolvers without guards",
            current: unguarded.length,
            direction: "down",
            source: "Entries with empty guards in test/helpers/resolver-coverage-registry.ts",
            items: unguarded,
        },
        {
            name: "Resolvers without an upstream comparison",
            current: unknown.length,
            direction: "down",
            source: "Entries whose upstream state is unknown in the resolver coverage registry",
            items: unknown,
        },
        {
            name: "Scripts without guards",
            current: scripts.length,
            direction: "down",
            source: "Files in SCRIPT_GUARD_TODO that remain unreferenced by tests",
            items: scripts,
        },
        {
            name: "Paid cases per Skill",
            current: density.perSkill,
            direction: "up",
            source: `${density.cases} ${density.cases === 1 ? "case" : "cases"} in test/skill-e2e-*.test.ts ` +
                `divided by ${density.skills} ${density.skills === 1 ? "Skill" : "Skills"}`,
            items: [],
        },
    ];
}
