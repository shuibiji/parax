#!/usr/bin/env bun
/**
 * @fileoverview 提供上下文检查点的保存、列表和读取命令
 */

import {lstatSync, readFileSync} from "node:fs";
import {isAbsolute} from "node:path";

import {
    contextCheckpointDirectory,
    listContextCheckpoints,
    readContextCheckpoint,
    writeContextCheckpoint,
} from "../lib/context-checkpoint.ts";
import {deriveSlug} from "./parax-slug.ts";

/**
 * 返回当前项目标识
 * @returns 当前项目标识
 */
function currentSlug(): string {
    if (process.env.PARAX_STATE_ROOT !== undefined && !isAbsolute(process.env.PARAX_STATE_ROOT)) {
        throw new Error("Context checkpoint state root must be absolute");
    }
    return deriveSlug();
}

/**
 * 读取实际分支，区分 detached HEAD、非 Git 目录和命令错误
 */
function currentBranch(): string {
    const probe = Bun.spawnSync(["git", "rev-parse", "--is-inside-work-tree"], {
        stdout: "pipe", stderr: "pipe", env: {...process.env, LC_ALL: "C"},
    });
    if (probe.exitCode !== 0) {
        const error = probe.stderr.toString();
        if (probe.exitCode === 128 && error.startsWith("fatal: not a git repository")) {
            return "unknown";
        }
        throw new Error(error.trim() || "Could not determine Git context");
    }
    if (probe.stdout.toString().trim() !== "true") {
        throw new Error("Context checkpoint requires a Git working directory");
    }
    const result = Bun.spawnSync(["git", "symbolic-ref", "--quiet", "--short", "HEAD"], {
        stdout: "pipe", stderr: "pipe", env: {...process.env, LC_ALL: "C"},
    });
    if (result.exitCode === 1) {
        return "HEAD";
    }
    if (result.exitCode !== 0 || result.stdout.toString().trim() === "") {
        throw new Error(result.stderr.toString().trim() || "Could not read the current Git branch");
    }
    return result.stdout.toString().trim();
}

/**
 * 读取并解析临时保存输入
 * @param path 临时 JSON 文件路径
 * @returns JSON 值
 */
function inputJson(path: string): unknown {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`Context checkpoint input is not a regular file: ${path}`);
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength > 256 * 1024) {
        throw new Error("Context checkpoint input exceeds the 256 KiB limit");
    }
    let text: string;
    try {
        text = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(bytes);
    } catch {
        throw new Error(`Context checkpoint input is not valid UTF-8: ${path}`);
    }
    if (!text.endsWith("\n") || text.endsWith("\n\n") || text.includes("\r") || text.includes("\0")) {
        throw new Error("Context checkpoint input must use canonical JSON file bytes");
    }
    return JSON.parse(text) as unknown;
}

/**
 * 输出一行完整 JSON
 * @param value 输出值
 */
function printJson(value: unknown): void {
    process.stdout.write(`${JSON.stringify(value)}\n`);
}

/**
 * 执行保存命令
 * @param args 命令参数
 */
function save(args: string[]): void {
    if (args.length !== 1) {
        throw new Error("Usage: parax-context-checkpoint save <input-json-path>");
    }
    printJson(writeContextCheckpoint(currentSlug(), inputJson(args[0]!)));
}

/**
 * 执行候选枚举命令
 * @param args 命令参数
 */
function list(args: string[]): void {
    if (args.length > 1 || (args.length === 1 && args[0] !== "--all")) {
        throw new Error("Usage: parax-context-checkpoint list [--all]");
    }
    const directory = contextCheckpointDirectory(currentSlug());
    const branch = currentBranch();
    const {checkpoints, unreadable} = listContextCheckpoints(directory);
    printJson({
        branch,
        checkpoints: args[0] === "--all"
            ? checkpoints
            : checkpoints.filter((checkpoint) => checkpoint.branch === branch),
        unreadable,
    });
}

/**
 * 执行单个检查点读取命令
 * @param args 命令参数
 */
function read(args: string[]): void {
    if (args.length !== 1) {
        throw new Error("Usage: parax-context-checkpoint read <exact-path>");
    }
    const directory = contextCheckpointDirectory(currentSlug());
    const path = args[0]!;
    printJson({path, checkpoint: readContextCheckpoint(path, directory)});
}

/**
 * 分派上下文检查点命令
 */
async function main(): Promise<void> {
    const [action, ...args] = process.argv.slice(2);
    if (action === "save") {
        save(args);
        return;
    }
    if (action === "list") {
        list(args);
        return;
    }
    if (action === "read") {
        read(args);
        return;
    }
    throw new Error(
        "Usage: parax-context-checkpoint <save <input-json-path>|list [--all]|read <exact-path>>",
    );
}

if (import.meta.main) {
    main().catch((error) => {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 2;
    });
}
