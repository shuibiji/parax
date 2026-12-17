/**
 * @fileoverview 算出项目代号、项目状态目录和分支名片段
 */

import {existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from "node:fs";
import {basename, dirname, isAbsolute, join, win32} from "node:path";

import {normalizeGitRemote, paraxDbPath, withParaxDbReadOnly} from "../lib/db";
import {legacyProjectSlug} from "../lib/db/migrate";
import {originUrl, outermostRemoteRepo, paraxStateRoot} from "../lib/project-settings.ts";

// ParaX 默认数据根目录
export const DATA_ROOT = "~/.parax";

// 认定项目最外层的标记文件，.git 另外按文件或目录判断
const STRONG_MARKERS = [".project.yaml", "package.json", "pyproject.toml", "Cargo.toml", "Gemfile", "go.mod"];
// 没有上面那些标记时用来认项目最外层的文件
const WEAK_MARKERS = ["README.md", "README", "README.rst", "LICENSE", "LICENSE.md"];
// 往上找的最多层数
const MAX_DEPTH = 64;

/**
 * 只保留项目代号允许的字母、数字、点、下划线和连字符
 * @param value 原始文字
 * @returns 去掉其他字符后的文字
 */
function keepSlugCharacters(value: string): string {
    return value.replace(/[^A-Za-z0-9._-]/g, "");
}

/**
 * 判断路径是不是普通文件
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
    const slug = keepSlugCharacters(match ? `${match[1]}-${match[2]}` : trimmed);
    return slug === "." || slug === ".." ? "" : slug;
}

/**
 * 按主仓和镜像匹配已登记的项目，正式库缺席时查迁入前的归属
 * @param root 状态根目录
 * @param url 最外层仓库的远端地址
 */
function registeredSlug(root: string, url: string): string | undefined {
    try {
        const remote = normalizeGitRemote(url);
        if (!statSync(paraxDbPath(root), {throwIfNoEntry: false})) {
            return legacyProjectSlug(root, remote);
        }
        return withParaxDbReadOnly(root, (db) => db.query<{slug: string}, [string]>(`SELECT slug FROM parax_projects
            WHERE git_remote = ?1 OR ?1 IN (SELECT value FROM json_each(mirror_remotes_json))`)
            .get(remote))?.slug;
    } catch {
        return undefined;
    }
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
 * 生成项目专属状态目录
 *
 * 只保留项目代号允许的字符，避免外部输入逃出项目目录
 * @param slug 项目代号
 * @returns 状态根目录下的项目路径
 */
export function projectDir(slug: string): string {
    const cleaned = keepSlugCharacters(slug);
    const safe = cleaned.length > 0 && !/^\.+$/.test(cleaned) ? cleaned : "unknown";
    return join(process.env.PARAX_STATE_ROOT || DATA_ROOT, "projects", safe);
}

/**
 * 将 Git 分支名转换为安全文件名片段
 * @param raw 原始分支名
 * @returns 清理后的分支名或 unknown
 */
export function sanitizeBranch(raw: string): string {
    const cleaned = raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return cleaned.length ? cleaned : "unknown";
}

/**
 * 算出当前目录的项目代号：环境变量、当前目录的记录、最外层带 origin 的仓库、项目最外层目录名、当前目录名，最后用 unknown
 * @param cwd 推导所在的目录
 * @param persistCache 是否把算出的项目代号写入缓存
 * @returns 当前项目代号
 */
export function deriveSlug(cwd: string = process.cwd(), persistCache = false): string {
    const fromEnv = (process.env.PARAX_PROJECT_SLUG ?? "") !== "";
    let slug = keepSlugCharacters(process.env.PARAX_PROJECT_SLUG ?? "");
    const projectRoot = slug === "" ? outermostProjectRoot(cwd) : "";
    const root = paraxStateRoot();
    // Windows 盘符和共享目录统一大小写与分隔符，保留 POSIX 路径的大小写
    const cacheKey = /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(cwd)
        ? encodeURIComponent(win32.resolve(cwd).toLowerCase())
        : cwd.replaceAll("/", "_");
    const cacheFile = join(root, "slug-cache", cacheKey);
    if (slug === "") {
        const cached = keepSlugCharacters(readCache(cacheFile));
        if (cached !== "") {
            // 两种记录要重新算：子目录记成了自己的名字；上层空 .git 的目录名盖住了下面带 origin 的仓库
            const subdirShape = cached === keepSlugCharacters(basename(cwd))
                && projectRoot !== ""
                && projectRoot !== cwd;
            let strayRepoShape = false;
            if (
                !subdirShape
                && projectRoot !== ""
                && cached === keepSlugCharacters(basename(projectRoot))
                && existsSync(join(projectRoot, ".git"))
                && originUrl(projectRoot) === ""
            ) {
                const remote = outermostRemoteRepo(cwd);
                strayRepoShape = remote.url !== "" && remote.root !== projectRoot;
            }
            if (!subdirShape && !strayRepoShape) {
                slug = cached;
            }
        }
    }
    if (slug === "") {
        const remote = outermostRemoteRepo(cwd);
        slug = remote.url ? registeredSlug(root, remote.url) ?? remoteSlug(remote.url) : "";
    }
    if (slug === "" && projectRoot !== "") {
        slug = keepSlugCharacters(basename(projectRoot));
    }
    if (slug === "") {
        slug = keepSlugCharacters(basename(cwd));
    }
    if (persistCache && slug !== "" && !fromEnv && readCache(cacheFile) !== slug) {
        writeCache(cacheFile, slug);
    }
    return slug !== "" ? slug : "unknown";
}

/**
 * 检查显式指定的状态目录是否为绝对路径
 */
export function assertAbsoluteStateRoot(): void {
    if (process.env.PARAX_STATE_ROOT !== undefined && !isAbsolute(process.env.PARAX_STATE_ROOT)) {
        throw new Error("ParaX state root must be absolute");
    }
}

/**
 * 输出当前项目代号，或用 branch 子命令清理分支名
 */
function main(): void {
    const [cmd, name] = process.argv.slice(2);
    if (cmd === "branch") {
        process.stdout.write(sanitizeBranch(name ?? ""));
        return;
    }
    if (cmd !== undefined) {
        process.stderr.write("usage: parax-slug.ts [branch <name>]\n");
        process.exitCode = 1;
        return;
    }
    try {
        assertAbsoluteStateRoot();
    } catch (error) {
        console.error((error as Error).message);
        process.exitCode = 1;
        return;
    }
    process.stdout.write(deriveSlug(process.cwd(), true));
}

if (import.meta.main) {
    main();
}
