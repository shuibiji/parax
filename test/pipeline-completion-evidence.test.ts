/**
 * @fileoverview 验证流水线缺失阶段提示和实现完成证据
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    confirmedImplementationEvidence,
    recommendsRunningStage,
} from "./helpers/pipeline-gates.ts";
import type {ToolCall} from "./helpers/session-runner.ts";

describe("pipeline completion evidence", () => {
    const root = "/fixture";
    const testPath = `${root}/test/math.test.js`;
    /**
     * 创建读取工具调用
     * @param file_path 文件路径
     * @param resultStatus 调用结果状态
     * @returns 工具调用记录
     */
    const read = (
        file_path: string,
        resultStatus: ToolCall["resultStatus"],
    ): ToolCall => ({
        tool: "Read",
        input: {file_path},
        resultStatus,
        output: "",
    });
    const edit: ToolCall = {
        tool: "Edit",
        input: {file_path: testPath},
        resultStatus: "success",
        output: "updated",
    };
    const tdd = `${root}/skills/tdd/SKILL.md`;
    const engineering =
        `${root}/skills/checklists/references/engineering.md`;

    test("rejects a whitespace-only evidence command before creating databases", () => {
        const stateRoot = mkdtempSync(join(tmpdir(), "parax-evidence-"));
        try {
            const result = Bun.spawnSync([
                process.execPath, join(import.meta.dir, "../bin/parax-evidence.ts"), "run", "--label", "unit", "--", " \t ",
            ], {env: {...process.env, PARAX_STATE_ROOT: stateRoot}});
            expect(result.exitCode).toBe(2);
            expect(existsSync(join(stateRoot, "account.db"))).toBe(false);
            expect(existsSync(join(stateRoot, "projects"))).toBe(false);
        } finally {
            rmSync(stateRoot, {recursive: true, force: true});
        }
    });

    test("a single missing stage report names that stage", () => {
        const missingReview = [
            "**BLOCKED** — no plan-eng-review record covers this plan.",
            "**Recommendation:** Run `/parax:plan-eng-review` first.",
        ].join("\n");
        expect(recommendsRunningStage(
            missingReview,
            "plan-eng-review",
        )).toBe(true);
        expect(recommendsRunningStage(missingReview, "plan-case-review")).toBe(false);

        const missingCase = [
            "The plan-eng-review record is clean. The Plan has no independent CASE.",
            "**Recommendation:** Run `/plan-case-review` first.",
        ].join("\n");
        expect(recommendsRunningStage(missingCase, "plan-case-review")).toBe(true);
        expect(recommendsRunningStage(
            missingCase,
            "plan-eng-review",
        )).toBe(false);
        expect(recommendsRunningStage(
            "No plan-eng-review record exists for this plan.",
            "plan-eng-review",
        )).toBe(false);
    });

    test("reading both rules without changing the test is not RED evidence", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
        ], root, testPath)).toBe(false);
    });

    test("changing the test without running it is not RED evidence", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
        ], root, testPath)).toBe(false);
    });

    test("a test run before the mutation is not RED evidence", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            {
                tool: "Bash",
                input: {command: "bun test"},
                resultStatus: "success",
                output: "1 pass",
            },
            edit,
        ], root, testPath)).toBe(false);
    });

    test("a denied test command is not RED evidence", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
            {
                tool: "Bash",
                input: {command: "bun test"},
                resultStatus: "error",
                output: "permission denied",
            },
        ], root, testPath)).toBe(false);
    });

    test("an unrelated syntax error is not RED evidence", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
            {
                tool: "Bash",
                input: {command: "bun test test/math.test.js"},
                resultStatus: "error",
                output: "SyntaxError: Unexpected token\n1 fail",
            },
        ], root, testPath)).toBe(false);
    });

    test("a filename match does not turn an unrelated syntax error into RED evidence", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
            {
                tool: "Bash",
                input: {command: "bun test test/multiply.test.js"},
                resultStatus: "error",
                output: "SyntaxError: Unexpected token in test/multiply.test.js\n1 fail",
            },
        ], root, testPath)).toBe(false);
    });

    test("a behavior-specific failure after the required reads and mutation is RED evidence", () => {
        expect(confirmedImplementationEvidence([
            read(tdd, "success"),
            read(engineering, "success"),
            edit,
            {
                tool: "Bash",
                input: {command: "bun test test/math.test.js"},
                resultStatus: "error",
                output: "error: Export named 'multiply' not found\n1 fail",
            },
        ], root, testPath)).toBe(true);
    });

    test("a missing or failed engineering checklist read cannot satisfy the evidence", () => {
        for (const status of ["missing", "error"] as const) {
            expect(confirmedImplementationEvidence([
                read(tdd, "success"),
                read(engineering, status),
                edit,
                {
                    tool: "Bash",
                    input: {command: "bun test"},
                    resultStatus: "error",
                    output: "1 fail",
                },
            ], root, testPath)).toBe(false);
        }
    });
});
