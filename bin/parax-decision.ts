#!/usr/bin/env bun
/**
 * @fileoverview 提供项目决定日志的写入、读取和维护命令
 */

import {readFileSync} from "node:fs";

import {
    appendEvent,
    compactDecisions,
    createDecision,
    createReference,
    datamarkRows,
    filterByScope,
    readActive,
} from "../lib/services/decision-log.ts";
import {assertAbsoluteStateRoot, deriveProjectIdentity, paraxStateRoot} from "../lib/config/settings.ts";
import {gitOutput} from "../lib/git-repo.ts";

/**
 * 读取当前分支名称
 * @returns 分支名称，不在任何分支上时为 HEAD，不在 Git 仓库中时为空值
 */
function currentBranch(): string | undefined {
    return gitOutput(["branch", "--show-current"])
        || gitOutput(["rev-parse", "--abbrev-ref", "HEAD"])
        || undefined;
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
function dispatchDecision(args: readonly string[]): number {
    const command = args[0] ?? "";
    try {
        assertAbsoluteStateRoot();
        const root = paraxStateRoot();
        const {slug, gitRemote} = deriveProjectIdentity();
        switch (command) {
            case "write": {
                const event = eventFromInput();
                appendEvent(root, slug, event, undefined, gitRemote);
                output(event);
                return 0;
            }
            case "supersede": {
                const targetId = args[1] ?? "";
                const replacement = eventFromInput();
                appendEvent(root, slug, replacement, targetId, gitRemote);
                output(replacement);
                return 0;
            }
            case "redact": {
                const event = createReference("redact", args[1] ?? "");
                appendEvent(root, slug, event, undefined, gitRemote);
                output(event);
                return 0;
            }
            case "recent": {
                const rows = filterByScope(readActive(root, slug), readContext(args.slice(1)))
                    .sort((left, right) => right.date.localeCompare(left.date))
                    .slice(0, 5);
                output(datamarkRows(rows));
                return 0;
            }
            case "search": {
                const query = (args[1] ?? "").trim().toLowerCase();
                if (!query) {
                    process.stderr.write("parax-decision: search query is required\n");
                    return 1;
                }
                const rows = filterByScope(readActive(root, slug), readContext(args.slice(2)))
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
                output(datamarkRows(readActive(root, slug)));
                return 0;
            case "compact":
                output(compactDecisions(root, slug));
                return 0;
            default:
                process.stderr.write(
                    "parax-decision: usage: parax-decision.ts <write|supersede|redact|recent|search|read-active|compact>\n",
                );
                return 1;
        }
    } catch (error) {
        process.stderr.write(`parax-decision: ${(error as Error).message}\n`);
        return 1;
    }
}

if (import.meta.main) {
    process.exitCode = dispatchDecision(process.argv.slice(2));
}
