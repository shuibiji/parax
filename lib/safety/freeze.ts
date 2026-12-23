/**
 * @fileoverview 管理项目级 Freeze 边界并校验写入目标
 */

import {
    chmodSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    rmSync,
    statSync,
} from "node:fs";
import {homedir} from "node:os";
import {dirname, isAbsolute, join, parse, relative, resolve, sep} from "node:path";

import {withFileLock, writeFileAtomic} from "../atomic-file.ts";
import {deriveSlug} from "../config/settings.ts";

// 冻结边界文件允许的最大字节数
const MAX_FREEZE_BOUNDARY_BYTES = 4097;
// 项目标识允许的字符
const PROJECT_SLUG = /^[A-Za-z0-9._-]+$/;

/**
 * Freeze 边界写入结果
 */
interface FreezeWriteResult {
    changed: boolean;
    path: string;
    boundary: string;
}

/**
 * Freeze 边界清理结果
 */
interface FreezeClearResult {
    changed: boolean;
    path: string;
    removed: "absent" | "valid" | "corrupt";
    boundary: string | null;
}

/**
 * 校验项目标识并返回目录名
 * @param slug 项目标识
 * @returns 安全项目标识
 */
function safeSlug(slug: string): string {
    if (!PROJECT_SLUG.test(slug) || /^\.+$/.test(slug)) {
        throw new Error(`invalid project slug: ${slug}`);
    }
    return slug;
}

/**
 * 确定 Freeze 项目，避免推导失败时共用同一份边界
 * @param cwd 本次请求的工作目录
 */
export function freezeProjectSlug(cwd: string): string {
    if (process.env.SLUG !== undefined) {
        return process.env.SLUG;
    }
    const slug = deriveSlug(cwd);
    if (slug === "unknown" && process.env.PARAX_PROJECT_SLUG !== "unknown") {
        throw new Error("Freeze cannot identify the current project");
    }
    return slug;
}

/**
 * 计算项目级 Freeze 状态文件路径
 * @param slug 项目标识
 * @param env 进程环境
 * @returns Freeze 状态文件路径
 */
export function freezeStatePath(
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
    const home = env.HOME ?? homedir();
    const root = env.PARAX_STATE_ROOT ?? join(home, ".parax");
    if (!isAbsolute(root)) {
        throw new Error("Freeze state root must be absolute");
    }
    const stateRoot = resolve(root);
    return join(stateRoot, "projects", safeSlug(slug), "freeze-dir.txt");
}

/**
 * 解析 Freeze 边界文件的固定内容
 * @param content Freeze 边界文件内容
 * @returns 规范边界或空值
 */
function parseFreezeBoundary(content: string): string | null {
    if (
        content.length < 3
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        return null;
    }
    const boundary = content.slice(0, -1);
    const directory = resolve(boundary);
    if (
        directory === parse(directory).root
        || !boundary.endsWith("/")
        || !isAbsolute(boundary)
        || /[\0\r\n]/.test(boundary)
        || `${directory}/` !== boundary
    ) {
        return null;
    }
    return boundary;
}

/**
 * 按文件系统顺序解析路径，保留新文件尚不存在的后缀
 * @param path 请求路径
 * @param cwd 请求工作目录
 * @param followFinal 是否跟随最后一个组件的符号链接
 */
function physicalPath(path: string, cwd: string, followFinal = true): string {
    if (!path || path.includes("\0") || !isAbsolute(cwd)) {
        throw new Error("Freeze target path or request directory is invalid");
    }
    const absolute = isAbsolute(path) ? path : `${cwd}${sep}${path}`;
    const root = parse(absolute).root;
    const separator = sep === "/" ? "/" : /[\\/]/;
    let remaining = absolute.slice(root.length).split(separator);
    let current = realpathSync(root);
    while (remaining.length > 0) {
        const part = remaining.shift()!;
        if (part === "" || part === ".") {
            continue;
        }
        if (part === "..") {
            current = dirname(current);
            continue;
        }
        const next = join(current, part);
        let stats;
        try {
            stats = lstatSync(next);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                throw error;
            }
        }
        if (stats?.isSymbolicLink() && (followFinal || remaining.length > 0)) {
            // 先确认链接可解析，再按原有顺序处理链接里的路径组件
            statSync(next);
            const target = readlinkSync(next);
            const targetRoot = parse(target).root;
            if (isAbsolute(target)) {
                current = realpathSync(targetRoot);
            }
            remaining = [...target.slice(targetRoot.length).split(separator), ...remaining];
            continue;
        }
        if (stats && remaining.length > 0 && !stats.isDirectory()) {
            throw new Error(`Freeze path parent is not a directory: ${next}`);
        }
        current = next;
    }
    return current;
}

/**
 * 将用户路径解析为可发布的真实目录边界
 * @param requested 用户提供的路径
 * @param cwd 相对路径的解析目录
 * @returns 带结尾斜杠的真实绝对目录
 */
