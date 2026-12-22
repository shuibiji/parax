/**
 * @fileoverview 管理项目设置和固定产物路径
 */
import type {Database} from "bun:sqlite";
import {existsSync, realpathSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, isAbsolute, join, relative, resolve, sep} from "node:path";
import {isDeepStrictEqual} from "node:util";

import {DEFAULT_PROTECTED_BRANCHES, validateBranchName} from "./branch-policy.ts";
import {
    ensureLocalIdentity, ensureProject, findProject, newId, normalizeGitRemote, paraxDbPath, projectStateDir, utcNow,
    withParaxDb, withParaxDbReadOnly, withTransaction,
    type ProjectConfigRow, type UserConfigRow,
} from "./db";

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
    const root = env.PARAX_STATE_ROOT || join(env.HOME ?? homedir(), ".parax");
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
export function originUrl(dir: string, env: Readonly<NodeJS.ProcessEnv> = process.env): string {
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
export function outermostRemoteRepo(start: string, env: Readonly<NodeJS.ProcessEnv> = process.env): {root: string; url: string} {
    let found = {root: "", url: ""};
    let dir = start;
    for (let depth = 0; dir !== "" && dir !== "/" && depth < 64; depth += 1) {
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
export function projectConfigPath(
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
 * 读取指定项目的配置
 * @param db 单库连接
 * @param projectId 项目主键
 */
function projectConfig(db: Database, projectId: string): ProjectConfigRow | null {
    return db.query<ProjectConfigRow, [string]>(`SELECT * FROM parax_project_configs
        WHERE project_id = ?`).get(projectId);
}

/**
 * 按代号查找项目配置，缺席时返回空值
 * @param slug 项目代号
 * @param env 路径环境变量
 */
function readProjectConfig(slug: string, env: Readonly<NodeJS.ProcessEnv>): ProjectConfigRow | null {
    safeSlug(slug);
    return withParaxDbReadOnly(paraxStateRoot(env), (db) => {
        const project = findProject(db, slug);
        return project ? projectConfig(db, project.id) : null;
    }, "snapshot");
}

/**
 * 排除受管临时树后，从 Git 工作树列表取首个非裸仓路径
 * @param root 状态根目录
 * @param cwd 原始调用目录
 * @param repo 已识别的仓库目录
 * @param env 本次 Git 查询的环境
 */
export function mainWorktree(root: string, cwd: string, repo: string, env: Readonly<NodeJS.ProcessEnv> = process.env): string | undefined {
    const managed = join(root, "worktrees");
    if (existsSync(managed)) {
        const path = relative(realpathSync(managed), realpathSync(cwd));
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

// 同一次确认选中的项目字段
export interface ProjectConfigChange {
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
export function mergeProjectConfig(db: Database, change: ProjectConfigChange, env: Readonly<NodeJS.ProcessEnv> = process.env, checkedBase?: string) {
    const {slug, cwd, branch, carefulPatterns, noTestBootstrap} = change;
    const root = paraxStateRoot(env);
    const path = paraxDbPath(root);
    const remote = cwd ? outermostRemoteRepo(cwd, env) : undefined;
    const existing = findProject(db, slug);
    const remotes = existing ? [existing.git_remote, ...JSON.parse(existing.mirror_remotes_json)].filter(Boolean) : [];
    const matches = !remote?.url || !remotes.length || remotes.includes(normalizeGitRemote(remote.url));
    const localPath = !existing?.local_path && matches && cwd && remote?.root
        ? mainWorktree(root, cwd, remote.root, env) : undefined;
    const project = ensureProject(db, {slug, gitRemote: existing ? undefined : remote?.url, localPath});
    const {userId} = ensureLocalIdentity(db);
    const row = projectConfig(db, project.id);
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
 * 为独立项目命令打开写事务
 * @param change 项目标识和本次修改
 * @param env 状态目录环境
 */
function updateProjectConfig(change: ProjectConfigChange, env: Readonly<NodeJS.ProcessEnv>) {
    const path = projectConfigPath(change.slug, env);
    const checkedBase = change.branch && !existsSync(path)
        ? parseProjectSettings({...change.branch, version: 1}, path).base_branch : undefined;
    return withParaxDb(paraxStateRoot(env), db => withTransaction(db, () => mergeProjectConfig(db, change, env, checkedBase)));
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
    return updateProjectConfig({slug, cwd, branch: patch}, env);
}

/**
 * 读取项目附加规则
 * @param slug 项目代号
 * @param env 路径环境变量
 */
export function readProjectCarefulPatterns(slug: string, env: Readonly<NodeJS.ProcessEnv> = process.env): string {
    return readProjectConfig(slug, env)?.careful_patterns ?? "";
}

/**
 * 替换项目附加规则
 * @param slug 项目代号
 * @param text 规则原文
 * @param env 路径环境变量
 * @param cwd 选定的工作目录
 */
export function writeProjectCarefulPatterns(slug: string, text: string, env: Readonly<NodeJS.ProcessEnv> = process.env, cwd?: string): void {
    updateProjectConfig({slug, cwd, carefulPatterns: text}, env);
}

/**
 * 查询项目是否已拒绝初始化测试
 * @param slug 项目代号
 * @param env 路径环境变量
 */
export function readProjectNoTestBootstrap(slug: string, env: Readonly<NodeJS.ProcessEnv> = process.env): boolean {
    return readProjectConfig(slug, env)?.no_test_bootstrap === 1;
}

/**
 * 记录或撤销项目对测试初始化的拒绝
 * @param slug 项目代号
 * @param declined 是否拒绝
 * @param env 路径环境变量
 * @param cwd 选定的工作目录
 */
export function setProjectNoTestBootstrap(slug: string, declined: boolean, env: Readonly<NodeJS.ProcessEnv> = process.env, cwd = process.cwd()): void {
    updateProjectConfig({slug, cwd, noTestBootstrap: declined}, env);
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
    const row = readProjectConfig(slug, env);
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
        planDir: root,
        reviewDir: root,
    };
}
