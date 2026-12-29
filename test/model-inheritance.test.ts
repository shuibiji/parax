/**
 * @fileoverview 验证付费评测默认继承当前 Claude Code 模型路由
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import ts from "typescript";

const ROOT = join(import.meta.dir, "..");
const PAID_TESTS = [...new Bun.Glob("test/skill-e2e-*.test.ts").scanSync({cwd: ROOT})].sort();
const CONCRETE_PROVIDER_MODEL = /\b(?:claude-(?:(?:fable|haiku|sonnet|opus|mythos)(?:-[a-z0-9.]+)+|\d+(?:-\d+)?-(?:fable|haiku|sonnet|opus|mythos)(?:-[a-z0-9.]+)*)|gpt-\d[a-z0-9.-]*|gemini-\d[a-z0-9.-]*|deepseek-(?:chat|reasoner|coder)(?:-[a-z0-9.]+)*|qwen\d[a-z0-9.-]*|mistral-(?:large|medium|small|codestral)[a-z0-9.-]*)\b/i;
const MODEL_CALLERS = new Set(["runSkill", "runAgentSdkTest", "makeAgentSdkCaller", "runDesignCapture"]);

interface ModelArgument {
    file: string;
    line: number;
    caller: string;
    initializer: string | null;
}

/**
 * 收集付费测试传入的模型参数
 * @returns 模型参数记录
 */
function paidModelArguments(): ModelArgument[] {
    const found: ModelArgument[] = [];
    for (const file of PAID_TESTS) {
        const source = readFileSync(join(ROOT, file), "utf8");
        const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
        /**
         * 递归收集模型参数
         * @param node 当前语法节点
         */
        const visit = (node: ts.Node): void => {
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
                MODEL_CALLERS.has(node.expression.text)) {
                const argument = node.arguments[0];
                const property = argument && ts.isObjectLiteralExpression(argument)
                    ? argument.properties.find((candidate): candidate is ts.PropertyAssignment =>
                        ts.isPropertyAssignment(candidate) && candidate.name.getText(parsed) === "model")
                    : undefined;
                const {line} = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
                found.push({
                    file,
                    line: line + 1,
                    caller: node.expression.text,
                    initializer: property?.initializer.getText(parsed) ?? null,
                });
            }
            ts.forEachChild(node, visit);
        };
        visit(parsed);
    }
    return found;
}

describe("Claude Code model inheritance", () => {
    test("paid scenarios and their helpers do not pin a concrete provider model", () => {
        const offenders: string[] = [];
        for (const file of [...PAID_TESTS, ...new Bun.Glob("test/helpers/**/*.ts").scanSync({cwd: ROOT})]) {
            const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
            for (let index = 0; index < lines.length; index++) {
                if (CONCRETE_PROVIDER_MODEL.test(lines[index]!)) {
                    offenders.push(`${file}:${index + 1}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test("paid model callers omit model or use the explicit environment override", () => {
        const calls = paidModelArguments();
        expect(calls.length).toBeGreaterThan(0);
        const offenders = calls.filter(({initializer}) =>
            initializer !== null && initializer !== "evalsModel()"
        );
        expect(offenders).toEqual([]);
    });
});
