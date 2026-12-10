/**
 * @fileoverview 管理项目设置和固定产物路径
 */
import {mkdirSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {isDeepStrictEqual} from "node:util";

import {DEFAULT_PROTECTED_BRANCHES, validateBranchName} from "./branch-policy.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 支持的分支命名模式
type BranchNamingMode = "ask" | "smart";

// 项目设置允许的顶层字段
const PROJECT_SETTING_FIELDS = new Set(["version", "branch_naming", "base_branch", "protected_branches"]);
// 分支命名设置允许的字段
const BRANCH_NAMING_FIELDS = new Set(["mode", "pattern"]);
// 项目标识允许的字符
const PROJECT_SLUG = /^[A-Za-z0-9._-]+$/;

/**
 * 解析当前支持的分支命名模式
 * @param value 待解析值
 * @returns 有效模式或空值
 */
function normalizeBranchNamingMode(value: unknown): BranchNamingMode | undefined {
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
export function safeSlug(slug: string): string {
    if (!PROJECT_SLUG.test(slug) || /^\.+$/.test(slug)) {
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
 * @param checkedBase 本次合并已通过 Git 校验的存量基线
 * @returns 已校验项目设置
 */
function parseProjectSettings(value: unknown, source: string, checkedBase?: string): ProjectSettings {
    if (!isRecord(value)) {
        throw new Error(`invalid project settings in ${source}: expected an object`);
    }
    for (const key of Object.keys(value)) {
        if (!PROJECT_SETTING_FIELDS.has(key)) {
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
        for (const key of Object.keys(value.branch_naming)) {
            if (!BRANCH_NAMING_FIELDS.has(key)) {
                throw new Error(
                    `invalid project settings in ${source}: unknown branch_naming field ${key}`,
                );
            }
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
            ...(typeof pattern === "string" ? {pattern: pattern.trim()} : {}),
        };
    }
    const baseBranch = value.base_branch;
    if (baseBranch !== undefined && (typeof baseBranch !== "string"
        || (baseBranch !== checkedBase && !validateBranchName(baseBranch).valid))) {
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

    const protectedBranches = Array.isArray(value.protected_branches)
        ? [...new Set(value.protected_branches.map((item) => (item as string).trim()))]
        : undefined;
    return {
        version: 1,
        ...(branchNaming ? {branch_naming: branchNaming} : {}),
        ...(baseBranch ? {base_branch: baseBranch} : {}),
        ...(protectedBranches
            ? {protected_branches: protectedBranches}
            : {}),
    };
}

/**
 * 读取设置文件，缺席时返回空值，解析失败时标出来源
 * @param path 设置文件路径
 * @param label 设置类别
 */
function readSettingsJson(path: string, label: string): unknown {
    try {
        return JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return undefined;
        }
        if (error instanceof SyntaxError) {
            throw new Error(`invalid ${label} in ${path}: ${error.message}`);
        }
        throw error;
    }
}

/**
 * 读取项目设置，保留明确配置的字段
 * @param path 项目设置路径
 */
function readProjectSettings(path: string): ProjectSettings {
    const value = readSettingsJson(path, "project settings");
    return value === undefined ? {} : parseProjectSettings(value, path);
}

/**
 * 原子合并项目设置
 * @param slug 项目标识
 * @param patch 待合并字段
 * @param env 路径环境变量
 * @returns 本次合并的路径、设置和变更状态
 */
export function writeProjectSettings(
    slug: string,
    patch: ProjectSettings,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): {changed: boolean; path: string; settings: ProjectSettings} {
    const path = projectConfigPath(slug, env);
    mkdirSync(dirname(path), {recursive: true, mode: 0o700});
    return withFileLock(path, "project settings", () => {
        const current = readProjectSettings(path);
        const next = parseProjectSettings({...current, ...patch, version: 1}, path, current.base_branch);
        const changed = !isDeepStrictEqual(current, next);
        if (changed) {
            writeFileAtomic(path, `${JSON.stringify(next, null, 2)}\n`, 0o600);
        }
        return {changed, path, settings: next};
    });
}

/**
 * 读取继承的命名模式，缺少文件或键时使用 ask
 * @param env 路径环境变量
 */
function inheritedNamingMode(env: Readonly<NodeJS.ProcessEnv>): BranchNamingMode {
    const path = join(paraxStateRoot(env), "config.json");
    const value = readSettingsJson(path, "global config");
    if (value === undefined) {
        return "ask";
    }
    if (!isRecord(value)) {
        throw new Error(`invalid global config in ${path}: expected an object`);
    }
    if (value.branch_naming_default === undefined) {
        return "ask";
    }
    const mode = normalizeBranchNamingMode(value.branch_naming_default);
    if (!mode) {
        throw new Error(`invalid global config in ${path}: invalid branch_naming_default`);
    }
    return mode;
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
    return {
        naming: project.branch_naming ?? {mode: inheritedNamingMode(env)},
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
