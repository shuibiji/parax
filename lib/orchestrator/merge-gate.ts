/**
 * @fileoverview 汇总工作树各层改动，按路径白名单、软链边界和付费测试禁区判定是否放行
 */

import {realpathSync} from "node:fs";
import {isAbsolute, join, posix, relative, sep} from "node:path";
import {git, physicalPath} from "./worktree-manager";

interface GateInput {
    worktreePath: string;
    baseSha: string;
    allowedPaths: readonly string[];
}

export interface Violation {
    source: "committed" | "staged" | "unstaged" | "untracked";
    path: string;
    reason: "path_escape" | "symlink_escape" | "symlink_loop" | "locked_paid_test" | "outside_allowed_paths";
}

// Git 输出的仓内路径统一用正斜杠分隔
const PAID_TEST = /^test\/skill-e2e-[^/]*\.test\.ts$/;

/**
 * 读取一层差异，保留更名和复制的源路径与目标路径
 * @param root 工作树根目录
 * @param args 基线区间或暂存区选项
 */
function diffPaths(root: string, ...args: string[]): Set<string> {
    // 复制来源即使没有改动也要参与比对
    const output = git(root, "diff", "--name-status", "-z", "-M", "-C", "--find-copies-harder", ...args, "--");
    const fields = output.split("\0");
    const paths = new Set<string>();
    for (let i = 0; i < fields.length - 1;) {
        const status = fields[i++]!;
        paths.add(fields[i++]!);
        if (status.startsWith("R") || status.startsWith("C")) {
            paths.add(fields[i++]!);
        }
    }
    return paths;
}

/**
 * 排除绝对路径和向上穿越的路径
 * @param path 仓内相对路径
 */
function escapes(path: string): boolean {
    return isAbsolute(path) || path.split("/").includes("..");
}

/**
 * 找出提交或暂存区里的软链，避免后续删除或替换遮住原目标
 * @param root 工作树根目录
 * @param source 变更所在层
 */
function storedLinks(root: string, source: Violation["source"]) {
    let entries: string;
    if (source === "committed") {
        entries = git(root, "ls-tree", "-rz", "--format=0 %(objectmode) %(path)", "HEAD");
    } else if (source === "staged") {
        entries = git(root, "ls-files", "-z", "--format=%(stage) %(objectmode) %(path)");
    } else {
        return;
    }
    const links = new Map<string, string>();
    for (const entry of entries.split("\0")) {
        // 未解决冲突的路径没有阶段零，只核对其路径和磁盘落点
        if (entry.startsWith("0 120000 ")) {
            const path = entry.slice(9);
            links.set(join(root, path), `${source === "committed" ? "HEAD" : ""}:${path}`);
        }
    }
    return links;
}

/**
 * 同时检查当前物理落点和 Git 同一层保存的软链目标
 * @param root 工作树根目录
 * @param path 仓内相对路径
 * @param links 该层软链的 Git 对象路径
 */
function linkViolation(root: string, path: string, links?: Map<string, string>): Violation["reason"] | undefined {
    const file = join(root, path);
    const snapshots = links?.size ? [{root, links}, undefined] : [undefined];
    let reason: Violation["reason"] | undefined;
    for (const snapshot of snapshots) {
        try {
            const resolved = relative(root, physicalPath(file, snapshot)).split(sep).join("/");
            if (PAID_TEST.test(resolved)) {
                return "locked_paid_test";
            }
            if (escapes(resolved)) {
                reason = "symlink_escape";
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ELOOP") {
                throw error;
            }
            reason ??= "symlink_loop";
        }
    }
    return reason;
}

/**
 * 在工作进程退出后逐层检查全部改动，白名单以斜杠结尾的项按目录匹配
 * @param input 工作树目录、分叉基线和本次允许修改的路径
 */
export function checkIntegrationGate(input: GateInput) {
    const root = realpathSync(input.worktreePath);
    const allowed = input.allowedPaths.filter(path => !escapes(path)).map(path => posix.normalize(path));
    const changes = {
        committed: diffPaths(root, `${input.baseSha}..HEAD`),
        staged: diffPaths(root, "--cached"),
        unstaged: diffPaths(root),
        untracked: git(root, "ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean),
    };
    const violations: Violation[] = [];
    for (const source of Object.keys(changes) as Violation["source"][]) {
        const links = storedLinks(root, source);
        for (const raw of changes[source]) {
            if (escapes(raw)) {
                violations.push({source, path: raw, reason: "path_escape"});
                continue;
            }
            const path = posix.normalize(raw);
            if (PAID_TEST.test(path)) {
                violations.push({source, path, reason: "locked_paid_test"});
                continue;
            }
            const permitted = allowed.some(rule => rule === "." || (rule.endsWith("/") ? path.startsWith(rule) : path === rule));
            const reason = linkViolation(root, path, links);
            if (!permitted && (!reason || reason === "symlink_loop")) {
                violations.push({source, path, reason: "outside_allowed_paths"});
            } else if (reason) {
                violations.push({source, path, reason});
            }
        }
    }
    return {ok: violations.length === 0, violations};
}
