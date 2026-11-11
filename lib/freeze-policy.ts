/**
 * @fileoverview 管理项目级 Freeze 边界并校验写入目标
 */

import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    readlinkSync,
    realpathSync,
    rmSync,
    statSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, parse, relative, resolve, sep} from "node:path";

import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// 冻结边界文件允许的最大字节数
const MAX_FREEZE_BOUNDARY_BYTES = 4097;
// 项目标识允许的字符
const PROJECT_SLUG = /^[A-Za-z0-9._-]+$/;
// 原子替换中断后可能留下的临时文件后缀
const FREEZE_TEMP_SUFFIX = /^\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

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
        || Buffer.byteLength(content, "utf8") > MAX_FREEZE_BOUNDARY_BYTES
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        return null;
    }
    const boundary = content.slice(0, -1);
    if (
        boundary === "/"
        || boundary === "//"
        || !boundary.endsWith("/")
        || !isAbsolute(boundary)
        || /[\0\r\n]/.test(boundary)
        || `${resolve(boundary)}/` !== boundary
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
    let physical: string;
    try {
        if (!statSync(isAbsolute(requested) ? requested : `${cwd}${sep}${requested}`).isDirectory()) {
            throw new Error(`Freeze path is not a directory: ${requested}`);
        }
        physical = physicalPath(requested, cwd);
    } catch (error) {
        throw new Error(`Freeze directory cannot be resolved: ${requested}: ${(error as Error).message}`);
    }
    if (physical === parse(physical).root) {
        throw new Error("Freeze directory cannot be the filesystem root");
    }
    const boundary = `${physical.replace(/\/+$/, "")}/`;
    if (parseFreezeBoundary(`${boundary}\n`) === null) {
        throw new Error("Freeze directory cannot be represented as canonical state");
    }
    return boundary;
}

/**
 * 清理 Freeze 原子替换留下的临时文件
 * @param path Freeze 状态文件路径
 */
function cleanupFreezeTemps(path: string): void {
    const parent = dirname(path);
    if (!existsSync(parent)) {
        return;
    }
    const prefix = `${basename(path)}.`;
    for (const name of readdirSync(parent)) {
        if (name.startsWith(prefix) && FREEZE_TEMP_SUFFIX.test(name.slice(prefix.length))) {
            rmSync(join(parent, name), {force: true});
        }
    }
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
        cleanupFreezeTemps(path);
        let current: string | null = null;
        try {
            current = readFreezeBoundary(path);
        } catch {
            // 用户明确设置的新边界可以替换无法读取的旧状态
        }
        if (current === boundary) {
            chmodSync(path, 0o600);
            return {changed: false, path, boundary};
        }
        writeFileAtomic(path, `${boundary}\n`, 0o600);
        chmodSync(path, 0o600);
        if (readFreezeBoundary(path) !== boundary) {
            throw new Error("Freeze state write verification failed");
        }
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
    mkdirSync(dirname(path), {recursive: true, mode: 0o700});
    chmodSync(dirname(path), 0o700);
    return withFileLock(path, "Freeze state removal", () => {
        cleanupFreezeTemps(path);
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
        if (readFreezeBoundary(path) !== null) {
            throw new Error("Freeze state removal could not be confirmed");
        }
        return {changed: removed !== "absent", path, removed, boundary};
    });
}

/**
 * 检查写入路径是否位于 Freeze 边界内
 * @param boundary Freeze 边界
 * @param filePath 编辑目标路径
 * @param cwd 请求工作目录
 * @param followFinal 内容写入跟随最终链接，删除或移动原位置检查目录项
 * @returns 检查结果
 */
export function checkFreezeBoundary(
    boundary: string,
    filePath: string,
    cwd = process.cwd(),
    followFinal = true,
): "PASS" | "DENY" {
    const resolvedBoundary = boundary.slice(0, -1);
    try {
        if (physicalPath(resolvedBoundary, cwd) !== resolvedBoundary || !statSync(resolvedBoundary).isDirectory()) {
            throw new Error("saved physical directory has changed");
        }
    } catch (error) {
        throw new Error(`Freeze boundary cannot be confirmed: ${(error as Error).message}`);
    }
    const resolvedFile = physicalPath(filePath, cwd, followFinal);
    if (resolvedFile === resolvedBoundary) {
        return "PASS";
    }
    const relativePath = relative(resolvedBoundary, resolvedFile);
    const inside = relativePath.length > 0
        && relativePath !== ".."
        && !relativePath.startsWith(`..${sep}`)
        && !isAbsolute(relativePath);
    return inside ? "PASS" : "DENY";
}
