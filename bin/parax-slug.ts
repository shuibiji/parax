/**
 * @fileoverview 算出项目代号、项目状态目录和分支名片段
 */

import {existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join} from "node:path";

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
 * 读取目录所在仓库的 origin 地址
 * @param dir 仓库目录
 * @returns origin 地址，没有时为空字符串
 */
function originUrl(dir: string): string {
    const result = Bun.spawnSync(["git", "-C", dir, "remote", "get-url", "origin"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    return result.exitCode === 0 ? result.stdout.toString().trim() : "";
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
 * 从目录往上找最外层那个带 origin 的 Git 仓库
 * @param start 开始的目录
 * @returns 仓库目录和 origin 地址，找不到时都为空字符串
 */
function outermostRemoteRepo(start: string): {root: string; url: string} {
    let found = {root: "", url: ""};
    let dir = start;
    for (let depth = 0; dir !== "" && dir !== "/" && depth < MAX_DEPTH; depth += 1) {
        if (existsSync(join(dir, ".git"))) {
            const url = originUrl(dir);
            if (url) {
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
 * 返回状态目录里记录某个目录项目代号的文件
 * @param dir 当前目录
 * @returns 记录文件路径
 */
function slugCacheFile(dir: string): string {
    const stateRoot = process.env.PARAX_STATE_ROOT || join(process.env.HOME ?? homedir(), ".parax");
    return join(stateRoot, "slug-cache", dir.replace(/\//g, "_"));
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
export function deriveSlug(cwd: string = process.cwd(), persistCache = true): string {
    const fromEnv = (process.env.PARAX_PROJECT_SLUG ?? "") !== "";
    let slug = keepSlugCharacters(process.env.PARAX_PROJECT_SLUG ?? "");
    const projectRoot = slug === "" ? outermostProjectRoot(cwd) : "";
    const cacheFile = slugCacheFile(cwd);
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
        slug = remote.url ? remoteSlug(remote.url) : "";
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
    process.stdout.write(deriveSlug());
}

if (import.meta.main) {
    main();
}
