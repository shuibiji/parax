/**
 * @fileoverview 管理用户偏好、并发上限、项目设置、项目代号及其缓存和固定产物路径
 */
import type {Database} from "bun:sqlite";
import {existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, relative, resolve, sep, win32} from "node:path";
import {isDeepStrictEqual} from "node:util";

import {DEFAULT_PROTECTED_BRANCHES, validateBranchName} from "../safety/branch-guard";
import {
    ensureLocalIdentity, ensureProject, findProject, newId, paraxDbPath, projectStateDir, utcNow,
    withParaxDb, withParaxDbReadOnly, withTransaction,
    type ProjectConfigRow, type ProjectRow, type UserConfigRow,
} from "../db";
import {normalizeGitRemote} from "../git-repo";
import {DEFAULT_MAX_CONCURRENCY} from "../orchestrator/runtime-types";

// 状态根目录和项目代号共用的环境变量名
export const PARAX_ENV = {
    STATE_ROOT: "PARAX_STATE_ROOT",
    PROJECT_SLUG: "PARAX_PROJECT_SLUG",
} as const;

// 认定项目最外层的标记文件，.git 另外按文件或目录判断
const STRONG_MARKERS = [".project.yaml", "package.json", "pyproject.toml", "Cargo.toml", "Gemfile", "go.mod"];
// 没有上面那些标记时用来认项目最外层的文件
const WEAK_MARKERS = ["README.md", "README", "README.rst", "LICENSE", "LICENSE.md"];
// 往上找的最多层数
const MAX_DEPTH = 64;

// 配置菜单前六项的取值和默认值
export const CONFIG_SETTINGS = [
    {key: "routing_declined", column: "routing_declined", label: "Routing declined", default: "false", values: ["true", "false"]},
    {key: "branch_naming_default", column: "branch_naming_default", label: "Branch creation", default: "ask", values: ["ask", "smart"]},
    {key: "update_check", column: "update_check", label: "Automatic update checks", default: "true", values: ["true", "false"]},
    {key: "claude_api_recovery", column: "api_recovery_enabled", label: "API failure recovery", default: "true", values: ["true", "false"]},
    {key: "codex_reviews", column: "external_reviews", label: "External reviews", default: "enabled", values: ["enabled", "disabled"]},
    {key: "skip_eng_review", column: "skip_eng_review", label: "Skip engineering review prompts & Dashboard gate", default: "false", values: ["true", "false"]},
] as const;

// 监控开关在配置菜单中排在最后
export const MONITOR_SETTING = {key: "monitor_enabled", column: "monitor_enabled", label: "Monitor enabled", default: "false", values: ["true", "false"]} as const;

interface KeySpec {
    column: keyof UserConfigRow;
    default: string;
    values: readonly string[];
}

// 按公开键查找七项用户偏好的存储列和取值规则
export const CONFIG_KEYS: Record<string, KeySpec> = Object.fromEntries(
    [...CONFIG_SETTINGS, MONITOR_SETTING].map(item => [item.key, item]),
);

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
 * 项目分支设置支持的字段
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
interface CollaborationPaths {
    root: string;
    todos: string;
    designSystem: string;
}

/**
 * 返回 ParaX 状态根目录
 * @param env 路径环境变量
 * @returns 状态根目录
 */
export function paraxStateRoot(env: Readonly<NodeJS.ProcessEnv> = process.env): string {
    const root = env[PARAX_ENV.STATE_ROOT] || join(env.HOME || homedir(), ".parax");
    if (!isAbsolute(root)) {
        throw new Error("ParaX state root must be absolute");
    }
    return root;
}

/**
 * 读取目录所在仓库的 origin 地址
 * @param dir 仓库目录
 * @param env 本次 Git 查询的环境
 * @returns origin 地址，没有时为空字符串
 */
