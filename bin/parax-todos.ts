#!/usr/bin/env bun
/**
 * @fileoverview 校验并执行项目根目录待办命令
 */

import {readFileSync, realpathSync} from "node:fs";

import {collaborationPaths, deriveSlug} from "../lib/config/settings.ts";
import {gitOutput} from "../lib/git.ts";
import {
    addTodo,
    annotateTodoFixed,
    completeTodo,
    initializeTodos,
    inspectTodos,
    reorganizeTodos,
    todoStats,
    type TodoInput,
    type TodosReorganizeInput,
} from "../lib/artifacts/todos-artifact.ts";

// 待办命令支持的子命令
const TODOS_SUBCOMMANDS = [
    "check",
    "init",
    "add",
    "annotate-fixed",
    "complete",
    "reorganize",
    "stats",
] as const;

// 待办子命令名称
export type TodosSubcommand = (typeof TODOS_SUBCOMMANDS)[number];

// 待办命令参数解析结果
export type TodosArgvParseResult =
    | {ok: true; value: {command: TodosSubcommand; input?: string}}
    | {ok: false; error: string};

// 新增和整理时每条待办的必填字段
const REQUIRED_ITEM_FIELDS = ["component", "title", "what", "why", "context", "effort", "priority"] as const;
// 整理时每条已完成待办的额外必填字段
const COMPLETED_ITEM_FIELDS = ["version", "date"] as const;
// 已修复标注的字段
const REORGANIZE_FIXED_FIELDS = ["skill", "branch", "date"] as const;

/**
 * 解析待办命令参数
 * @param argv 命令行参数
 * @returns 已解析参数或错误
 */
export function parseTodosArgv(argv: readonly string[]): TodosArgvParseResult {
    const command = argv[0] ?? "";
    if (!(TODOS_SUBCOMMANDS as readonly string[]).includes(command)) {
        return {ok: false, error: `unknown subcommand (${TODOS_SUBCOMMANDS.join(" | ")})`};
    }
    const typed = command as TodosSubcommand;
    const needsInput = typed === "add" || typed === "annotate-fixed" || typed === "complete" || typed === "reorganize";
    if (needsInput) {
        if (argv.length !== 2 || !argv[1]) {
            return {ok: false, error: `${typed} requires one input JSON path`};
        }
        return {ok: true, value: {command: typed, input: argv[1]}};
    }
    if (argv.length !== 1) {
        return {ok: false, error: `${typed} does not accept arguments`};
    }
    return {ok: true, value: {command: typed}};
}

/**
 * 返回当前 Git 仓库最上层目录
 * @returns 仓库最上层目录的真实路径
 */
function repositoryRoot(): string {
    const root = gitOutput(["rev-parse", "--show-toplevel"]);
    if (root === null) {
        throw new Error("current directory is not inside a Git repository");
    }
    return realpathSync(root);
}

/**
 * 读取并解析临时 JSON 文件
 * @param path 临时 JSON 路径
 * @returns 解析后的值
 */
function readInputJson(path: string): unknown {
    const bytes = readFileSync(path);
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error("TODO input is not valid UTF-8");
    }
    try {
        return JSON.parse(content) as unknown;
    } catch (error) {
        throw new Error(`invalid TODO input JSON: ${(error as Error).message}`);
    }
}

/**
 * 检查 JSON 对象中是否有未知字段
 * @param value 解析后的值
 * @param allowed 允许出现的字段
 * @param label 错误中的对象名称
 * @returns 校验后的对象
 */
function closedObject(value: unknown, allowed: readonly string[], label: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`${label} must be an object`);
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new Error(`unknown ${label} field '${key}'`);
        }
    }
    return record;
}

/**
 * 读取并校验整理命令的输入
 * @param path 临时 JSON 路径
 * @returns 整理后的全部未完成和已完成待办
 */
