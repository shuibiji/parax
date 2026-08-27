/**
 * @fileoverview 生成、定位并写入 Claude Code 与 Codex 的 Skill 路由配置
 */
import {randomUUID} from "node:crypto";
import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {homedir} from "node:os";
import {dirname, join, resolve} from "node:path";

// 支持路由配置的宿主
export const ROUTING_HOSTS = ["claude", "codex"] as const;
// 支持的路由配置层级
export const ROUTING_SCOPES = ["project", "global"] as const;
export type RoutingHost = (typeof ROUTING_HOSTS)[number];
export type RoutingScope = (typeof ROUTING_SCOPES)[number];
export type InstalledRoutingScope = RoutingScope | "none";

// 用户意图与公开 Skill 命令的路由关系
export const ROUTING_RULES: readonly (readonly [intent: string, skill: string])[] = [
    ["New requirement / break down a feature", "plan"],
    ["Review a plan / full plan-review pipeline", "autoplan"],
    ["Acceptance cases / BDD scenarios for a plan", "plan-case"],
    ["Write the code / build it", "implement"],
    ["Code review / check my diff", "review"],
    ["Ship / deploy / open a PR", "ship"],
    ["Search or prune what past sessions recorded", "learn"],
];

// ParaX 路由块起始标记
const ROUTING_START = "<!-- parax:routing:start -->";
// ParaX 路由块结束标记
const ROUTING_END = "<!-- parax:routing:end -->";

/**
 * 生成可写入宿主指令文件的路由段落
 * @param host 目标宿主
 * @returns 带所有权标记的 Markdown 路由段落
 */
export function routingBlock(host: RoutingHost): string {
    const rules = ROUTING_RULES.map(([intent, skill]) => {
        const invocation = host === "codex" ? `$parax-${skill}` : `/parax:${skill}`;
        return `- ${intent} → invoke ${invocation}`;
    }).join("\n");
    return `${ROUTING_START}
## Skill routing

When the user's request matches an available skill, ALWAYS invoke the exact named parax skill using the Skill tool as your FIRST action. Do NOT answer directly, do NOT use other tools first, and do NOT substitute a similarly named built-in skill.

Key routing rules:
${rules}
${ROUTING_END}`;
}

/**
 * 返回指定宿主和层级的指令文件
 * @param host 目标宿主
 * @param scope 路由配置层级
 * @param projectRoot 项目根目录
 * @param env 路径环境变量
 * @returns CLAUDE.md 或 AGENTS.md 的绝对路径
 */
export function routingInstructionFile(
    host: RoutingHost,
    scope: RoutingScope,
    projectRoot: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
    if (scope === "project") {
        return join(resolve(projectRoot), host === "claude" ? "CLAUDE.md" : "AGENTS.md");
    }
    const home = resolve(env.HOME ?? homedir());
    if (host === "claude") {
        return join(resolve(env.CLAUDE_CONFIG_DIR ?? join(home, ".claude")), "CLAUDE.md");
    }
    return join(resolve(env.CODEX_HOME ?? join(home, ".codex")), "AGENTS.md");
}

/**
 * 判断指令文件是否已经包含 ParaX 路由
 * @param file 指令文件路径
 * @returns 是否存在当前标记或旧版 ParaX 路由段落
 */
export function hasParaxRouting(file: string): boolean {
    if (!existsSync(file)) {
        return false;
    }
    try {
        const content = readFileSync(file, "utf8");
        return content.includes(ROUTING_START)
            || (content.includes("## Skill routing") && /\/parax(?::|-)(?:plan|autoplan)\b/.test(content));
    } catch {
        return false;
    }
}

/**
 * 解析当前项目实际生效的 ParaX 路由层级
 * @param host 目标宿主
 * @param projectRoot 项目根目录
 * @param env 路径环境变量
 * @returns project 优先，其次 global，否则 none
 */
export function installedRoutingScope(
    host: RoutingHost,
    projectRoot: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): InstalledRoutingScope {
    if (hasParaxRouting(routingInstructionFile(host, "project", projectRoot, env))) {
        return "project";
    }
    return hasParaxRouting(routingInstructionFile(host, "global", projectRoot, env))
        ? "global"
        : "none";
}

/**
 * 校验已经生成的项目标识
 * @param slug 项目标识
 * @returns 安全标识或 unknown
 */
function safeProjectSlug(slug: string): string {
    return /^[A-Za-z0-9._-]+$/.test(slug) && !/^\.+$/.test(slug) ? slug : "unknown";
}

/**
 * 返回当前项目的路由拒绝标记路径
 * @param host 目标宿主
 * @param slug 项目标识
 * @param env 状态目录环境变量
 * @returns 项目级拒绝标记绝对路径
 */
export function projectRoutingDeclineFile(
    host: RoutingHost,
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
    const home = resolve(env.HOME ?? homedir());
    const stateRoot = resolve(env.PARAX_STATE_ROOT ?? join(home, ".parax"));
    return join(stateRoot, "projects", safeProjectSlug(slug), `routing-declined-${host}`);
}