function originUrl(dir: string, env: Readonly<NodeJS.ProcessEnv> = process.env): string {
    const result = Bun.spawnSync(["git", "-C", dir, "remote", "get-url", "origin"], {
        env,
        stdout: "pipe",
        stderr: "pipe",
    });
    return result.exitCode === 0 ? result.stdout.toString().trim() : "";
}

/**
 * 取最外层带 origin 的仓库，均无远端时取最外层 Git 仓库
 * @param start 开始的目录
 * @param env 本次 Git 查询的环境
 * @returns 仓库目录和 origin 地址，找不到时都为空字符串
 */
function outermostRemoteRepo(start: string, env: Readonly<NodeJS.ProcessEnv> = process.env): {root: string; url: string} {
    let found = {root: "", url: ""};
    let dir = start;
    for (let depth = 0; dir !== "" && dir !== "/" && depth < MAX_DEPTH; depth += 1) {
        if (existsSync(join(dir, ".git"))) {
            const url = originUrl(dir, env);
            if (url || !found.url) {
                found = {root: dir, url};
            }
        }
        const parent = dirname(dir);
        if (parent === dir) {
            break;
        }
        dir = parent;
    }
    return found;
}

/**
 * 只保留项目代号允许的字母、数字、点、下划线和连字符
 * @param value 原始文字
 * @returns 清理后的文字，只剩点时返回空串
 */
function keepSlugCharacters(value: string): string {
    return value.replace(/[^A-Za-z0-9._-]/g, "").replace(/^\.+$/, "");
}

/**
 * 判断路径是否指向普通文件
 * @param path 待检查路径
 * @returns 是普通文件时为 true
 */
function isFile(path: string): boolean {
    try {
        return statSync(path).isFile();
    } catch {
        return false;
    }
}

/**
 * 从目录往上找项目最外层
 * @param start 开始的目录
 * @returns 项目最外层目录，找不到时为空字符串
 */
function outermostProjectRoot(start: string): string {
    let strong = "";
    let weak = "";
    let dir = start;
    for (let depth = 0; dir !== "" && dir !== "/" && depth < MAX_DEPTH; depth += 1) {
        if (existsSync(join(dir, ".git")) || STRONG_MARKERS.some((name) => isFile(join(dir, name)))) {
            strong = dir;
        } else if (WEAK_MARKERS.some((name) => isFile(join(dir, name)))) {
            weak = dir;
        }
        const parent = dirname(dir);
        if (parent === dir) {
            break;
        }
        dir = parent;
    }
    return strong || weak;
}

/**
 * 用 origin 地址的最后两段拼成 owner-repo
 * @param url origin 地址
 * @returns 项目代号，拼不出时为空字符串
 */
function remoteSlug(url: string): string {
    const trimmed = url.endsWith(".git") ? url.slice(0, -4) : url;
    const match = trimmed.match(/^.*[:/]([^/]+)\/([^/]+)$/);
    return keepSlugCharacters(match ? `${match[1]}-${match[2]}` : trimmed);
}

/**
 * 判断当前远端与已登记的主仓或镜像是否相符
 * @param project 已登记项目
 * @param remote 规范化的远端地址
 */
function matchesProjectRemote(project: ProjectRow | null, remote: string): boolean {
    const remotes = project ? [project.git_remote, ...JSON.parse(project.mirror_remotes_json)].filter(Boolean) : [];
    return !remotes.length || remotes.includes(remote);
}

/**
 * 按缓存或完整远端匹配项目，拒绝自动复用异源项目的代号
 * @param root 状态根目录
 * @param url 最外层仓库的远端地址
 * @param cached 当前目录记录的代号
 */
