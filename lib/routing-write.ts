/**
 * @fileoverview 严格解析并以并发安全方式写入宿主路由规则
 */
import {
    chmodSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
import {routingBlockForHost, type RoutingHost} from "./routing-rules.ts";

// 宿主指令文件允许的最大字节数
const MAX_ROUTING_DOCUMENT_BYTES = 1024 * 1024;
// 原子替换中断后可能留下的临时文件后缀
const ROUTING_TEMP_SUFFIX = /^.+\.md\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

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
    global: RoutingReadResult;
    project: RoutingReadResult;
    effective: "global" | "project" | null;
}

interface MarkdownHeading {
    index: number;
    level: number;
    title: string;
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
    if (!isAbsolute(root) || resolve(root) !== root) {
        throw new Error(`routing instruction root must be an absolute canonical path: ${root}`);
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
    if (!isAbsolute(projectRoot) || resolve(projectRoot) !== projectRoot) {
        throw new Error(`project root must be an absolute canonical path: ${projectRoot}`);
    }
    return join(projectRoot, host === "codex" ? "AGENTS.md" : "CLAUDE.md");
}

/**
 * 校验并规范路由规则正文
 * @param host 目标宿主
 * @param content 待写入的 Markdown
 * @returns 不含结尾换行的路由规则
 */
function routingBlock(host: RoutingHost, content: string): string {
    const normalized = content.replaceAll("\r\n", "\n").trim();
    const expected = routingBlockForHost(host);
    if (normalized !== expected) {
        throw new Error(`routing block does not match the canonical ${host} rules`);
    }
    return expected;
}

/**
 * 收集代码围栏外的 Markdown 标题
 * @param content Markdown 正文
 * @returns 标题及围栏是否闭合
 */
function markdownHeadings(content: string): {headings: MarkdownHeading[]; balanced: boolean} {
    const headings: MarkdownHeading[] = [];
    let fence: {char: string; length: number} | null = null;
    for (const [index, line] of content.split("\n").entries()) {
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker) {
            const token = marker[1]!;
            if (fence === null) {
                fence = {char: token[0]!, length: token.length};
            } else if (
                token[0] === fence.char
                && token.length >= fence.length
                && marker[2]!.trim() === ""
            ) {
                fence = null;
            }
            continue;
        }
        if (fence !== null) {
            continue;
        }
        const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
        if (heading) {
            headings.push({index, level: heading[1]!.length, title: heading[2]!});
        }
    }
    return {headings, balanced: fence === null};
}

/**
 * 严格解码宿主指令文件
 * @param path 指令文件路径
 * @returns Markdown 正文
 */
function readDocument(path: string): string {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`routing instruction path is not a regular file: ${path}`);
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength > MAX_ROUTING_DOCUMENT_BYTES) {
        throw new Error(`routing instructions exceed the 1 MiB limit at ${path}`);
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`routing instructions are not valid UTF-8 at ${path}`);
    }
    if (content.includes("\0") || content.includes("\r")) {
        throw new Error(`routing instructions contain invalid bytes at ${path}`);
    }
    if (content !== "" && (!content.endsWith("\n") || content.endsWith("\n\n"))) {
        throw new Error(`routing instructions must end with exactly one newline at ${path}`);
    }
    return content;
}

/**
 * 检查宿主指令中的固定路由节点
 * @param path 指令文件路径
 * @param host 目标宿主
 * @returns 缺失或有效状态
 */
