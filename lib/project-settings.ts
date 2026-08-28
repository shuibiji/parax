/**
 * @fileoverview 管理项目设置和固定产物路径
 */
import {existsSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

import {DEFAULT_PROTECTED_BRANCHES} from "./branch-policy.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 支持的分支命名模式
export const BRANCH_NAMING_MODES = ["ask", "smart"] as const;
export type BranchNamingMode = (typeof BRANCH_NAMING_MODES)[number];

/**
 * 解析当前支持的分支命名模式
 * @param value 待解析值
 * @returns 有效模式或空值
 */
export function normalizeBranchNamingMode(value: unknown): BranchNamingMode | undefined {
    return value === "ask" || value === "smart" ? value : undefined;
}

/**
 * 项目级分支命名设置
 */
export interface BranchNamingSettings {
    mode: BranchNamingMode;
    pattern?: string;
}

/**
 * 项目设置文件支持的字段
 */
export interface ProjectSettings {
    version?: 1;
    branch_naming?: BranchNamingSettings;
    base_branch?: string;
    protected_branches?: string[];
}

/**
 * 项目分支策略解析结果
 */
export interface ResolvedBranchSettings {
    naming: BranchNamingSettings;
    baseBranch?: string;
    protectedBranches: string[];
}

/**
 * 项目协作文件和状态产物的固定路径
 */
export interface CollaborationPaths {
    root: string;
    todos: string;
    designSystem: string;
    planDir: string;
    reviewDir: string;
}

/**
 * 返回 ParaX 状态根目录
 * @param env 路径环境变量
 * @returns 状态根目录
 */
export function paraxStateRoot(env: Readonly<NodeJS.ProcessEnv> = process.env): string {
    return resolve(env.PARAX_STATE_ROOT ?? join(env.HOME ?? homedir(), ".parax"));
}

/**
 * 校验项目标识并返回目录名
 * @param slug 项目标识
 * @returns 安全项目标识
 */
function safeSlug(slug: string): string {
    if (!/^[A-Za-z0-9._-]+$/.test(slug) || /^\.+$/.test(slug)) {
        throw new Error(`invalid project slug: ${slug}`);
    }
    return slug;
}

/**
 * 返回项目设置文件路径
 * @param slug 项目标识
 * @param env 路径环境变量
 * @returns slug 状态目录中的配置路径
 */
export function projectConfigPath(
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
    return join(paraxStateRoot(env), "projects", safeSlug(slug), "config.json");
}

/**
 * 判断值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 解析并校验已存储的项目设置
 * @param value 待解析值
 * @param source 设置来源路径
 * @returns 已校验项目设置
 */
function parseProjectSettings(value: unknown, source: string): ProjectSettings {
    if (!isRecord(value)) {
        throw new Error(`invalid project settings in ${source}: expected an object`);
    }
    const allowed = new Set(["version", "branch_naming", "base_branch", "protected_branches"]);
    for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
            throw new Error(`invalid project settings in ${source}: unknown field ${key}`);
        }
    }
    if (value.version !== 1) {
        throw new Error(`invalid project settings in ${source}: version must be 1`);
    }

    let branchNaming: BranchNamingSettings | undefined;
    if (value.branch_naming !== undefined) {
        if (!isRecord(value.branch_naming)) {
            throw new Error(`invalid project settings in ${source}: invalid branch_naming`);
        }
        const mode = normalizeBranchNamingMode(value.branch_naming.mode);
        const pattern = value.branch_naming.pattern;
        if (!mode) {
            throw new Error(`invalid project settings in ${source}: invalid branch naming mode`);
        }
        if (pattern !== undefined && (typeof pattern !== "string" || !pattern.trim())) {
            throw new Error(`invalid project settings in ${source}: invalid branch naming pattern`);
        }
        branchNaming = {
            mode,
            ...(typeof pattern === "string" ? {pattern} : {}),
        };
    }
    if (value.base_branch !== undefined && (typeof value.base_branch !== "string" || !value.base_branch.trim())) {
        throw new Error(`invalid project settings in ${source}: invalid base_branch`);
    }
    if (
        value.protected_branches !== undefined
        && (
            !Array.isArray(value.protected_branches)
            || value.protected_branches.some((item) => typeof item !== "string" || !item.trim())
        )
    ) {
        throw new Error(`invalid project settings in ${source}: invalid protected_branches`);
    }

    return {
        version: 1,
        ...(branchNaming ? {branch_naming: branchNaming} : {}),
        ...(typeof value.base_branch === "string" ? {base_branch: value.base_branch} : {}),
        ...(Array.isArray(value.protected_branches)
            ? {protected_branches: value.protected_branches as string[]}
            : {}),
    };
}

/**
 * 读取项目设置文件
 * @param path 设置文件路径
 * @returns 已校验设置或空设置
 */
export function readProjectSettings(path: string): ProjectSettings {
    if (!existsSync(path)) {
        return {};
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
        throw new Error(`invalid project settings in ${path}: ${(error as Error).message}`);
    }
    return parseProjectSettings(parsed, path);
}

/**
 * 原子合并项目设置
 * @param slug 项目标识
 * @param patch 待合并字段
 * @param env 路径环境变量
 * @returns 文件是否发生变化
 */
export function writeProjectSettings(
    slug: string,
    patch: ProjectSettings,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): {changed: boolean; path: string} {
    const path = projectConfigPath(slug, env);
    return withFileLock(path, "project settings", () => {
        const before = existsSync(path) ? readFileSync(path, "utf8") : "";
        const current = readProjectSettings(path);
        const next = parseProjectSettings({...current, ...patch, version: 1}, path);
        const content = `${JSON.stringify(next, null, 2)}\n`;
        if (before === content) {
            return {changed: false, path};
        }
        writeFileAtomic(path, content);
        return {changed: true, path};
    });
}

/**
 * 读取全局配置字段
 * @param env 路径环境变量
 * @param key 配置字段
 * @returns 字段值或空值
 */
function globalSetting(env: Readonly<NodeJS.ProcessEnv>, key: string): unknown {
    const path = join(paraxStateRoot(env), "config.json");
    if (!existsSync(path)) {
        return undefined;
    }
    try {
        const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
        return isRecord(parsed) ? parsed[key] : undefined;
    } catch {
        return undefined;
    }
}

/**
 * 解析项目当前分支策略
 * @param slug 项目标识
 * @param env 路径环境变量
 * @returns 生效的命名和保护设置
 */
export function resolveBranchSettings(
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ResolvedBranchSettings {
    const project = readProjectSettings(projectConfigPath(slug, env));
    const globalMode = normalizeBranchNamingMode(globalSetting(env, "branch_naming_default"));
    return {
        naming: project.branch_naming ?? {mode: globalMode ?? "ask"},
        ...(project.base_branch ? {baseBranch: project.base_branch} : {}),
        protectedBranches: [...new Set([
            ...DEFAULT_PROTECTED_BRANCHES,
            ...(project.protected_branches ?? []),
        ])],
    };
}

/**
 * 解析项目协作文件和状态产物路径
 * @param projectRoot 项目根目录
 * @param slug 项目标识
 * @param env 路径环境变量
 * @returns 固定产物路径
 */
export function collaborationPaths(
    projectRoot: string,
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): CollaborationPaths {
    const root = join(paraxStateRoot(env), "projects", safeSlug(slug));
    const project = resolve(projectRoot);
    return {
        root,
        todos: join(project, "TODOS.md"),
        designSystem: join(project, "DESIGN.md"),
        planDir: root,
        reviewDir: root,
    };
}