function registeredSlug(root: string, url: string, cached: string): string {
    const candidate = cached || remoteSlug(url);
    let slug;
    try {
        const remote = normalizeGitRemote(url);
        slug = withParaxDbReadOnly<string | false>(root, db => {
            if (!cached) {
                const match = db.query<{slug: string}, [string]>(`SELECT slug FROM parax_projects
                    WHERE git_remote = ?1 OR ?1 IN (SELECT value FROM json_each(mirror_remotes_json))`).get(remote);
                if (match) {
                    return keepSlugCharacters(match.slug) || candidate;
                }
            }
            return matchesProjectRemote(findProject(db, candidate), remote) ? candidate : false;
        }, "snapshot");
    } catch {
        return candidate;
    }
    if (slug === false) {
        throw new Error(`Project slug "${candidate}" belongs to a different Git remote. Set PARAX_PROJECT_SLUG explicitly.`);
    }
    return slug ?? candidate;
}

/**
 * 读取记录文件原文
 * @param path 记录文件路径
 * @returns 文件内容，读不到时为空字符串
 */
function readCache(path: string): string {
    try {
        return readFileSync(path, "utf8");
    } catch {
        return "";
    }
}

/**
 * 把项目代号写进记录文件，写不进去时不影响结果
 * @param path 记录文件路径
 * @param slug 项目代号
 */
function writeCache(path: string, slug: string): void {
    const temp = `${path}.${process.pid}.tmp`;
    try {
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(temp, slug);
        renameSync(temp, path);
    } catch {
        try {
            rmSync(temp, {force: true});
        } catch {
            // 临时文件删不掉也照常返回已算出的项目代号
        }
    }
}

/**
 * 清理用户名这类文字，用作文件名片段
 * @param input 原始文字
 * @returns 清理后的文字，清理后为空或只剩点时为 unknown
 */