function readReorganizeInput(path: string): TodosReorganizeInput {
    const root = closedObject(readInputJson(path), ["open", "completed"], "reorganize input");
    if (!Array.isArray(root["open"]) || !Array.isArray(root["completed"])) {
        throw new Error("reorganize input needs open and completed arrays");
    }
    /**
     * 检查一条待办的字段名和值的类型
     * @param entry 一条待办
     * @param state 待办所在分区
     * @returns 校验后的待办
     */
    const itemFields = (entry: unknown, state: "open" | "completed"): Record<string, unknown> => {
        const required = state === "open" ? REQUIRED_ITEM_FIELDS : [...REQUIRED_ITEM_FIELDS, ...COMPLETED_ITEM_FIELDS];
        const allowed = [...required, "dependsOn", "blockedBy", "id", "sourceKey"];
        if (state === "open") {
            allowed.push("fixed");
        }
        const record = closedObject(entry, allowed, "reorganize item");
        for (const key of required) {
            if (record[key] === undefined) {
                throw new Error(`reorganize item field '${key}' is required`);
            }
        }
        for (const [key, field] of Object.entries(record)) {
            if (key === "fixed") {
                const fixed = closedObject(field, REORGANIZE_FIXED_FIELDS, "reorganize fixed");
                for (const name of REORGANIZE_FIXED_FIELDS) {
                    if (typeof fixed[name] !== "string") {
                        throw new Error(`reorganize fixed field '${name}' must be a string`);
                    }
                }
            } else if (typeof field !== "string") {
                throw new Error(`reorganize item field '${key}' must be a string`);
            }
        }
        return record;
    };
    return {
        open: (root["open"] as unknown[]).map((entry) => itemFields(entry, "open")),
        completed: (root["completed"] as unknown[]).map((entry) => itemFields(entry, "completed")),
    } as unknown as TodosReorganizeInput;
}

/**
 * 从规范临时文件读取闭合 JSON 对象
 * @param path 临时 JSON 路径
 * @param allowed 允许出现的字段
 * @param required 必须提供的字段
 * @returns 已校验的对象
 */
function readObject(
    path: string,
    allowed: readonly string[],
    required: readonly string[],
): Record<string, unknown> {
    const value = readInputJson(path);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("TODO input JSON must be an object");
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new Error(`unknown TODO input field '${key}'`);
        }
        if (typeof record[key] !== "string") {
            throw new Error(`TODO input field '${key}' must be a string`);
        }
    }
    for (const key of required) {
        if (typeof record[key] !== "string" || (record[key] as string).trim() === "") {
            throw new Error(`TODO input field '${key}' is required`);
        }
    }
    return record;
}

/**
 * 向标准输出写入单行 JSON
 * @param value 待输出值
 */
function writeJson(value: unknown): void {
    process.stdout.write(`${JSON.stringify(value)}\n`);
}

/**
 * 执行待办子命令
 * @param argv 命令行参数
 * @returns 进程退出码
 */
function dispatchTodos(argv: readonly string[]): number {
    const parsed = parseTodosArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`parax-todos: ${parsed.error}\n`);
        return 2;
    }
    try {
        const root = repositoryRoot();
        const target = collaborationPaths(root, deriveSlug()).todos;
        switch (parsed.value.command) {
            case "check": {
                const inspection = inspectTodos(target);
                if (inspection.status === "invalid") {
                    process.stderr.write(`parax-todos: TODOS.md is invalid: ${inspection.errors.join("; ")}\n`);
                    if (inspection.content !== undefined) {
                        writeJson({status: "invalid", target, content: inspection.content});
                    }
                    return 2;
                }
                if (inspection.status === "missing") {
                    writeJson({status: "missing", target});
                    return 3;
                }
                writeJson({status: "canonical", target, ...inspection.snapshot});
                return 0;
            }
            case "init":
                writeJson(initializeTodos(target));
                return 0;
            case "stats":
                writeJson(todoStats(target));
                return 0;
            case "add": {
                const required = [...REQUIRED_ITEM_FIELDS, "sourceKey"];
                const input = readObject(
                    parsed.value.input!,
                    [...required, "dependsOn", "blockedBy"],
                    required,
                ) as unknown as TodoInput;
                writeJson(addTodo(target, input));
                return 0;
            }
            case "annotate-fixed": {
                const fields = ["id", "skill", "branch", "date"];
                const input = readObject(
                    parsed.value.input!,
                    fields,
                    fields,
                ) as {id: string; skill: string; branch: string; date: string};
                writeJson(annotateTodoFixed(target, input));
                return 0;
            }
            case "complete": {
                const fields = ["id", "version", "date"];
                const input = readObject(
                    parsed.value.input!,
                    fields,
                    fields,
                ) as {id: string; version: string; date: string};
                writeJson(completeTodo(target, input));
                return 0;
            }
            case "reorganize":
                writeJson(reorganizeTodos(target, readReorganizeInput(parsed.value.input!)));
                return 0;
        }
    } catch (error) {
        process.stderr.write(`parax-todos: ${(error as Error).message}\n`);
        return 2;
    }
}

if (import.meta.main) {
    process.exitCode = dispatchTodos(process.argv.slice(2));
}
