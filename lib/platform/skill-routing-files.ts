/**
 * @fileoverview 检查宿主路由，按授权追加用户规则或报告插件托管状态
 */
import {appendFileSync, mkdirSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, isAbsolute, join, resolve} from "node:path";

import {missingRoutingInvocations, type RoutingHost} from "./skill-routing-rules.ts";

/**
 * 路由规则写入结果
 */
interface RoutingWriteResult {
    changed: boolean;
    managedBy?: "plugin";
    missing?: string[];
    path: string;
}

/**
 * 路由规则读取状态
 */
interface RoutingReadResult {
    path: string;
    routing: "absent" | "valid";
    missing?: string[];
}

/**
 * 路由规则检查结果
 */
interface RoutingStatusResult {
    global?: RoutingReadResult;
    project?: RoutingReadResult;
    effective: "global" | "project" | null;
}

/**
 * 取显式 Codex 配置目录或用户目录下的默认位置
 * @param home 用户主目录
 * @param env 宿主环境变量
 */
export function codexHomeDir(home: string, env: Readonly<NodeJS.ProcessEnv>): string {
    return env.CODEX_HOME?.trim() || join(home, ".codex");
}

/**
 * 解析宿主配置根目录，空值使用默认目录
 * @param host 目标宿主
 * @param env 路径环境变量
 */
export function hostConfigRoot(host: RoutingHost, env: Readonly<NodeJS.ProcessEnv> = process.env): string {
    const home = env.HOME || homedir();
    let root: string;
    if (host === "agy") {
        root = env.GEMINI_HOME?.trim() || join(home, ".gemini");
    } else if (host === "codex") {
        root = codexHomeDir(home, env);
    } else {
        root = env.CLAUDE_CONFIG_DIR?.trim() || join(home, ".claude");
    }
    if (!isAbsolute(root)) {
        throw new Error(`host configuration root must be an absolute path: ${root}`);
    }
    return resolve(root);
}

/**
 * 优先使用显式技能目录，否则在 Codex 配置目录下发现技能
 * @param home 已解析的 Codex 配置目录，探测时按需读取
 */
export function codexSkillsRoot(home?: string): string {
    const root = process.env.PARAX_SKILLS_ROOT?.trim() || join(home ?? hostConfigRoot("codex"), "skills");
    if (!isAbsolute(root)) {
        throw new Error(`PARAX_SKILLS_ROOT must be an absolute path: ${root}`);
    }
    return resolve(root);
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
    const root = hostConfigRoot(host, env);
    if (host === "agy") {
        return join(root, "config/plugins/parax/rules/AGENTS.md");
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
    return join(projectRoot, host === "claude" ? "CLAUDE.md" : "AGENTS.md");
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
 * 检查已有路由节，保留用户自定规则并列出缺项
 * @param host 目标宿主
 * @param content 指令文件正文
 */
function routingSection(host: RoutingHost, content: string | null): string[] | null {
    // 只在真正的一级和二级标题处分节，跳过代码示例和引用
    const sections = Bun.markdown.render(content ?? "", {
        heading: (title, {level}) => level <= 2 ? `\0${"#".repeat(level)} ${title}\n` : `${title}\n`,
        code: () => "",
        blockquote: () => "",
        listItem: (text) => `${text}\n`,
        td: (text) => `${text}\n`,
        paragraph: (text) => `${text}\n`,
    }).split("\0");
    const section = sections.slice(1).find((part) => /^## Skill routing\b/.test(part));
    return section === undefined ? null : missingRoutingInvocations(host, section.slice(section.indexOf("\n") + 1));
}

/**
 * 读取宿主路由状态
 * @param path 指令文件路径
 * @param host 目标宿主
 */
export function readRoutingInstructions(path: string, host: RoutingHost): RoutingReadResult {
    const missing = routingSection(host, readText(path));
    if (missing === null) {
        return {path, routing: "absent"};
    }
    return {path, routing: "valid", ...(missing.length ? {missing} : {})};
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
    if (host === "agy") {
        return {changed: false, path, managedBy: "plugin"};
    }
    const existing = readText(path);
    const missing = routingSection(host, existing);
    if (missing !== null) {
        return {changed: false, path, ...(missing.length ? {missing} : {})};
    }
    const addition = `${existing ? "\n" : ""}${content}\n`;
    if (routingSection(host, (existing ?? "") + addition) === null) {
        throw new Error(`routing instructions would not be visible at ${path}`);
    }
    mkdirSync(dirname(path), {recursive: true, mode: 0o700});
    appendFileSync(path, addition, {mode: 0o600});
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
            result[source] = readRoutingInstructions(path, host);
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
        if (host === "agy" && result.global?.routing === "absent") {
            errors.push(`Missing plugin routing at ${result.global.path}. Run parax setup --host agy to repair it.`);
        }
        throw new Error(errors.join("\n"));
    }
    return result;
}