export function readRoutingInstructions(
    path: string,
    host: RoutingHost,
): RoutingReadResult {
    let content: string;
    try {
        content = readDocument(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return {path, routing: "absent"};
        }
        throw error;
    }
    const state = markdownHeadings(content);
    if (!state.balanced) {
        throw new Error(`routing instructions contain an unclosed Markdown fence at ${path}`);
    }
    const matches = state.headings.filter((heading) =>
        heading.level === 2 && heading.title === "Skill routing"
    );
    if (matches.length === 0) {
        return {path, routing: "absent"};
    }
    if (matches.length !== 1) {
        throw new Error(`routing instructions contain duplicate Skill routing sections at ${path}`);
    }

    const start = matches[0]!.index;
    const nextHeading = state.headings.find((heading) =>
        heading.level === 2 && heading.index > start
    );
    const lines = content.split("\n");
    const end = nextHeading?.index ?? lines.length - 1;
    let sectionEnd = end;
    let blankLines = 0;
    while (sectionEnd > start && lines[sectionEnd - 1] === "") {
        blankLines++;
        sectionEnd--;
    }
    const section = lines.slice(start, sectionEnd).join("\n");
    if (section !== routingBlockForHost(host)) {
        throw new Error(`routing section does not match the canonical ${host} rules at ${path}`);
    }
    if (nextHeading !== undefined && blankLines !== 1) {
        throw new Error(`routing section boundary is not canonical at ${path}`);
    }
    return {path, routing: "valid"};
}

/**
 * 清理中断后留下的已知原子临时文件
 * @param path 正式指令文件路径
 */
function cleanupRoutingTemps(path: string): void {
    const directory = dirname(path);
    for (const name of readdirSync(directory)) {
        if (ROUTING_TEMP_SUFFIX.test(name) && name.startsWith(`${basename(path)}.`)) {
            rmSync(join(directory, name), {force: true});
        }
    }
}

/**
 * 在文件锁内幂等追加固定路由规则
 * @param path 正式指令文件路径
 * @param host 目标宿主
 * @param content 路由规则 Markdown
 * @returns 文件路径和是否发生写入
 */
function writeRoutingAtPath(
    path: string,
    host: RoutingHost,
    content: string,
): RoutingWriteResult {
    const block = routingBlock(host, content);
    return withFileLock(path, "routing instructions", () => {
        mkdirSync(dirname(path), {recursive: true, mode: 0o700});
        cleanupRoutingTemps(path);
        const state = readRoutingInstructions(path, host);
        if (state.routing === "valid") {
            return {changed: false, path};
        }
        const existed = (() => {
            try {
                return lstatSync(path);
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                    return null;
                }
                throw error;
            }
        })();
        const existing = existed === null ? "" : readDocument(path);
        const next = existing === "" ? `${block}\n` : `${existing}\n${block}\n`;
        const mode = existed === null ? 0o600 : existed.mode & 0o777;
        writeFileAtomic(path, next, mode);
        chmodSync(path, mode);
        if (readRoutingInstructions(path, host).routing !== "valid") {
            throw new Error(`routing instructions failed strict readback at ${path}`);
        }
        return {changed: true, path};
    });
}

/**
 * 写入宿主全局路由规则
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
    return writeRoutingAtPath(routingInstructionPath(host, env), host, content);
}

/**
 * 写入宿主项目路由规则
 * @param host 目标宿主
 * @param projectRoot 项目根目录
 * @param content 路由规则 Markdown
 * @returns 文件路径和是否发生写入
 */
export function writeProjectRoutingInstructions(
    host: RoutingHost,
    projectRoot: string,
    content: string,
): RoutingWriteResult {
    return writeRoutingAtPath(
        projectRoutingInstructionPath(host, projectRoot),
        host,
        content,
    );
}

/**
 * 严格检查全局和项目路由规则
 * @param host 目标宿主
 * @param projectRoot 项目根目录
 * @param env 路径环境变量
 * @returns 两处状态和生效来源
 */
export function inspectRoutingInstructions(
    host: RoutingHost,
    projectRoot: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): RoutingStatusResult {
    const global = readRoutingInstructions(routingInstructionPath(host, env), host);
    const project = readRoutingInstructions(
        projectRoutingInstructionPath(host, projectRoot),
        host,
    );
    return {
        global,
        project,
        effective: global.routing === "valid"
            ? "global"
            : project.routing === "valid" ? "project" : null,
    };
}