export function slugify(input: string): string {
    const s = keepSlugCharacters(input.trim().replace(/\//g, "-"))
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
    return s.length > 0 && !/^\.+$/.test(s) ? s : "unknown";
}

/**
 * 生成保留目录边界的缓存键，仅对 Windows 盘符和共享路径统一分隔符与大小写
 * @param cwd 当前工作目录
 */
export function slugCacheKey(cwd: string): string {
    return /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(cwd)
        ? encodeURIComponent(win32.resolve(cwd).toLowerCase())
        : encodeURIComponent(cwd);
}

/**
 * 按显式指定、缓存、远端和目录的顺序推导项目代号
 * @param cwd 推导所在的目录
 * @param persistCache 是否把算出的项目代号写入缓存
 * @param env 本次调用的项目代号和状态根目录
 */
export function deriveSlug(cwd: string = process.cwd(), persistCache = false, env: Readonly<NodeJS.ProcessEnv> = process.env): string {
    return deriveProjectIdentity(cwd, persistCache, env).slug;
}

/**
 * 推导项目代号，自动识别项目时一并返回首次登记所用的远端
 * @param cwd 推导所在的目录
 * @param persistCache 是否把算出的项目代号写入缓存
 * @param env 本次调用的项目代号和状态根目录
 */
export function deriveProjectIdentity(cwd = process.cwd(), persistCache = false,
    env: Readonly<NodeJS.ProcessEnv> = process.env): {slug: string; gitRemote?: string} {
    let gitRemote: string | undefined;
    const override = env[PARAX_ENV.PROJECT_SLUG];
    let slug = (override ?? "").replace(/[^A-Za-z0-9._-]/g, "");
    if (/^\.+$/.test(slug)) {
        throw new Error("Invalid project slug");
    }
    const projectRoot = slug === "" ? outermostProjectRoot(cwd) : "";
    const root = paraxStateRoot(env);
    const cacheFile = join(root, "slug-cache", slugCacheKey(cwd));
    if (slug === "") {
        const cached = keepSlugCharacters(readCache(cacheFile));
        const remote = outermostRemoteRepo(cwd, env);
        if (cached !== "") {
            // 两种记录要重新算：子目录记成了自己的名字；上层空 .git 的目录名盖住了下面带 origin 的仓库
            const subdirShape = cached === keepSlugCharacters(basename(cwd))
                && projectRoot !== ""
                && projectRoot !== cwd;
            const strayRepoShape = cached === keepSlugCharacters(basename(projectRoot))
                && existsSync(join(projectRoot, ".git")) && remote.url !== "" && remote.root !== projectRoot;
            if (!subdirShape && !strayRepoShape) {
                slug = cached;
            }
        }
        if (remote.url) {
            slug = registeredSlug(root, remote.url, slug);
            if (override === undefined) {
                gitRemote = remote.url;
            }
        }
    }
    if (slug === "" && projectRoot !== "") {
        slug = keepSlugCharacters(basename(projectRoot));
    }
    if (slug === "") {
        slug = keepSlugCharacters(basename(cwd));
    }
    if (persistCache && slug !== "" && override === undefined && readCache(cacheFile) !== slug) {
        writeCache(cacheFile, slug);
    }
    return {slug: slug || "unknown", ...(gitRemote && {gitRemote})};
}

/**
 * 检查显式指定的状态目录是否为绝对路径
 */
export function assertAbsoluteStateRoot(): void {
    const root = process.env[PARAX_ENV.STATE_ROOT];
    if (root !== undefined && !isAbsolute(root)) {
        throw new Error("ParaX state root must be absolute");
    }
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
 * 返回项目配置所在的单库路径
 * @param slug 项目标识
 * @param env 路径环境变量
 * @returns 单库路径
 */
export function projectSettingsPath(
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
    safeSlug(slug);
    return paraxDbPath(paraxStateRoot(env));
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
function parseProjectSettings(value: Record<string, unknown> & {version: 1}, source: string, checkedBase?: string): ProjectSettings {
    for (const key of Object.keys(value)) {
        if (!PROJECT_SETTING_FIELDS.has(key)) {
            throw new Error(`invalid project settings in ${source}: unknown field ${key}`);
        }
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

    const builtIn = new Set<string>(DEFAULT_PROTECTED_BRANCHES);
    const protectedBranches = Array.isArray(value.protected_branches)
        ? [...new Set(value.protected_branches.map((item) => (item as string).trim()))].filter(name => !builtIn.has(name))
        : undefined;
    return {
        version: 1,
        ...(branchNaming ? {branch_naming: branchNaming} : {}),
        ...(baseBranch ? {base_branch: baseBranch} : {}),
        ...(protectedBranches?.length
            ? {protected_branches: protectedBranches}
            : {}),
    };
}

/**
 * 只读当前用户的有效配置
 * @param env 路径环境变量
 */
export function readUserConfig(env: Readonly<NodeJS.ProcessEnv> = process.env): UserConfigRow | null {
    return withParaxDbReadOnly(paraxStateRoot(env), (db) => db.query<UserConfigRow, []>(`SELECT * FROM parax_user_configs
        WHERE user_id = (SELECT state_value FROM parax_local_state WHERE state_key = 'current_user_id')`).get(), "snapshot");
}

/**
 * 将列名别名还原成公开键
 * @param key 用户输入的键名
 */
export function publicKey(key: string): string {
    return Object.keys(CONFIG_KEYS).find(name => CONFIG_KEYS[name]!.column === key) ?? key;
}

/**
 * 从公开键或数据库列名读取显式设置
 * @param stored 已存配置
 * @param key 公开配置键
 */
export function explicitValue(stored: Record<string, string>, key: string) {
    const column = CONFIG_KEYS[key]!.column;
    if (Object.hasOwn(stored, key)) {
        return stored[key];
    }
    return Object.hasOwn(stored, column) ? stored[column] : undefined;
}

/**
 * 读取配置值并应用默认回落
 *
 * @param key 配置键
 * @param env 路径环境变量
 * @returns 当前配置值；未知键返回 null
 */
export function getConfigValue(key: string, env: Readonly<NodeJS.ProcessEnv> = process.env): string | null {
    if (!isKnownKey(key)) {
        return null;
    }
    return resolveGet(validatedSettings(readUserConfig(env)).stored, key);
}

/**
 * 判断配置键是否属于已知闭集
 *
 * @param key 配置键
 * @returns 配置键是否已定义
 */
export function isKnownKey(key: string): boolean {
    return Object.hasOwn(CONFIG_KEYS, publicKey(key));
}

/**
 * 校验一次配置写入
 *
 * @param key 配置键
 * @param value 待写入值
 * @returns 校验错误；值有效时返回 null
 */
export function validateSet(key: string, value: string): string | null {
    if (!isKnownKey(key)) {
        return `unknown key "${key}" (known: ${Object.keys(CONFIG_KEYS).join(", ")})`;
    }
    const spec = CONFIG_KEYS[publicKey(key)]!;
    if (!spec.values.includes(value)) {
        return `illegal value "${value}" for "${key}" (allowed: ${spec.values.join(" | ")})`;
    }
    return null;
}

/**
 * 解析配置键的当前值
 *
 * @param stored 已存配置
 * @param key 配置键
 * @returns 已存值或默认值；未知键返回 null
 */
export function resolveGet(stored: Record<string, string>, key: string): string | null {
    if (!isKnownKey(key)) {
        return null;
    }
    const name = publicKey(key);
    return explicitValue(stored, name) ?? CONFIG_KEYS[name]!.default;
}

/**
 * 将指定列还原为命令值
 * @param row 用户配置行
 * @param key 已知配置键
 */
function storedValue(row: UserConfigRow, key: string): string {
    const spec = CONFIG_KEYS[key]!;
    const raw = row[spec.column];
    if (spec.values.includes("true") && raw !== 0 && raw !== 1) {
        throw new Error(`config: invalid stored flag for "${key}"`);
    }
    const value = typeof raw === "number" ? String(raw === 1) : raw;
    const error = validateSet(key, value);
    if (error) {
        throw new Error(`config: ${error}`);
    }
    return value;
}

/**
 * 校验七个已知配置项并返回显式设置的值
 * @param row 已读取的用户配置行
 */
export function validatedSettings(row: UserConfigRow | null) {
    const stored: Record<string, string> = {};
    const explicit = new Set<string>(JSON.parse(row?.explicit_keys_json ?? "[]"));
    if (row) {
        for (const [key, spec] of Object.entries(CONFIG_KEYS)) {
            const value = storedValue(row, key);
            if (explicit.has(spec.column)) {
                stored[key] = value;
            }
        }
    }
    return {stored, explicit};
}

/**
 * 只读当前用户的并发上限
 * @param stateRoot 状态根目录
 */
export function readMaxConcurrency(stateRoot: string): number {
    return withParaxDbReadOnly(stateRoot, db => db.query<Pick<UserConfigRow, "max_concurrency">, []>(
        `SELECT max_concurrency FROM parax_user_configs
        WHERE user_id = (SELECT state_value FROM parax_local_state WHERE state_key = 'current_user_id')`,
    ).get()?.max_concurrency, "snapshot") ?? DEFAULT_MAX_CONCURRENCY;
}

/**
 * 校验并发上限，单独写入或交给整批配置的事务保存
 * @param db 单独写入时的连接，批量保存前传 null
 * @param limit 并发上限
 */
export function setMaxConcurrency(db: Database | null, limit: number) {
    if (!Number.isInteger(limit) || limit <= 0) {
        throw new Error("Concurrency must be a positive integer");
    }
    /**
     * 只更新当前用户的并发上限
     * @param connection 写事务连接
     */
    function save(connection: Database) {
        const {userId} = ensureLocalIdentity(connection);
        connection.run(`INSERT INTO parax_user_configs (id, created_by, created_at, updated_by, updated_at, user_id, max_concurrency)
            VALUES (?1, ?2, ?3, ?2, ?3, ?2, ?4) ON CONFLICT(user_id) DO UPDATE SET
            max_concurrency = excluded.max_concurrency, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [newId(), userId, utcNow(), limit]);
    }
    if (db) {
        withTransaction(db, save);
    }
    return save;
}

/**
 * 读取指定项目的配置
 * @param db 单库连接
 * @param projectId 项目主键
 */
function projectConfigRow(db: Database, projectId: string): ProjectConfigRow | null {
    return db.query<ProjectConfigRow, [string]>(`SELECT * FROM parax_project_configs
        WHERE project_id = ?`).get(projectId);
}

/**
 * 按代号查找项目配置，缺席时返回空值
 * @param slug 项目代号
 * @param env 路径环境变量
 */
function readProjectSettings(slug: string, env: Readonly<NodeJS.ProcessEnv>): ProjectConfigRow | null {
    safeSlug(slug);
    return withParaxDbReadOnly(paraxStateRoot(env), (db) => {
        const project = findProject(db, slug);
        return project ? projectConfigRow(db, project.id) : null;
    }, "snapshot");
}

/**
 * 排除受管临时树后，从 Git 工作树列表取首个非裸仓路径
 * @param root 状态根目录
 * @param cwd 原始调用目录
 * @param repo 已识别的仓库目录
 * @param env 本次 Git 查询的环境
 */
function mainWorktree(root: string, cwd: string, repo: string, env: Readonly<NodeJS.ProcessEnv>): string | undefined {
    // 无远端的临时树可能取任务目录名作代号，按磁盘上的受管目录判断归属
    const projects = join(root, "projects");
    const managed = [join(root, "worktrees")];
    if (existsSync(projects)) {
        for (const slug of readdirSync(projects)) {
            managed.push(join(projects, slug, "worktrees"));
        }
    }
    const current = realpathSync(cwd);
    for (const directory of managed) {
        if (!existsSync(directory)) {
            continue;
        }
        const path = relative(realpathSync(directory), current);
        if (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`)) {
            return undefined;
        }
    }
    const result = Bun.spawnSync(["git", "-C", repo, "worktree", "list", "--porcelain", "-z"], {env, stdout: "pipe", stderr: "pipe"});
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.toString().trimEnd());
    }
    for (const record of result.stdout.toString().split("\0\0")) {
        const [entry, type] = record.split("\0");
        if (entry?.startsWith("worktree ") && type !== "bare") {
            return resolve(entry.slice("worktree ".length));
        }
    }
}

/**
 * 按最外层仓库和已登记的远端确定可写入的项目位置
 * @param root 状态根目录
 * @param cwd 原始调用目录
 * @param existing 已登记项目
 * @param env 本次 Git 查询的环境
 */
function projectLocation(root: string, cwd: string | undefined, existing: ProjectRow | null, env: Readonly<NodeJS.ProcessEnv>) {
    const remote = cwd ? outermostRemoteRepo(cwd, env) : undefined;
    const matches = !remote?.url || matchesProjectRemote(existing, normalizeGitRemote(remote.url));
    const localPath = !existing?.local_path && matches && cwd && remote?.root
        ? mainWorktree(root, cwd, remote.root, env) : undefined;
    return {localPath, gitRemote: existing ? undefined : remote?.url};
}

/**
 * 登记编排项目，显式代号沿用已有远端，任务目录仍由调用方记录
 * @param db 当前写连接
 * @param context 编排启动时解析的状态根目录和项目身份
 */
export function ensureJobProject(db: Database, context: {stateRoot: string; slug: string; gitRemote?: string}) {
    const {stateRoot, slug, gitRemote} = context;
    const existing = findProject(db, slug);
    const {localPath} = projectLocation(stateRoot, process.cwd(), existing, process.env);
    return ensureProject(db, {slug, gitRemote: existing ? undefined : gitRemote, localPath});
}

// 同一次确认选中的项目字段
export interface ProjectSettingsChange {
    slug: string;
    cwd?: string;
    branch?: ProjectSettings;
    carefulPatterns?: string;
    noTestBootstrap?: boolean;
}

/**
 * 在调用方的事务中登记项目并合并选中的列
 * @param db 当前写连接
 * @param change 项目标识和选中的字段
 * @param env 本次 Git 和状态目录环境
 * @param checkedBase 建库前已校验的基线
 */
export function mergeProjectSettings(db: Database, change: ProjectSettingsChange, env: Readonly<NodeJS.ProcessEnv> = process.env, checkedBase?: string) {
    const {slug, cwd, branch, carefulPatterns, noTestBootstrap} = change;
    const root = paraxStateRoot(env);
    const path = paraxDbPath(root);
    const existing = findProject(db, slug);
    const {localPath, gitRemote} = projectLocation(root, cwd, existing, env);
    const project = ensureProject(db, {slug, gitRemote, localPath});
    const {userId} = ensureLocalIdentity(db);
    const row = projectConfigRow(db, project.id);
    const patch: Partial<ProjectConfigRow> = {};
    let settings: ProjectSettings = {version: 1};
    if (branch) {
        const current = branchSettings(row, path);
        settings = parseProjectSettings({...current, ...branch, version: 1}, path, checkedBase ?? current.base_branch);
        if (!isDeepStrictEqual(current, settings)) {
            patch.base_branch = settings.base_branch ?? null;
            patch.branch_naming_mode = settings.branch_naming?.mode ?? null;
            patch.branch_naming_pattern = settings.branch_naming?.pattern ?? null;
            patch.protected_branches_json = JSON.stringify(settings.protected_branches ?? []);
        }
    }
    if (carefulPatterns !== undefined && (row?.careful_patterns ?? "") !== carefulPatterns) {
        patch.careful_patterns = carefulPatterns;
    }
    if (noTestBootstrap !== undefined && (row?.no_test_bootstrap ?? 0) !== Number(noTestBootstrap)) {
        patch.no_test_bootstrap = noTestBootstrap ? 1 : 0;
    }
    const columns = Object.keys(patch);
    if (columns.length) {
        const values = Object.values(patch);
        const now = utcNow();
        if (row === null) {
            db.run(`INSERT INTO parax_project_configs (id, created_by, created_at, updated_by, updated_at, project_id, ${columns.join(", ")})
                VALUES (?1, ?2, ?3, ?2, ?3, ?4, ${columns.map(() => "?").join(", ")})`,
            [newId(), userId, now, project.id, ...values]);
        } else {
            const assignments = columns.map((column) => `${column} = ?`).join(", ");
            db.run(`UPDATE parax_project_configs SET ${assignments}, updated_by = ?, updated_at = ? WHERE project_id = ?`,
                [...values, userId, now, project.id]);
        }
    }
    return {changed: columns.length > 0, path, settings};
}

/**
 * 在首次或整批写入前校验项目代号和分支设置
 * @param change 项目标识和本次修改
 * @param env 状态目录环境
 * @param batch 是否整批保存
 */
export function validateProjectChange(change: ProjectSettingsChange, env: Readonly<NodeJS.ProcessEnv>, batch: boolean) {
    const path = projectSettingsPath(change.slug, env);
    return change.branch && (batch || !existsSync(path))
        ? parseProjectSettings({...change.branch, version: 1}, path).base_branch : undefined;
}

/**
 * 为独立项目命令打开写事务
 * @param change 项目标识和本次修改
 * @param env 状态目录环境
 */
function updateProjectSettings(change: ProjectSettingsChange, env: Readonly<NodeJS.ProcessEnv>) {
    const checkedBase = validateProjectChange(change, env, false);
    return withParaxDb(paraxStateRoot(env), db => withTransaction(db, () => mergeProjectSettings(db, change, env, checkedBase)));
}

/**
 * 还原分支设置供策略解析和命令回执使用
 * @param row 项目配置行
 * @param path 单库路径
 */
function branchSettings(row: ProjectConfigRow | null, path: string): ProjectSettings {
    if (!row) {
        return {version: 1};
    }
    return parseProjectSettings({
        version: 1,
        branch_naming: row.branch_naming_mode === null && row.branch_naming_pattern === null ? undefined : {
            mode: row.branch_naming_mode, pattern: row.branch_naming_pattern ?? undefined,
        },
        base_branch: row.base_branch ?? undefined,
        protected_branches: JSON.parse(row.protected_branches_json),
    }, path);
}

/**
 * 原子合并项目分支设置
 * @param slug 项目代号
 * @param patch 待合并字段
 * @param env 路径环境变量
 * @param cwd 选定的工作目录
 */
export function writeProjectSettings(
    slug: string,
    patch: ProjectSettings,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
    cwd?: string,
): {changed: boolean; path: string; settings: ProjectSettings} {
    return updateProjectSettings({slug, cwd, branch: patch}, env);
}

/**
 * 读取项目附加规则
 * @param slug 项目代号
 * @param env 路径环境变量
 */
export function readProjectCarefulPatterns(slug: string, env: Readonly<NodeJS.ProcessEnv> = process.env): string {
    return readProjectSettings(slug, env)?.careful_patterns ?? "";
}

/**
 * 替换项目附加规则
 * @param slug 项目代号
 * @param text 规则原文
 * @param env 路径环境变量
 * @param cwd 选定的工作目录
 */
export function writeProjectCarefulPatterns(slug: string, text: string, env: Readonly<NodeJS.ProcessEnv> = process.env, cwd?: string): void {
    updateProjectSettings({slug, cwd, carefulPatterns: text}, env);
}

/**
 * 查询项目是否已拒绝初始化测试
 * @param slug 项目代号
 * @param env 路径环境变量
 */
export function readProjectNoTestBootstrap(slug: string, env: Readonly<NodeJS.ProcessEnv> = process.env): boolean {
    return readProjectSettings(slug, env)?.no_test_bootstrap === 1;
}

/**
 * 记录或撤销项目对测试初始化的拒绝
 * @param slug 项目代号
 * @param declined 是否拒绝
 * @param env 路径环境变量
 * @param cwd 选定的工作目录
 */
export function setProjectNoTestBootstrap(slug: string, declined: boolean, env: Readonly<NodeJS.ProcessEnv> = process.env, cwd = process.cwd()): void {
    updateProjectSettings({slug, cwd, noTestBootstrap: declined}, env);
}

/**
 * 读取继承的命名模式，未显式设置时使用 ask
 * @param env 路径环境变量
 */
function inheritedNamingMode(env: Readonly<NodeJS.ProcessEnv>): BranchNamingMode {
    const mode = normalizeBranchNamingMode(readUserConfig(env)?.branch_naming_default ?? "ask");
    if (!mode) {
        throw new Error("invalid global config: invalid branch_naming_default");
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
    const {naming, baseBranch, protectedBranches} = readProjectSnapshot(slug, env);
    return {naming, ...(baseBranch ? {baseBranch} : {}), protectedBranches};
}

/**
 * 从同一行读取原始覆盖、实际生效的策略及项目偏好
 * @param slug 项目标识
 * @param env 本次配置的路径环境
 */
export function readProjectSnapshot(slug: string, env: Readonly<NodeJS.ProcessEnv>) {
    const row = readProjectSettings(slug, env);
    const project = branchSettings(row, paraxDbPath(paraxStateRoot(env)));
    return {
        settings: project,
        noTestBootstrap: row?.no_test_bootstrap === 1,
        carefulPatterns: row?.careful_patterns ?? "",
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
    const root = projectStateDir(paraxStateRoot(env), safeSlug(slug));
    const project = resolve(projectRoot);
    return {
        root,
        todos: join(project, "TODOS.md"),
        designSystem: join(project, "DESIGN.md"),
    };
}
