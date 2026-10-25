#!/usr/bin/env bun
/**
 * @fileoverview 校验并执行项目根目录待办命令
 */

import {lstatSync, readFileSync, realpathSync} from "node:fs";
import {resolve} from "node:path";

import {collaborationPaths} from "../lib/project-settings.ts";
import {
    addTodo,
    annotateTodoFixed,
    completeTodo,
    initializeTodos,
    inspectTodos,
    readTodosSnapshot,
    reorganizeTodos,
    todoStats,
    type TodoInput,
    type TodosReorganizeInput,
} from "../lib/todos-artifact.ts";
import {deriveSlug} from "./parax-slug.ts";

// 待办命令支持的子命令
export const TODOS_SUBCOMMANDS = [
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

// 临时语义输入允许的最大字节数
const MAX_INPUT_BYTES = 256 * 1024;
// 整理输入允许的最大字节数，与正式待办文件的上限一致
const MAX_REORGANIZE_INPUT_BYTES = 2 * 1024 * 1024;
// 整理输入里一条待办的字段顺序，id 和 sourceKey 二选一
const REORGANIZE_ITEM_FIELDS = [
    "component", "title", "what", "why", "context", "effort", "priority",
    "dependsOn", "blockedBy", "id", "sourceKey",
] as const;
// 已修复标注的字段顺序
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
 * 返回当前 Git 仓库根目录
 * @returns 真实仓库根目录
 */
function repositoryRoot(): string {
    const result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode !== 0) {
        throw new Error("current directory is not inside a Git repository");
    }
    return realpathSync(result.stdout.toString().trim());
}

/**
 * 读取并解析临时 JSON 文件
 * @param path 临时 JSON 路径
 * @param maxBytes 允许的最大字节数
 * @returns 解析后的值
 */
function readInputJson(path: string, maxBytes: number): unknown {
    const inputPath = resolve(path);
    const stat = lstatSync(inputPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`TODO input must be a regular file: ${inputPath}`);
    }
    const bytes = readFileSync(inputPath);
    if (bytes.byteLength > maxBytes) {
        throw new Error(`TODO input exceeds the ${maxBytes / 1024} KiB limit`);
    }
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
 * 校验闭合 JSON 对象只含允许的字段且按固定顺序书写
 * @param value 解析后的值
 * @param allowed 允许出现的字段顺序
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
    const ordered = allowed.filter((key) => Object.hasOwn(record, key));
    if (Object.keys(record).join("\0") !== ordered.join("\0")) {
        throw new Error(`${label} fields must follow the documented order`);
    }
    return record;
}

/**
 * 读取并校验整理命令的输入
 * @param path 临时 JSON 路径
 * @returns 整理后的全部未完成和已完成待办
 */
function readReorganizeInput(path: string): TodosReorganizeInput {
    const root = closedObject(readInputJson(path, MAX_REORGANIZE_INPUT_BYTES), ["open", "completed"], "reorganize input");
    if (!Array.isArray(root["open"]) || !Array.isArray(root["completed"])) {
        throw new Error("reorganize input needs open and completed arrays");
    }
    /**
     * 校验一条待办的字段集合、顺序和类型
     * @param entry 一条待办
     * @param extra 这一类待办额外的字段顺序
     * @returns 校验后的待办
     */
    const itemFields = (entry: unknown, extra: readonly string[]): Record<string, unknown> => {
        const record = closedObject(entry, [...REORGANIZE_ITEM_FIELDS, ...extra], "reorganize item");
        for (const [key, field] of Object.entries(record)) {
            if (key === "fixed") {
                record[key] = closedObject(field, REORGANIZE_FIXED_FIELDS, "reorganize fixed");
            } else if (typeof field !== "string") {
                throw new Error(`reorganize item field '${key}' must be a string`);
            }
        }
        return record;
    };
    return {
        open: (root["open"] as unknown[]).map((entry) => itemFields(entry, ["fixed"])),
        completed: (root["completed"] as unknown[]).map((entry) => itemFields(entry, ["version", "date"])),
    } as unknown as TodosReorganizeInput;
}

/**
 * 从规范临时文件读取闭合 JSON 对象
 * @param path 临时 JSON 路径
 * @param allowed 允许出现的字段顺序
 * @param required 必须提供的字段
 * @returns 已校验的对象
 */
function readObject(
    path: string,
    allowed: readonly string[],
    required: readonly string[],
): Record<string, unknown> {
    const value = readInputJson(path, MAX_INPUT_BYTES);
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
    const ordered = allowed.filter((key) => Object.hasOwn(record, key));
    if (Object.keys(record).join("\0") !== ordered.join("\0")) {
        throw new Error("TODO input fields must follow the documented order");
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
export function dispatchTodos(argv: readonly string[]): number {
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
                writeJson({status: "canonical", target, ...readTodosSnapshot(target)});
                return 0;
            }
            case "init":
                writeJson(initializeTodos(target));
                return 0;
            case "stats":
                writeJson(todoStats(target));
                return 0;
            case "add": {
                const allowed = [
                    "component",
                    "title",
                    "what",
                    "why",
                    "context",
                    "effort",
                    "priority",
                    "dependsOn",
                    "blockedBy",
                    "sourceKey",
                ];
                const required = allowed.filter((field) =>
                    field !== "dependsOn" && field !== "blockedBy"
                );
                const input = readObject(
                    parsed.value.input!,
                    allowed,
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
