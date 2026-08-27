/**
 * @fileoverview 解析项目设置和协作产物路径
 */

import {existsSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

import {DEFAULT_PROTECTED_BRANCHES} from "./branch-policy.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 支持的协作产物范围
export const ARTIFACT_SCOPES = ["local", "shared"] as const;
export type ArtifactScope = (typeof ARTIFACT_SCOPES)[number];

// 支持的分支命名模式
export const BRANCH_NAMING_MODES = ["ask", "smart"] as const;
export type BranchNamingMode = (typeof BRANCH_NAMING_MODES)[number];

/**
 * 将当前或旧版分支命名值归一化
 * @param value 待解析的配置值
 * @returns 当前模式或空值
 */
export function normalizeBranchNamingMode(value: unknown): BranchNamingMode | undefined {
    if (value === "ask" || value === "smart") {
        return value;
    }
    if (value === "conventional" || value === "project") {
        return "smart";
    }
    return undefined;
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
    artifact_scope?: ArtifactScope;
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
 * 协作产物的完整路径集合
 */
export interface CollaborationPaths {
    root: string;
    todos: string;
    designSystem: string;
    planDir: string;
    reviewDir: string;
}

/**
 * 返回 ParaX 本机状态根目录
 * @param env 路径环境变量
 * @returns 本机状态根目录
 */
export function paraxStateRoot(env: Readonly<NodeJS.ProcessEnv> = process.env): string {
    return resolve(env.PARAX_STATE_ROOT ?? join(env.HOME ?? homedir(), ".parax"));
}

/**
 * 校验项目标识并返回安全目录名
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
 * 返回项目本机配置路径
 * @param slug 项目标识
 * @param env 路径环境变量
 * @returns 本机配置文件路径
 */
export function localProjectConfigPath(
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
    return join(paraxStateRoot(env), "projects", safeSlug(slug), "config.json");
}

/**
 * 返回项目共享配置路径
 * @param projectRoot 项目根目录
 * @returns 共享配置文件路径
 */
export function sharedProjectConfigPath(projectRoot: string): string {
    return join(resolve(projectRoot), ".parax", "config.json");
}

/**
 * 检查值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 解析并校验项目设置
 * @param value 待解析值
 * @param source 设置来源路径
 * @returns 已校验项目设置
 */
function parseProjectSettings(value: unknown, source: string): ProjectSettings {
    if (!isRecord(value)) {
        throw new Error(`invalid project settings in ${source}: expected an object`);
    }
    const allowed = new Set([
        "version",
        "artifact_scope",
        "branch_naming",
        "base_branch",
        "protected_branches",
    ]);
    for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
            throw new Error(`invalid project settings in ${source}: unknown field ${key}`);
        }
    }
    if (value.version !== undefined && value.version !== 1) {
        throw new Error(`invalid project settings in ${source}: version must be 1`);
    }
    if (
        value.artifact_scope !== undefined
        && !(ARTIFACT_SCOPES as readonly unknown[]).includes(value.artifact_scope)
    ) {
        throw new Error(`invalid project settings in ${source}: invalid artifact_scope`);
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
        ...(value.version === 1 ? {version: 1 as const} : {}),
        ...(value.artifact_scope === "local" || value.artifact_scope === "shared"
            ? {artifact_scope: value.artifact_scope}
            : {}),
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
 * @param path 设置文件路径
 * @param patch 待合并字段
 * @returns 文件是否发生变化
 */
function writeProjectSettings(
    path: string,
    patch: ProjectSettings,
): {changed: boolean; path: string} {
    return withFileLock(path, "project settings", () => {
        const current = readProjectSettings(path);
        const next = parseProjectSettings({...current, ...patch, version: 1}, path);
        const before = existsSync(path) ? readFileSync(path, "utf8") : "";
        const content = `${JSON.stringify(next, null, 2)}\n`;
        if (before === content) {
            return {changed: false, path};
        }
        writeFileAtomic(path, content);
        return {changed: true, path};
    });
}

/**
 * 写入项目本机设置
 * @param slug 项目标识
 * @param patch 待合并字段
 * @param env 路径环境变量
 * @returns 写入状态和路径
 */
export function writeLocalProjectSettings(
    slug: string,
    patch: ProjectSettings,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): {changed: boolean; path: string} {
    return writeProjectSettings(localProjectConfigPath(slug, env), patch);
}

/**
 * 写入项目共享设置
 * @param projectRoot 项目根目录
 * @param patch 待合并字段
 * @returns 写入状态和路径
 */
export function writeSharedProjectSettings(
    projectRoot: string,
    patch: ProjectSettings,
): {changed: boolean; path: string} {
    return writeProjectSettings(sharedProjectConfigPath(projectRoot), patch);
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
 * 读取全局产物范围默认值
 * @param env 路径环境变量
 * @returns 全局默认值或本机范围
 */
function globalArtifactScope(env: Readonly<NodeJS.ProcessEnv>): ArtifactScope {
    const value = globalSetting(env, "artifact_scope_default");
    return value === "local" || value === "shared" ? value : "local";
}

/**
 * 解析项目当前产物范围
 * @param projectRoot 项目根目录
 * @param slug 项目标识
 * @param env 路径环境变量
 * @returns 生效的产物范围
 */
export function resolveArtifactScope(
    projectRoot: string,
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ArtifactScope {
    const shared = readProjectSettings(sharedProjectConfigPath(projectRoot));
    if (shared.artifact_scope) {
        return shared.artifact_scope;
    }
    const local = readProjectSettings(localProjectConfigPath(slug, env));
    return local.artifact_scope ?? globalArtifactScope(env);
}

/**
 * 解析项目当前分支策略
 * @param projectRoot 项目根目录
 * @param slug 项目标识
 * @param env 路径环境变量
 * @returns 生效的命名和保护设置
 */
export function resolveBranchSettings(
    projectRoot: string,
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ResolvedBranchSettings {
    const shared = readProjectSettings(sharedProjectConfigPath(projectRoot));
    const local = readProjectSettings(localProjectConfigPath(slug, env));
    const globalMode = globalSetting(env, "branch_naming_default");
    const fallbackMode = normalizeBranchNamingMode(globalMode) ?? "ask";
    return {
        naming: shared.branch_naming ?? local.branch_naming ?? {mode: fallbackMode},
        ...(shared.base_branch || local.base_branch
            ? {baseBranch: shared.base_branch ?? local.base_branch}
            : {}),
        protectedBranches: [...new Set([
            ...DEFAULT_PROTECTED_BRANCHES,
            ...(local.protected_branches ?? []),
            ...(shared.protected_branches ?? []),
        ])],
    };
}

/**
 * 解析协作产物路径
 * @param projectRoot 项目根目录
 * @param slug 项目标识
 * @param scope 产物范围
 * @param env 路径环境变量
 * @returns 协作产物完整路径
 */
export function collaborationPaths(
    projectRoot: string,
    slug: string,
    scope: ArtifactScope,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): CollaborationPaths {
    if (scope === "local") {
        const root = join(paraxStateRoot(env), "projects", safeSlug(slug));
        return {
            root,
            todos: join(root, "TODOS.md"),
            designSystem: join(root, "DESIGN.md"),
            planDir: root,
            reviewDir: root,
        };
    }
    const root = join(resolve(projectRoot), ".parax");
    return {
        root,
        todos: join(resolve(projectRoot), "TODOS.md"),
        designSystem: join(resolve(projectRoot), "DESIGN.md"),
        planDir: join(root, "plans"),
        reviewDir: join(root, "reviews"),
    };
}
