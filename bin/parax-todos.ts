#!/usr/bin/env bun
/**
 * @fileoverview 校验并执行项目待办命令
 */

import {existsSync,readFileSync,realpathSync} from "node:fs";
import {basename,dirname,isAbsolute,relative,resolve,sep} from "node:path";

import {collaborationPaths} from "../lib/project-settings.ts";
import {deriveSlug} from "./parax-slug.ts";

import {
    addTodo,
    annotateTodoFixed,
    completeTodo,
    inspectTodos,
    replaceTodos,
    todoStats,
    type TodoInput,
} from "../lib/todos-artifact.ts";

// 待办命令支持的子命令
export const TODOS_SUBCOMMANDS = [
    "check",
    "add",
    "annotate-fixed",
    "complete",
    "replace",
    "stats",
] as const;

// 待办子命令名称
export type TodosSubcommand = (typeof TODOS_SUBCOMMANDS)[number];

// 待办命令参数解析结果
export type TodosArgvParseResult =
    | {ok: true; value: {command: TodosSubcommand; target?: string; staged?: string}}
    | {ok: false; error: string};

/**
 * 解析待办命令参数
 * @param argv 命令行参数
 * @returns 已解析参数或错误
 */
export function parseTodosArgv(argv: readonly string[]): TodosArgvParseResult {
    const [rawCommand = "", ...rest] = argv;
    if (!(TODOS_SUBCOMMANDS as readonly string[]).includes(rawCommand)) {
        return {ok: false, error: `unknown subcommand (${TODOS_SUBCOMMANDS.join(" | ")})`};
    }
    let target: string | undefined;
    let staged: string | undefined;
    for (let index = 0; index < rest.length; index++) {
        const flag = rest[index]!;
        if (flag !== "--target" && flag !== "--staged") {
            return {ok: false, error: `unexpected argument '${flag}'`};
        }
        const value = rest[index + 1];
        if (!value || value.startsWith("--")) {
            return {ok: false, error: `${flag} requires a value`};
        }
        index++;
        if (flag === "--target") {
            if (target !== undefined) {
                return {ok: false, error: "--target may only be specified once"};
            }
            target = value;
        } else {
            if (staged !== undefined) {
                return {ok: false, error: "--staged may only be specified once"};
            }
            staged = value;
        }
    }
    const command = rawCommand as TodosSubcommand;
    if (target !== undefined && command !== "check") {
        return {ok: false, error: "--target is only valid for check"};
    }
    if (command === "replace" && staged === undefined) {
        return {ok: false, error: "replace requires --staged"};
    }
    if (command !== "replace" && staged !== undefined) {
        return {ok: false, error: `--staged is not valid for ${command}`};
    }
    return {ok: true, value: {command, target, staged}};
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
 * 校验路径位于仓库内部
 * @param root 真实仓库根目录
 * @param candidate 待校验路径
 * @param mustExist 路径是否必须存在
 * @returns 仓库内的绝对路径
 */
function contained(root: string, candidate: string, mustExist: boolean): string {
    const absolute = resolve(root, candidate);
    const lexical = relative(root, absolute);
    if (lexical === ".." || lexical.startsWith(`..${sep}`) || isAbsolute(lexical)) {
        throw new Error(`path escapes the repository: ${candidate}`);
    }
    if (mustExist && !existsSync(absolute)) {
        throw new Error(`path does not exist: ${candidate}`);
    }
    const checked = existsSync(absolute) ? realpathSync(absolute) : realpathSync(dirname(absolute));
    const resolved = existsSync(absolute) ? checked : resolve(checked, basename(absolute));
    const actual = relative(root, resolved);
    if (actual === ".." || actual.startsWith("../") || isAbsolute(actual)) {
        throw new Error(`path resolves outside the repository: ${candidate}`);
    }
    return absolute;
}

/**
 * 从标准输入读取并校验 JSON 对象
 * @param allowed 允许出现的字段
 * @param required 必须提供的字段
 * @returns 已校验的对象
 */
function readObject(allowed: readonly string[], required: readonly string[]): Record<string, unknown> {
    const raw = readFileSync(0, "utf8").trim();
    if (!raw) {
        throw new Error("JSON input is required on stdin");
    }
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch (error) {
        throw new Error(`invalid JSON input: ${(error as Error).message}`);
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("JSON input must be an object");
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new Error(`unknown JSON field '${key}'`);
        }
        if (typeof record[key] !== "string") {
            throw new Error(`JSON field '${key}' must be a string`);
        }
    }
    for (const key of required) {
        if (typeof record[key] !== "string" || (record[key] as string).trim() === "") {
            throw new Error(`JSON field '${key}' is required`);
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
export function dispatchTodos(argv: readonly string[]): number {
    const parsed = parseTodosArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`parax-todos: ${parsed.error}\n`);
        return 2;
    }
    try {
        const root = repositoryRoot();
        const slug = deriveSlug();
        const target = parsed.value.target
            ? contained(root, parsed.value.target, false)
            : collaborationPaths(root, slug).todos;
        switch (parsed.value.command) {
            case "check": {
                const inspection = inspectTodos(target);
                writeJson({...inspection, target});
                return {missing: 3, canonical: 0, disorganized: 4, invalid: 5}[inspection.status];
            }
            case "stats":
                writeJson(todoStats(target));
                return 0;
            case "add": {
                const required = ["component", "title", "what", "why", "context", "effort", "priority", "sourceKey"];
                const input = readObject(
                    [...required, "dependsOn", "blockedBy"],
                    required,
                ) as unknown as TodoInput;
                writeJson(addTodo(target, input));
                return 0;
            }
            case "annotate-fixed": {
                const required = ["id", "skill", "branch", "date"];
                const input = readObject(required, required) as {
                    id: string;
                    skill: string;
                    branch: string;
                    date: string;
                };
                writeJson(annotateTodoFixed(target, input));
                return 0;
            }
            case "complete": {
                const required = ["id", "version", "date"];
                const input = readObject(required, required) as {
                    id: string;
                    version: string;
                    date: string;
                };
                writeJson(completeTodo(target, input));
                return 0;
            }
            case "replace": {
                const staged = contained(root, parsed.value.staged!, true);
                if (staged === target) {
                    throw new Error("staged and target paths must differ");
                }
                writeJson(replaceTodos(target, staged));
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