/**
 * 判断当前项目是否拒绝过路由提议
 * @param host 目标宿主
 * @param slug 项目标识
 * @param env 状态目录环境变量
 * @returns 项目级拒绝标记是否存在
 */
export function projectRoutingDeclined(
    host: RoutingHost,
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): boolean {
    return existsSync(projectRoutingDeclineFile(host, slug, env));
}

/**
 * 原子替换一个文本文件并保留已有权限
 * @param file 目标文件
 * @param content 完整文本
 */
function writeTextAtomic(file: string, content: string): void {
    const existingMode = existsSync(file) ? statSync(file).mode & 0o777 : 0o600;
    const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(file), {recursive: true});
        writeFileSync(temp, content, {encoding: "utf8", mode: existingMode});
        renameSync(temp, file);
        chmodSync(file, existingMode);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
}

/**
 * 把 ParaX 路由段落写入指定宿主和层级
 * @param host 目标宿主
 * @param scope 路由配置层级
 * @param projectRoot 项目根目录
 * @param env 路径环境变量
 * @returns 写入状态和目标路径
 */
export function installRoutingBlock(
    host: RoutingHost,
    scope: RoutingScope,
    projectRoot: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): {status: "created" | "updated" | "present"; file: string} {
    const file = routingInstructionFile(host, scope, projectRoot, env);
    if (existsSync(file) && !lstatSync(file).isFile()) {
        throw new Error(`routing target is not a regular file: ${file}`);
    }
    const current = existsSync(file) ? readFileSync(file, "utf8") : "";
    const newline = current.includes("\r\n") ? "\r\n" : "\n";
    const block = routingBlock(host).replaceAll("\n", newline);
    const start = current.indexOf(ROUTING_START);
    const endMarker = start < 0 ? -1 : current.indexOf(ROUTING_END, start + ROUTING_START.length);
    if (start >= 0) {
        if (endMarker < 0 || current.indexOf(ROUTING_START, start + ROUTING_START.length) >= 0) {
            throw new Error(`routing target contains an invalid managed block: ${file}`);
        }
        const end = endMarker + ROUTING_END.length;
        if (current.slice(start, end) === block) {
            return {status: "present", file};
        }
        writeTextAtomic(file, `${current.slice(0, start)}${block}${current.slice(end)}`);
        return {status: "updated", file};
    }
    if (hasParaxRouting(file)) {
        throw new Error(`routing target contains legacy ParaX rules without ownership markers: ${file}`);
    }
    let separator = "";
    if (current.length > 0) {
        separator = current.endsWith("\n") ? newline : `${newline}${newline}`;
    }
    writeTextAtomic(file, `${current}${separator}${block}${newline}`);
    return {status: current.length === 0 ? "created" : "updated", file};
}

/**
 * 删除指定宿主和层级的 ParaX 路由块
 * @param host 目标宿主
 * @param scope 路由配置层级
 * @param projectRoot 项目根目录
 * @param env 路径环境变量
 * @returns 删除状态和目标路径
 */
export function removeRoutingBlock(
    host: RoutingHost,
    scope: RoutingScope,
    projectRoot: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): {status: "removed" | "absent"; file: string} {
    const file = routingInstructionFile(host, scope, projectRoot, env);
    if (!existsSync(file)) {
        return {status: "absent", file};
    }
    if (!lstatSync(file).isFile()) {
        throw new Error(`routing target is not a regular file: ${file}`);
    }
    const current = readFileSync(file, "utf8");
    const start = current.indexOf(ROUTING_START);
    if (start < 0) {
        if (hasParaxRouting(file)) {
            throw new Error(`routing target contains legacy ParaX rules without ownership markers: ${file}`);
        }
        return {status: "absent", file};
    }
    const endMarker = current.indexOf(ROUTING_END, start + ROUTING_START.length);
    if (endMarker < 0 || current.indexOf(ROUTING_START, start + ROUTING_START.length) >= 0) {
        throw new Error(`routing target contains an invalid managed block: ${file}`);
    }
    const end = endMarker + ROUTING_END.length;
    const before = current.slice(0, start).trimEnd();
    const after = current.slice(end).trimStart();
    const newline = current.includes("\r\n") ? "\r\n" : "\n";
    let content = "";
    if (before && after) {
        content = `${before}${newline}${newline}${after}`;
    } else if (before) {
        content = `${before}${newline}`;
    } else if (after) {
        content = after;
    }
    writeTextAtomic(file, content);
    return {status: "removed", file};
}

/**
 * 设置或清除当前项目的路由拒绝标记
 * @param host 目标宿主
 * @param slug 项目标识
 * @param declined 是否拒绝路由提议
 * @param env 状态目录环境变量
 */
export function setProjectRoutingDeclined(
    host: RoutingHost,
    slug: string,
    declined: boolean,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): void {
    const file = projectRoutingDeclineFile(host, slug, env);
    if (!declined) {
        rmSync(file, {force: true});
        return;
    }
    writeTextAtomic(file, "declined\n");
}