function canonicalFreezeBoundary(requested: string, cwd: string): string {
    if (requested.trim() === "") {
        throw new Error("Freeze directory path cannot be empty");
    }
    const prefix = `Freeze directory cannot be resolved: ${requested}: `;
    let physical: string | undefined;
    try {
        const path = isAbsolute(requested) ? requested : `${cwd}${sep}${requested}`;
        if (statSync(path).isDirectory()) {
            physical = physicalPath(requested, cwd);
        }
    } catch (error) {
        throw new Error(`${prefix}${(error as Error).message}`);
    }
    if (physical === undefined) {
        throw new Error(`${prefix}Freeze path is not a directory: ${requested}`);
    }
    if (physical === parse(physical).root) {
        throw new Error("Freeze directory cannot be the filesystem root");
    }
    const boundary = `${physical.replace(/\/+$/, "")}/`;
    if (Buffer.byteLength(`${boundary}\n`) > MAX_FREEZE_BOUNDARY_BYTES || parseFreezeBoundary(`${boundary}\n`) === null) {
        throw new Error("Freeze directory cannot be represented as canonical state");
    }
    return boundary;
}

/**
 * 严格读取项目级 Freeze 边界
 * @param path Freeze 状态文件路径
 * @returns 文件不存在时为空值，否则返回规范边界
 */
export function readFreezeBoundary(path: string): string | null {
    let stats;
    try {
        stats = lstatSync(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    if (!stats.isFile()) {
        throw new Error("Freeze state must be a regular file, not a symlink");
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_FREEZE_BOUNDARY_BYTES) {
        throw new Error("Freeze state has invalid byte length");
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(bytes);
    } catch {
        throw new Error("Freeze state is not valid UTF-8");
    }
    const boundary = parseFreezeBoundary(content);
    if (boundary === null) {
        throw new Error("Freeze state contains a non-canonical boundary");
    }
    return boundary;
}

/**
 * 新建或替换项目级 Freeze 边界
 * @param slug 项目标识
 * @param requested 用户提供的目录路径
 * @param cwd 相对路径的解析目录
 * @param env 进程环境
 * @returns 写入结果
 */
export function writeFreezeBoundary(
    slug: string,
    requested: string,
    cwd: string = process.cwd(),
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): FreezeWriteResult {
    const path = freezeStatePath(slug, env);
    const boundary = canonicalFreezeBoundary(requested, cwd);
    const parent = dirname(path);
    mkdirSync(parent, {recursive: true, mode: 0o700});
    chmodSync(parent, 0o700);
    return withFileLock(path, "Freeze state write", () => {
        let current: string | null = null;
        try {
            current = readFreezeBoundary(path);
        } catch {
            // 用户明确设置的新边界可以替换无法读取的旧状态
        }
        if (current === boundary) {
            return {changed: false, path, boundary};
        }
        writeFileAtomic(path, `${boundary}\n`, 0o600);
        return {changed: true, path, boundary};
    });
}

/**
 * 删除项目级 Freeze 边界并区分缺失和损坏状态
 * @param slug 项目标识
 * @param env 进程环境
 * @returns 清理结果
 */
export function clearFreezeBoundary(
    slug: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): FreezeClearResult {
    const path = freezeStatePath(slug, env);
    try {
        lstatSync(dirname(path));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return {changed: false, path, removed: "absent", boundary: null};
        }
        throw error;
    }
    return withFileLock(path, "Freeze state removal", () => {
        let boundary: string | null = null;
        let removed: FreezeClearResult["removed"] = "corrupt";
        try {
            boundary = readFreezeBoundary(path);
            removed = boundary === null ? "absent" : "valid";
        } catch {
            // 无法严格读取时只删除状态项，不采信其中的目录
        }
        if (removed !== "absent") {
            rmSync(path, {force: true});
        }
        return {changed: removed !== "absent", path, removed, boundary};
    });
}

/**
 * 检查本次编辑的所有目标，返回第一个越界路径
 * @param boundary 已保存的规范边界
 * @param targets 内容写入或目录项变动涉及的路径
 * @param cwd 请求工作目录
 */
export function checkFreezeBoundary(
    boundary: string,
    targets: readonly {path: string; followFinal: boolean}[],
    cwd: string,
): string | null {
    const directory = boundary.slice(0, -1);
    let confirmed: boolean;
    try {
        confirmed = realpathSync(directory) === directory && statSync(directory).isDirectory();
    } catch (error) {
        throw new Error(`Freeze boundary cannot be confirmed: ${(error as Error).message}`);
    }
    if (!confirmed) {
        throw new Error("Freeze boundary cannot be confirmed: saved physical directory has changed");
    }
    for (const target of targets) {
        const location = physicalPath(target.path, cwd, target.followFinal);
        const path = relative(directory, location);
        if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) {
            return target.path;
        }
    }
    return null;
}
