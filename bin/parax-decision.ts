#!/usr/bin/env bun
/**
 * @fileoverview 提供项目决定日志的写入、读取和维护命令
 */

import {readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";

import {
    appendEvent,
    compactDecisions,
    createDecision,
    createReference,
    datamark,
    decisionPaths,
    filterByScope,
    readActive,
    rebuildSnapshot,
    supersedeDecision,
    type ActiveDecision,
    type DecisionPaths,
} from "../lib/decision-log.ts";
import {deriveSlug} from "./parax-slug.ts";

const INPUT_MAX_BYTES = 1024 * 1024;
// 读出决定时需要限制为普通数据的字段
const DATAMARK_FIELDS = [
    "decision",
    "rationale",
    "alternatives_considered",
    "branch",
    "issue",
] as const;

/**
 * 返回 ParaX 状态根目录
 * @returns 状态根目录
 */
function stateRoot(): string {
    return process.env.PARAX_STATE_ROOT
        ?? join(process.env.HOME ?? homedir(), ".parax");
}

/**
 * 执行 Git 命令并读取文本输出
 * @param args Git 参数
 * @returns 标准输出文本
 */
function gitOutput(...args: string[]): string {
    const result = Bun.spawnSync(["git", ...args], {
        stdout: "pipe",
        stderr: "pipe",
    });
    return result.exitCode === 0 ? result.stdout.toString().trim() : "";
}

/**
 * 读取当前分支名称
 * @returns 分支名称或空值
 */
function currentBranch(): string | undefined {
    return gitOutput("branch", "--show-current") || undefined;
}

/**
 * 从标准输入读取决定语义
 * @returns 解析后的值
 */
function readInput(): unknown {
    const text = readFileSync(0, "utf8");
    if (text.length === 0) {
        throw new Error("input JSON is required");
    }
    if (Buffer.byteLength(text, "utf8") > INPUT_MAX_BYTES) {
        throw new Error(`input exceeds ${INPUT_MAX_BYTES} bytes`);
    }
    try {
        return JSON.parse(text);
    } catch {
        throw new Error("input must contain valid JSON");
    }
}

/**
 * 创建并校验当前仓库的决定事件
 * @returns 完整决定事件
 */
function eventFromInput() {
    return createDecision(readInput(), {branch: currentBranch()});
}

/**
 * 输出一行 JSON
 * @param value 待输出值
 */
function output(value: unknown): void {
    process.stdout.write(`${JSON.stringify(value)}\n`);
}

/**
 * 标记模型读取的决定文本字段
 * @param rows 当前有效决定
 * @returns 保持结构不变的安全输出
 */
function datamarkRows(rows: readonly ActiveDecision[]): Array<Record<string, unknown>> {
    return rows.map((decision) => {
        const marked: Record<string, unknown> = {...decision};
        for (const field of DATAMARK_FIELDS) {
            if (typeof marked[field] === "string") {
                marked[field] = datamark(marked[field]);
            }
        }
        return marked;
    });
}

/**
 * 解析读取命令的作用域参数
 * @param args 命令参数
 * @returns 当前分支和可选问题
 */
function readContext(args: readonly string[]): {branch?: string; issue?: string} {
    const issueIndex = args.indexOf("--issue");
    return {
        branch: currentBranch(),
        issue: issueIndex >= 0 ? args[issueIndex + 1] : undefined,
    };
}

/**
 * 解析命令并执行决定日志操作
 * @param args 命令行参数
 * @returns 进程退出码
 */
export function dispatchDecision(args: readonly string[]): number {
    const command = args[0] ?? "";
    const paths: DecisionPaths = decisionPaths(stateRoot(), deriveSlug());
    try {
        switch (command) {
            case "write": {
                const event = eventFromInput();
                appendEvent(paths, event);
                output(event);
                return 0;
            }
            case "supersede": {
                const targetId = args[1] ?? "";
                const replacement = eventFromInput();
                replacement.supersedes = targetId;
                supersedeDecision(paths, replacement, targetId);
                output(replacement);
                return 0;
            }
            case "redact": {
                const event = createReference("redact", args[1] ?? "");
                appendEvent(paths, event);
                output(event);
                return 0;
            }
            case "recent": {
                const rows = filterByScope(readActive(paths), readContext(args.slice(1)))
                    .sort((left, right) => right.date.localeCompare(left.date))
                    .slice(0, 5);
                output(datamarkRows(rows));
                return 0;
            }
            case "search": {
                const query = (args[1] ?? "").trim().toLowerCase();
                if (!query) {
                    throw new Error("search query is required");
                }
                const rows = filterByScope(readActive(paths), readContext(args.slice(2)))
                    .filter((decision) => [
                        decision.decision,
                        decision.rationale,
                        decision.alternatives_considered,
                    ].filter((value): value is string => typeof value === "string")
                        .some((value) => value.toLowerCase().includes(query)))
                    .sort((left, right) => right.date.localeCompare(left.date));
                output(datamarkRows(rows));
                return 0;
            }
            case "read-active":
                output(datamarkRows(readActive(paths)));
                return 0;
            case "rebuild":
                output(rebuildSnapshot(paths));
                return 0;
            case "compact":
                output(compactDecisions(paths));
                return 0;
            default:
                throw new Error(
                    "usage: parax-decision.ts <write|supersede|redact|recent|search|read-active|rebuild|compact>",
                );
        }
    } catch (error) {
        process.stderr.write(`parax-decision: ${(error as Error).message}\n`);
        return 1;
    }
}

if (import.meta.main) {
    process.exitCode = dispatchDecision(process.argv.slice(2));
}
