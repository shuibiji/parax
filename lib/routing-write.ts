/**
 * @fileoverview 以并发安全方式写入宿主全局路由规则
 */
import {existsSync, readFileSync, realpathSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
import type {RoutingHost} from "./routing-rules.ts";

/**
 * 路由规则写入结果
 */
export interface RoutingWriteResult {
    changed: boolean;
    path: string;
}

/**
 * 返回宿主全局指令文件路径
 * @param host 目标宿主
 * @param env 路径环境变量
 * @returns 全局指令文件路径
 */
export function routingInstructionPath(
    host: RoutingHost,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
    const home = env.HOME ?? homedir();
    return host === "codex"
        ? join(env.CODEX_HOME?.trim() || join(home, ".codex"), "AGENTS.md")
        : join(env.CLAUDE_CONFIG_DIR?.trim() || join(home, ".claude"), "CLAUDE.md");
}

/**
 * 校验并规范路由规则正文
 * @param content 待写入的 Markdown
 * @returns 以单个换行结尾的路由规则
 */
function routingBlock(content: string): string {
    const normalized = content.replaceAll("\r\n", "\n").trim();
    const headings = normalized.match(/^## Skill routing$/gm) ?? [];
    if (!normalized.startsWith("## Skill routing\n") || headings.length !== 1) {
        throw new Error("routing block must contain exactly one leading ## Skill routing heading");
    }
    if (normalized.includes("\0")) {
        throw new Error("routing block contains a null byte");
    }
    return `${normalized}\n`;
}

/**
 * 在文件锁内幂等追加宿主全局路由规则
 * @param host 目标宿主
 * @param content 路由规则 Markdown
 * @param env 路径环境变量
 * @returns 文件路径和是否发生写入
 */
export function writeRoutingInstructions(
    host: RoutingHost,
    content: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): RoutingWriteResult {
    const path = routingInstructionPath(host, env);
    const block = routingBlock(content);
    const transactionPath = existsSync(path) ? realpathSync(path) : path;
    return withFileLock(transactionPath, "routing instructions", () => {
        const existed = existsSync(transactionPath);
        const existing = existed ? readFileSync(transactionPath, "utf8") : "";
        if (existing.includes("## Skill routing")) {
            return {changed: false, path};
        }
        let separator = "";
        if (existing.length > 0 && !existing.endsWith("\n")) {
            separator = "\n\n";
        } else if (existing.length > 0 && !existing.endsWith("\n\n")) {
            separator = "\n";
        }
        const mode = existed ? statSync(transactionPath).mode : undefined;
        writeFileAtomic(transactionPath, `${existing}${separator}${block}`, mode);
        return {changed: true, path};
    });
}
