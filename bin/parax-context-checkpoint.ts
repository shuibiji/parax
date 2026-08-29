#!/usr/bin/env bun
/**
 * @fileoverview 提供上下文检查点的保存、严格枚举和读取命令
 */

import {lstatSync, readFileSync} from "node:fs";

import {
    contextCheckpointDirectory,
    listContextCheckpoints,
    parseContextCheckpointInput,
    readContextCheckpoint,
    writeContextCheckpoint,
} from "../lib/context-checkpoint.ts";
import {deriveSlug} from "./parax-slug.ts";

/**
 * 返回当前项目标识
 * @returns 当前项目标识
 */
function currentSlug(): string {
    return process.env.SLUG?.trim() || deriveSlug();
}

/**
 * 返回当前 Git 分支
 * @returns 分支名或 unknown
 */
function currentBranch(): string {
    const result = Bun.spawnSync(["git", "branch", "--show-current"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    return result.exitCode === 0 && result.stdout.toString().trim()
        ? result.stdout.toString().trim()
        : "unknown";
}

/**
 * 读取并解析临时语义输入文件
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
        text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`Context checkpoint input is not valid UTF-8: ${path}`);
    }
    if (!text.endsWith("\n") || text.endsWith("\n\n") || text.includes("\r") || text.includes("\0")) {
        throw new Error("Context checkpoint input must use canonical JSON file bytes");
    }
    return JSON.parse(text) as unknown;
}

/**
 * 输出单行闭合 JSON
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
    const input = parseContextCheckpointInput(inputJson(args[0]!));
    printJson(writeContextCheckpoint(currentSlug(), input));
}

/**
 * 执行候选枚举命令
 * @param args 命令参数
 */
function list(args: string[]): void {
    if (args.length > 1 || (args.length === 1 && args[0] !== "--all")) {
        throw new Error("Usage: parax-context-checkpoint list [--all]");
    }
    const branch = currentBranch();
    const directory = contextCheckpointDirectory(currentSlug());
    const checkpoints = listContextCheckpoints(directory);
    printJson({
        branch,
        checkpoints: args[0] === "--all"
            ? checkpoints
            : checkpoints.filter((checkpoint) => checkpoint.branch === branch),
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
