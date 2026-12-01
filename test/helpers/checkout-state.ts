/**
 * @fileoverview 记录 Git 工作区状态与文件原始字节
 */
import {lstatSync, readFileSync, readlinkSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

/**
 * 工作区路径的类型、权限和内容
 */
export interface CheckoutFileSnapshot {
    path: string;
    kind: "file" | "symlink" | "other" | "missing";
    mode?: number;
    size?: number;
    bytes?: string;
    target?: string;
}

/**
 * Git 引用、索引和工作区文件快照
 */
export interface CheckoutStateSnapshot {
    head: string;
    symbolicHead: string;
    refs: string;
    status: string;
    indexEntries: string;
    indexDiff: string;
    worktreeDiff: string;
    trackedDiff: string;
    localConfig: string;
    tracked: CheckoutFileSnapshot[];
    untracked: CheckoutFileSnapshot[];
}

/**
 * 执行 Git 命令并返回标准输出
 * @param root 仓库根目录
 * @param args Git 参数
 * @param allowExitOne 是否接受退出码一
 * @returns 标准输出字节
 */
function git(root: string, args: readonly string[], allowExitOne = false): Buffer {
    const result = spawnSync("git", args, {
        cwd: root,
        encoding: "buffer",
        maxBuffer: 64 * 1024 * 1024,
    });
    if (result.status !== 0 && !(allowExitOne && result.status === 1)) {
        throw new Error(
            `git ${args.join(" ")} failed (${result.status ?? "signal"}): ` +
            Buffer.from(result.stderr ?? "").toString("utf8"),
        );
    }
    return Buffer.from(result.stdout ?? "");
}

/**
 * 读取并排序 Git 返回的零分隔路径
 * @param root 仓库根目录
 * @param args Git 参数
 * @returns 排序后的路径
 */
function listedPaths(root: string, args: readonly string[]): string[] {
    return git(root, args).toString("utf8")
        .split("\0")
        .filter(Boolean)
        .sort();
}

/**
 * 读取单个路径的类型、权限和内容
 * @param root 仓库根目录
 * @param path 仓库内路径
 * @returns 路径快照
 */
function snapshotFile(root: string, path: string): CheckoutFileSnapshot {
    const absolute = join(root, path);
    try {
        const stat = lstatSync(absolute);
        const mode = stat.mode & 0o7777;
        if (stat.isSymbolicLink()) {
            return {path, kind: "symlink", mode, target: readlinkSync(absolute)};
        }
        if (stat.isFile()) {
            return {
                path,
                kind: "file",
                mode,
                size: stat.size,
                bytes: readFileSync(absolute).toString("latin1"),
            };
        }
        return {path, kind: "other", mode};
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
            return {path, kind: "missing"};
        }
        throw error;
    }
}

/**
 * 采集引用、索引和文件字节的完整工作区快照
 *
 * Git 忽略文件不属于工作区对比范围
 * @param root 仓库根目录
 * @returns 工作区快照
 */
export function checkoutStateSnapshot(root: string): CheckoutStateSnapshot {
    const trackedPaths = listedPaths(root, ["ls-files", "-z"]);
    const untrackedPaths = listedPaths(root, [
        "ls-files", "--others", "--exclude-standard", "-z",
    ]);
    /**
     * 读取 Git 文本输出
     * @param args Git 参数
     * @param allowExitOne 是否接受退出码一
     * @returns 文本输出
     */
    const text = (args: readonly string[], allowExitOne = false): string => {
        return git(root, args, allowExitOne).toString("latin1");
    };

    return {
        head: text(["rev-parse", "HEAD"]).trim(),
        symbolicHead: text(["symbolic-ref", "--quiet", "HEAD"], true).trim(),
        refs: text(["for-each-ref", "--format=%(refname):%(objectname)", "refs"]),
        status: text(["status", "--porcelain=v1", "--untracked-files=all"]),
        indexEntries: text(["ls-files", "--stage", "-z"]),
        indexDiff: text(["diff", "--binary", "--no-ext-diff", "--cached", "HEAD", "--"]),
        worktreeDiff: text(["diff", "--binary", "--no-ext-diff", "--"]),
        trackedDiff: text(["diff", "--binary", "--no-ext-diff", "HEAD", "--"]),
        localConfig: text(["config", "--local", "--null", "--list"]),
        tracked: trackedPaths.map((path) => snapshotFile(root, path)),
        untracked: untrackedPaths.map((path) => snapshotFile(root, path)),
    };
}
