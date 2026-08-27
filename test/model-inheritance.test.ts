/**
 * @fileoverview 验证付费评测默认继承当前 Claude Code 模型路由
 *
 * 层级：gate · 成本：免费 · 方法：静态完整性守卫加生产辅助函数契约。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import ts from "typescript";

const ROOT = join(import.meta.dir, "..");
const PAID_TESTS = [...new Bun.Glob("test/skill-e2e-*.test.ts").scanSync({cwd: ROOT})].sort();
const CONCRETE_PROVIDER_MODEL = /\b(?:claude-(?:(?:fable|haiku|sonnet|opus|mythos)(?:-[a-z0-9.]+)+|\d+(?:-\d+)?-(?:fable|haiku|sonnet|opus|mythos)(?:-[a-z0-9.]+)*)|gpt-\d[a-z0-9.-]*|gemini-\d[a-z0-9.-]*|deepseek-(?:chat|reasoner|coder)(?:-[a-z0-9.]+)*|qwen\d[a-z0-9.-]*|mistral-(?:large|medium|small|codestral)[a-z0-9.-]*)\b/i;
const MODEL_CALLERS = new Set(["runSkill", "runAgentSdkTest", "makeAgentSdkCaller"]);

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
    test("test sources use neutral fixture values instead of concrete provider model IDs", () => {
        const offenders: string[] = [];
        for (const file of [...new Bun.Glob("test/**/*.ts").scanSync({cwd: ROOT})].sort()) {
            if (file === "test/model-inheritance.test.ts") {
                continue;
            }
            const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
            for (let index = 0; index < lines.length; index++) {
                if (CONCRETE_PROVIDER_MODEL.test(lines[index]!)) {
                    offenders.push(`${file}:${index + 1}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test("the concrete-model guard rejects provider-shaped IDs but permits fixture sentinels", () => {
        for (const model of [
            ["claude", "opus", "5"].join("-"),
            ["claude", "3", "7", "sonnet", "20250219"].join("-"),
            ["gpt", "5.6", "sol"].join("-"),
            ["gemini", "2.5", "pro"].join("-"),
            ["deepseek", "reasoner"].join("-"),
            ["qwen", String(3), "-coder"].join(""),
            ["mistral", "large", "latest"].join("-"),
        ]) {
            expect(CONCRETE_PROVIDER_MODEL.test(model), model).toBe(true);
        }
        for (const model of [
            "fixture-model",
            "fixture-response-route",
            "parent-route-model",
            "local-codex-cli",
        ]) {
            expect(CONCRETE_PROVIDER_MODEL.test(model), model).toBe(false);
        }
    });

    test("paid model callers omit model or use the explicit environment override", () => {
        const calls = paidModelArguments();
        expect(calls.length).toBeGreaterThan(0);
        const offenders = calls.filter(({initializer}) =>
            initializer !== null && initializer !== "evalsModel()"
        );
        expect(offenders).toEqual([]);
    });

    test("the LLM judge forwards only its optional caller override", () => {
        const source = readFileSync(join(ROOT, "test/helpers/llm-judge.ts"), "utf8");
        expect(source).toContain("model: opts.model,");
        expect(source).not.toMatch(/opts\.model\s*\?\?/);
        expect(source).not.toMatch(CONCRETE_PROVIDER_MODEL);
    });
});
