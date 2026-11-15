/**
 * @fileoverview 检查宿主指令文件里有没有 Skill 路由一节，没有时把固定规则接到全局指令文件末尾
 */
import {appendFileSync, mkdirSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, isAbsolute, join} from "node:path";

import type {RoutingHost} from "./routing-rules.ts";

// 路由一节的固定标题
const ROUTING_HEADING = "## Skill routing";

/**
 * 路由规则写入结果
 */
export interface RoutingWriteResult {
    changed: boolean;
    path: string;
}

/**
 * 路由规则读取状态
 */
export interface RoutingReadResult {
    path: string;
    routing: "absent" | "valid";
}

/**
 * 路由规则检查结果
 */
export interface RoutingStatusResult {
    global?: RoutingReadResult;
    project?: RoutingReadResult;
    effective: "global" | "project" | null;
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
    const root = host === "codex"
        ? env.CODEX_HOME?.trim() || join(home, ".codex")
        : env.CLAUDE_CONFIG_DIR?.trim() || join(home, ".claude");
    if (!isAbsolute(root)) {
        throw new Error(`routing instruction root must be an absolute path: ${root}`);
    }
    return join(root, host === "codex" ? "AGENTS.md" : "CLAUDE.md");
}

/**
 * 返回宿主项目指令文件路径
 * @param host 目标宿主
 * @param projectRoot 项目根目录
 * @returns 项目指令文件路径
 */
export function projectRoutingInstructionPath(
    host: RoutingHost,
    projectRoot: string,
): string {
    return join(projectRoot, host === "codex" ? "AGENTS.md" : "CLAUDE.md");
}

/**
 * 读取宿主指令文件
 * @param path 指令文件路径
 * @returns 文件正文；文件不存在时为 null
 */
function readText(path: string): string | null {
    let bytes: Buffer;
    try {
        bytes = readFileSync(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    try {
        return new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`routing instructions are not valid UTF-8 at ${path}`);
    }
}

/**
 * 检查宿主指令文件里有没有 Skill 路由一节
 * @param path 指令文件路径
 * @returns 缺失或已有状态
 */
export function readRoutingInstructions(path: string): RoutingReadResult {
    const content = readText(path);
    if (content === null || !content.includes(ROUTING_HEADING)) {
        return {path, routing: "absent"};
    }
    return {path, routing: "valid"};
}

/**
 * 把固定路由规则接到宿主全局指令文件末尾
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
    const existing = readText(path);
    if (existing !== null && existing.includes(ROUTING_HEADING)) {
        return {changed: false, path};
    }
    mkdirSync(dirname(path), {recursive: true, mode: 0o700});
    appendFileSync(path, `${existing ? "\n" : ""}${content}\n`, {mode: 0o600});
    if (readRoutingInstructions(path).routing !== "valid") {
        throw new Error(`routing instructions failed readback at ${path}`);
    }
    return {changed: true, path};
}

/**
 * 检查全局和项目路由规则
 * @param host 目标宿主
 * @param projectRoot 项目根目录
 * @param env 路径环境变量
 * @returns 已读来源的状态和生效来源
 */
export function inspectRoutingInstructions(
    host: RoutingHost,
    projectRoot: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): RoutingStatusResult {
    const result: RoutingStatusResult = {effective: null};
    const errors: string[] = [];
    for (const source of ["global", "project"] as const) {
        try {
            const path = source === "global"
                ? routingInstructionPath(host, env)
                : projectRoutingInstructionPath(host, projectRoot);
            result[source] = readRoutingInstructions(path);
        } catch (error) {
            errors.push((error as Error).message);
            continue;
        }
        if (result[source].routing === "valid") {
            result.effective = source;
            for (const error of errors) {
                console.error(error);
            }
            return result;
        }
    }
    if (errors.length > 0) {
        throw new Error(errors.join("\n"));
    }
    return result;
}
