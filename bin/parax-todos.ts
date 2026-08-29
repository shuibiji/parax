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
    todoStats,
    type TodoInput,
} from "../lib/todos-artifact.ts";
import {deriveSlug} from "./parax-slug.ts";

// 待办命令支持的子命令
export const TODOS_SUBCOMMANDS = [
    "check",
    "init",
    "add",
    "annotate-fixed",
    "complete",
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
    const needsInput = typed === "add" || typed === "annotate-fixed" || typed === "complete";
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
    const inputPath = resolve(path);
    const stat = lstatSync(inputPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`TODO input must be a regular file: ${inputPath}`);
    }
    const bytes = readFileSync(inputPath);
    if (bytes.byteLength > MAX_INPUT_BYTES) {
        throw new Error("TODO input exceeds the 256 KiB limit");
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error("TODO input is not valid UTF-8");
    }
    if (
        content.includes("\0")
        || content.includes("\r")
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        throw new Error("TODO input must use canonical JSON file bytes");
    }
    let value: unknown;
    try {
        value = JSON.parse(content) as unknown;
    } catch (error) {
        throw new Error(`invalid TODO input JSON: ${(error as Error).message}`);
    }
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
    const canonical = Object.fromEntries(
        allowed.filter((key) => Object.hasOwn(record, key)).map((key) => [key, record[key]]),
    );
    if (content !== `${JSON.stringify(canonical, null, 2)}\n`) {
        throw new Error("TODO input fields or bytes are not canonical");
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
                    throw new Error(`TODOS.md is invalid: ${inspection.errors.join("; ")}`);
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
        }
    } catch (error) {
        process.stderr.write(`parax-todos: ${(error as Error).message}\n`);
        return 2;
    }
}

if (import.meta.main) {
    process.exitCode = dispatchTodos(process.argv.slice(2));
}
