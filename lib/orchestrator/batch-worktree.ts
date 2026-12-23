/**
 * @fileoverview 创建和巡检同基线隔离工作树，按确认结果清理自建分支
 */

import {lstatSync, readlinkSync, realpathSync} from "node:fs";
import {isAbsolute, parse, resolve, sep} from "node:path";
import {worktreeBrowserKey} from "../browser/browser-state";

interface Worktree {
    repoRoot: string;
    worktreePath: string;
    branchName: string;
}

type Cleanup = {merged: boolean; verified: boolean} | {cancelled: boolean; workersExited: boolean};

/**
 * 在指定仓库执行 Git，原样保留路径和分隔符
 * @param cwd 仓库目录
 * @param args 命令参数
 */
export function git(cwd: string, ...args: string[]): string {
    const result = Bun.spawnSync(["git", ...args], {cwd, stdout: "pipe", stderr: "pipe"});
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.toString().trimEnd());
    }
    return result.stdout.toString();
}

/**
 * 按文件系统顺序解析软链，保留已删除或尚未创建的路径后缀
 * @param path 待检查的绝对路径
 * @param snapshot 工作树的物理根目录和指定 Git 层的软链
 */
export function physicalPath(path: string, snapshot?: {root: string; links: Map<string, string>}): string {
    const following = new Set<string>();
    const separator = sep === "/" ? "/" : /[\\/]/;

    /**
     * 先解析链接本身，再接着处理后面的路径段
     * @param absolute 待展开的绝对路径
     */
    function walk(absolute: string): string {
        let current = parse(absolute).root;
        for (const part of absolute.slice(current.length).split(separator)) {
            const next = resolve(current, part);
            let target: string | undefined;
            // 工作树外的入口别名按磁盘解析，树内目录按对应快照解析
            if (snapshot && next.startsWith(snapshot.root + sep)) {
                const spec = snapshot.links.get(next);
                if (spec) {
                    target = git(snapshot.root, "cat-file", "blob", spec);
                }
            } else {
                let link = false;
                try {
                    link = lstatSync(next, {throwIfNoEntry: false})?.isSymbolicLink() ?? false;
                    if (link) {
                        current = realpathSync.native(next);
                        continue;
                    }
                } catch (error) {
                    const code = (error as NodeJS.ErrnoException).code;
                    if (code !== "ENOENT" && code !== "ENOTDIR") {
                        throw error;
                    }
                    if (link) {
                        target = readlinkSync(next);
                    }
                }
            }
            if (target === undefined) {
                current = next;
                continue;
            }
            if (following.has(next)) {
                throw Object.assign(new Error(`Symbolic link loop: ${next}`), {code: "ELOOP"});
            }
            following.add(next);
            current = walk(isAbsolute(target) ? target : `${current}${sep}${target}`);
            following.delete(next);
        }
        return current;
    }
    return walk(path);
}

/**
 * 读取 Git 登记的主树和附属工作树
 * @param repoRoot 仓库根目录
 */
function worktrees(repoRoot: string) {
    const records = git(repoRoot, "worktree", "list", "--porcelain", "-z").split("\0\0");
    return records.filter(Boolean).map(record => {
        const fields = record.split("\0");
        return {path: resolve(fields[0]!.slice("worktree ".length)), fields};
    });
}

/**
 * 从指定基线创建独立分支，用 Git 工作树锁记录创建时的分支名
 * @param tree 仓库、隔离目录、分支和基线
 */
export function createWorktree(tree: Worktree & {baseSha: string}): void {
    const {repoRoot, branchName, baseSha} = tree;
    const path = physicalPath(resolve(repoRoot, tree.worktreePath));
    for (const {path: root} of worktrees(repoRoot)) {
        if (path === root || path.startsWith(root + sep) || root.startsWith(path + sep)) {
            throw new Error(`Worktree overlaps ${root}`);
        }
    }
    git(repoRoot, "worktree", "add", "-b", branchName, "--lock", "--reason", `parax:${branchName}`, path, baseSha);
}

/**
 * 只读核对附属工作树的登记路径、当前分支和创建标记
 * @param tree 待巡检的工作树
 */
export function inspectWorktree(tree: Worktree): string | undefined {
    const {repoRoot, branchName} = tree;
    const path = physicalPath(resolve(repoRoot, tree.worktreePath));
    return worktrees(repoRoot).slice(1).find(entry => entry.path === path
        && entry.fields.includes(`branch refs/heads/${branchName}`)
        && entry.fields.includes(`locked parax:${branchName}`))?.path;
}

/**
 * 仅在合入复验通过或确认取消且子进程全退后清理受管工作树
 * @param tree 受管工作树
 * @param result 集成端确认的清理条件
 */
export function cleanupWorktree(tree: Worktree, result: Cleanup) {
    const ready = "merged" in result ? result.merged && result.verified : result.cancelled && result.workersExited;
    if (!ready) {
        throw new Error("Worktree cleanup is not confirmed");
    }
    const path = inspectWorktree(tree);
    if (!path) {
        throw new Error("Refusing to remove an unmanaged worktree");
    }
    const {repoRoot, branchName} = tree;
    const browserKey = worktreeBrowserKey(tree.worktreePath);
    // Git 要求用两次 force 显式移除带锁的工作树
    git(repoRoot, "worktree", "remove", "--force", "--force", path);
    git(repoRoot, "branch", "-D", "--", branchName);
    return browserKey;
}
