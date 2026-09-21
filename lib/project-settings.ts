/**
 * @fileoverview 管理项目设置和固定产物路径
 */
import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";

import {DEFAULT_PROTECTED_BRANCHES} from "./branch-policy.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 支持的分支命名模式
export const BRANCH_NAMING_MODES = ["ask", "smart"] as const;
export type BranchNamingMode = (typeof BRANCH_NAMING_MODES)[number];

// 项目设置的固定顶层字段顺序
const PROJECT_SETTING_FIELDS = [
    "version",
    "branch_naming",
    "base_branch",
    "protected_branches",
] as const;
// 分支命名设置的固定字段顺序
const BRANCH_NAMING_FIELDS = ["mode", "pattern"] as const;
// 项目设置原子替换临时文件的固定后缀
const PROJECT_SETTING_TEMP_SUFFIX = /^\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;
// 项目标识允许的字符
const PROJECT_SLUG = /^[A-Za-z0-9._-]+$/;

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
 * 校验并返回项目设置的固定绝对路径
 * @param path 设置文件路径
 * @returns 规范项目设置路径
 */
function canonicalProjectSettingsPath(path: string): string {
    const canonical = resolve(path);
    const projectDir = dirname(canonical);
    const projectsDir = dirname(projectDir);
    const slug = basename(projectDir);
    if (
        !isAbsolute(path)
        || canonical !== path
        || basename(canonical) !== "config.json"
        || basename(projectsDir) !== "projects"
        || !PROJECT_SLUG.test(slug)
        || /^\.+$/.test(slug)
    ) {
        throw new Error(`invalid project settings path: ${path}`);
    }
    return canonical;
}

/**
 * 清理项目设置原子替换留下的临时文件
 * @param path 设置文件路径
 */
function cleanupProjectSettingTemps(path: string): void {
    const parent = dirname(path);
    if (!existsSync(parent)) {
        return;
    }
    const prefix = `${basename(path)}.`;
    for (const name of readdirSync(parent)) {
        if (
            name.startsWith(prefix)
            && PROJECT_SETTING_TEMP_SUFFIX.test(name.slice(prefix.length))
        ) {
            rmSync(join(parent, name), {force: true});
        }
    }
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
    const allowed = new Set<string>(PROJECT_SETTING_FIELDS);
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
        const allowedBranchFields = new Set<string>(BRANCH_NAMING_FIELDS);
        for (const key of Object.keys(value.branch_naming)) {
            if (!allowedBranchFields.has(key)) {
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

    const baseBranch = typeof value.base_branch === "string"
        ? value.base_branch.trim()
        : undefined;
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
 * 序列化固定字段顺序的项目设置
 * @param settings 已校验项目设置
 * @returns 带一个结尾换行的规范 JSON
 */
function serializeProjectSettings(settings: ProjectSettings): string {
    return `${JSON.stringify(settings, null, 2)}\n`;
}

/**
 * 严格读取已存在的项目设置
 * @param path 设置文件路径
 * @returns 已校验设置和规范文本，文件不存在时返回空值
 */
function readStoredProjectSettings(
    path: string,
): {settings: ProjectSettings; content: string} | null {
    const canonicalPath = canonicalProjectSettingsPath(path);
    let stats;
    try {
        stats = lstatSync(canonicalPath);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    if (!stats.isFile()) {
        throw new Error(
            `invalid project settings in ${canonicalPath}: expected a regular file, not a symlink`,
        );
    }
    const bytes = readFileSync(canonicalPath);
    if (bytes.byteLength === 0) {
        throw new Error(`invalid project settings in ${canonicalPath}: file is empty`);
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`invalid project settings in ${canonicalPath}: invalid UTF-8`);
    }
    if (content.includes("\0") || content.includes("\r")) {
        throw new Error(`invalid project settings in ${canonicalPath}: invalid text bytes`);
    }
    if (!content.endsWith("\n") || content.endsWith("\n\n")) {
        throw new Error(
            `invalid project settings in ${canonicalPath}: expected exactly one final newline`,
        );
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(content) as unknown;
    } catch (error) {
        throw new Error(
            `invalid project settings in ${canonicalPath}: ${(error as Error).message}`,
        );
    }
    const settings = parseProjectSettings(parsed, canonicalPath);
    if (content !== serializeProjectSettings(settings)) {
        throw new Error(
            `invalid project settings in ${canonicalPath}: non-canonical JSON bytes`,
        );
    }
    return {settings, content};
}

/**
 * 读取项目设置文件
 * @param path 设置文件路径
 * @returns 已校验设置或空设置
 */
export function readProjectSettings(path: string): ProjectSettings {
    return readStoredProjectSettings(path)?.settings ?? {};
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
    const path = canonicalProjectSettingsPath(projectConfigPath(slug, env));
    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    return withFileLock(path, "project settings", () => {
        cleanupProjectSettingTemps(path);
        const stored = readStoredProjectSettings(path);
        const current = stored?.settings ?? {};
        const next = parseProjectSettings({...current, ...patch, version: 1}, path);
        const content = serializeProjectSettings(next);
        if (stored?.content === content) {
            return {changed: false, path};
        }
        writeFileAtomic(path, content, 0o600);
        chmodSync(path, 0o600);
        const persisted = readStoredProjectSettings(path);
        if (persisted?.content !== content) {
            throw new Error(`invalid project settings in ${path}: write verification failed`);
        }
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
