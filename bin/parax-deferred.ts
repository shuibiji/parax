#!/usr/bin/env bun
/**
 * @fileoverview 校验并写入项目级延期需求记录
 */

import {existsSync, readFileSync} from "node:fs";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {expandTilde} from "../lib/jsonl-store.ts";
import {deriveSlug, projectDir} from "./parax-slug.ts";

/**
 * 延期需求记录
 */
interface DeferredRecord {
    requirement: string;
    reason: string;
    unblocks_when: string;
}

// 延期需求文件的固定标题
const HEADER = "# Deferred Requirements\n";

/**
 * 输出统一错误并终止进程
 * @param message 错误消息
 */
function fail(message: string): never {
    process.stderr.write(`parax-deferred: ${message}\n`);
    process.exit(2);
}

/**
 * 校验并规整单行文本字段
 * @param value 待校验值
 * @param field 字段名
 * @returns 单行文本
 */
function oneLine(value: unknown, field: keyof DeferredRecord): string {
    if (
        typeof value !== "string"
        || value.trim().length === 0
        || value.includes("\0")
    ) {
        fail(`${field} must be a non-empty string without NUL bytes`);
    }
    return value.replace(/\s+/g, " ").trim();
}

/**
 * 解析延期需求 JSON 记录
 * @param raw JSON 文本
 * @returns 已校验记录
 */
function parseRecord(raw: string): DeferredRecord {
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        fail("stdin must be valid JSON");
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        fail("stdin must be a JSON object");
    }
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record).sort();
    const expected = ["reason", "requirement", "unblocks_when"];
    if (
        fields.length !== expected.length
        || fields.some((field, index) => field !== expected[index])
    ) {
        fail("stdin must contain exactly requirement, reason, and unblocks_when");
    }
    return {
        requirement: oneLine(record["requirement"], "requirement"),
        reason: oneLine(record["reason"], "reason"),
        unblocks_when: oneLine(record["unblocks_when"], "unblocks_when"),
    };
}

/**
 * 生成一段延期需求 Markdown
 * @param record 延期需求记录
 * @returns Markdown 区块
 */
function block(record: DeferredRecord): string {
    return [
        `## ${record.requirement}`,
        `- **Why now is wrong:** ${record.reason}`,
        `- **Unblocks when:** ${record.unblocks_when}`,
        "",
    ].join("\n");
}

/**
 * 检查延期需求文件是否符合固定结构
 * @param text 文件内容
 * @returns 是否符合结构
 */
function validLedger(text: string): boolean {
    if (
        text.includes("\0")
        || text.includes("\r")
        || !text.endsWith("\n")
        || text.endsWith("\n\n")
        || !text.startsWith(`${HEADER}\n`)
    ) {
        return false;
    }
    const body = text.slice(HEADER.length + 1, -1);
    if (body.length === 0) {
        return false;
    }
    const records: DeferredRecord[] = [];
    const entries = body.split("\n## ").map((entry, index) =>
        index === 0 ? entry : `## ${entry}`
    );
    for (const entry of entries) {
        const lines = entry.split("\n");
        if (
            lines.length !== 3
            || !lines[0]!.startsWith("## ")
            || !lines[1]!.startsWith("- **Why now is wrong:** ")
            || !lines[2]!.startsWith("- **Unblocks when:** ")
        ) {
            return false;
        }
        const record: DeferredRecord = {
            requirement: lines[0]!.slice(3),
            reason: lines[1]!.slice("- **Why now is wrong:** ".length),
            unblocks_when: lines[2]!.slice("- **Unblocks when:** ".length),
        };
        if (Object.values(record).some((value) =>
            value.length === 0
            || value.includes("\0")
            || value !== value.replace(/\s+/g, " ").trim()
        )) {
            return false;
        }
        records.push(record);
    }
    return `${HEADER}\n${records.map(block).join("")}` === text;
}

/**
 * 读取标准输入并写入当前项目的延期需求文件
 */
function main(): void {
    if (process.argv[2] !== "write" || process.argv.length !== 3) {
        fail("usage: parax-deferred.ts write (JSON record on stdin)");
    }
    const record = parseRecord(readFileSync("/dev/stdin", "utf8"));
    const targetPath = expandTilde(`${projectDir(deriveSlug())}/deferred.md`);
    const entry = block(record);
    withFileLock(targetPath, "parax-deferred", () => {
        let current = `${HEADER}\n`;
        if (existsSync(targetPath)) {
            current = readFileSync(targetPath, "utf8");
            if (!validLedger(current)) {
                fail(`existing deferred.md is malformed; refusing to overwrite ${targetPath}`);
            }
        }
        if (current.includes(`\n${entry}`) || current.endsWith(entry)) {
            process.stdout.write(`ALREADY_DEFERRED: ${targetPath}\n`);
            return;
        }
        writeFileAtomic(targetPath, `${current}${entry}`);
        process.stdout.write(`DEFERRED: ${targetPath}\n`);
    });
}

if (import.meta.main) {
    main();
}
