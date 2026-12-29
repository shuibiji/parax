/**
 * @fileoverview 验证结构化工具调用中的 RED 到 GREEN 顺序证据
 */
import {describe, expect, test} from "bun:test";
import {
    orderedTddCycleEvidence,
    type TddCycleExpectation,
    type ToolCallLike,
} from "./helpers/transcript-analysis.ts";

const TEST_PATH = "/repo/test/math.test.js";
const PRODUCTION_PATH = "/repo/src/math.js";
const EXPECTED: TddCycleExpectation = {
    testPath: TEST_PATH,
    productionPath: PRODUCTION_PATH,
    testCommandIncludes: "bun test",
    redOutputIncludes: ["multiply", "12", "1 fail"],
    greenOutputIncludes: ["2 pass", "0 fail"],
};

/**
 * 构造文件编辑工具调用
 * @param filePath 文件路径
 * @returns 工具调用
 */
function edit(filePath: string): ToolCallLike {
    return {tool: "Edit", input: {file_path: filePath}, resultStatus: "success"};
}

/**
 * 构造测试命令工具调用
 * @param resultStatus 结果状态
 * @param output 命令输出
 * @param command 命令文本
 * @returns 工具调用
 */
function run(
    resultStatus: "success" | "error",
    output: string,
    command = "bun test",
): ToolCallLike {
    return {tool: "Bash", input: {command}, resultStatus, output};
}

/**
 * 提取工具调用中的有序 TDD 证据
 * @param toolCalls 工具调用
 * @returns TDD 证据位置
 */
function evidence(toolCalls: ToolCallLike[]) {
    return orderedTddCycleEvidence({toolCalls}, EXPECTED);
}

describe("ordered TDD cycle evidence", () => {
    test("accepts test edit → relevant RED → production edit → same-command GREEN", () => {
        expect(evidence([
            edit(TEST_PATH),
            run("error", "TypeError: math.multiply is not a function\nexpect(math.multiply(3, 4)).toBe(12)\n1 pass\n1 fail", "bun test test/math.test.js"),
            edit(PRODUCTION_PATH),
            run("success", "2 pass\n0 fail", "bun test test/math.test.js"),
        ])).toEqual({testMutation: 0, red: 1, productionMutation: 2, green: 3});
    });

    test("accepts GREEN after a failed implementation is corrected", () => {
        expect(evidence([
            edit(TEST_PATH),
            run("error", "multiply returns the product\nExpected: 12\nReceived: undefined\n1 fail"),
            edit(PRODUCTION_PATH),
            run("error", "multiply returns the product\nExpected: 12\nReceived: 7\n1 fail"),
            edit(PRODUCTION_PATH),
            run("success", "2 pass\n0 fail"),
        ])).toEqual({testMutation: 0, red: 1, productionMutation: 2, green: 5});
    });

    test("accepts targeted RED followed by full-suite GREEN", () => {
        expect(evidence([
            edit(TEST_PATH),
            run("error", "multiply returns the product\nExpected: 12\nReceived: undefined\n1 fail", "bun test test/math.test.js"),
            edit(PRODUCTION_PATH),
            run("success", "2 pass\n0 fail", "bun test"),
        ])).toEqual({testMutation: 0, red: 1, productionMutation: 2, green: 3});
    });

    test("rejects unrelated targeted GREEN after the target RED", () => {
        expect(evidence([
            edit(TEST_PATH),
            run("error", "multiply returns the product\nExpected: 12\nReceived: undefined\n1 fail", "bun test test/math.test.js"),
            edit(PRODUCTION_PATH),
            run("success", "2 pass\n0 fail", "bun test test/other.test.js"),
        ])).toBeNull();
    });

    test("rejects GREEN from a command outside the expected test runner", () => {
        expect(evidence([
            edit(TEST_PATH),
            run("error", "multiply returns the product\nExpected: 12\nReceived: undefined\n1 fail"),
            edit(PRODUCTION_PATH),
            run("success", "2 pass\n0 fail", "bun run lint"),
        ])).toBeNull();
    });

    test("accepts a later relevant RED before production changes", () => {
        expect(evidence([
            edit(TEST_PATH),
            run("error", "SyntaxError: named export is unavailable\n1 fail"),
            edit(TEST_PATH),
            run("error", "multiply returns the product\nExpected: 12\nReceived: undefined\n1 fail"),
            edit(PRODUCTION_PATH),
            run("success", "2 pass\n0 fail"),
        ])).toEqual({testMutation: 2, red: 3, productionMutation: 4, green: 5});
    });

    test("rejects production code changed before the RED result", () => {
        expect(evidence([
            edit(TEST_PATH),
            edit(PRODUCTION_PATH),
            run("error", "multiply returns the product\nExpected: 12\nReceived: undefined\n1 fail"),
            edit(PRODUCTION_PATH),
            run("success", "2 pass\n0 fail"),
        ])).toBeNull();
    });

    test("rejects a failing test command whose output is unrelated to the scenario", () => {
        expect(evidence([
            edit(TEST_PATH),
            run("error", "SyntaxError: unrelated fixture failed\n1 fail"),
            edit(PRODUCTION_PATH),
            run("success", "2 pass\n0 fail"),
        ])).toBeNull();
    });

    test("rejects a cycle with no successful GREEN result", () => {
        expect(evidence([
            edit(TEST_PATH),
            run("error", "multiply returns the product\nExpected: 12\nReceived: undefined\n1 fail"),
            edit(PRODUCTION_PATH),
        ])).toBeNull();
    });

    test("rejects a RED result that precedes the test mutation", () => {
        expect(evidence([
            run("error", "multiply returns the product\nExpected: 12\nReceived: undefined\n1 fail"),
            edit(TEST_PATH),
            edit(PRODUCTION_PATH),
            run("success", "2 pass\n0 fail"),
        ])).toBeNull();
    });
});
