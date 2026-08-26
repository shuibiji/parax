/**
 * @fileoverview 根据首次运行时的仓库状态推荐起始任务
 */

import {execFileSync} from "node:child_process";
import {existsSync, readdirSync, statSync} from "node:fs";

// 首次任务检测允许输出的令牌
const TOKENS = [
    "greenfield", "code_node", "code_python", "code_rust", "code_go",
    "code_ruby", "code_ios", "branch_ahead", "dirty_default", "clean_default", "nongit",
] as const;

// 首次任务令牌类型
type TaskToken = (typeof TOKENS)[number];

/**
 * 执行带超时的 Git 命令
 * @param args Git 命令参数
 * @returns 标准输出或空字符串
 */
function git(args: string[]): string {
    try {
        return execFileSync("git", args, {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 2000,
        }).trim();
    } catch {
        return "";
    }
}

/**
 * 输出首次任务令牌并结束进程
 * @param token 首次任务令牌
 */
function emit(token: TaskToken): never {
    process.stdout.write(token + "\n");
    process.exit(0);
}

/**
 * 检查仓库状态并输出第一个匹配的任务令牌
 */
function main(): void {
    // 非 Git 仓库
    if (git(["rev-parse", "--is-inside-work-tree"]) !== "true") {
        emit("nongit");
    }

    // 零提交仓库
    const commits = parseInt(git(["rev-list", "--count", "HEAD"]) || "0", 10) || 0;
    if (commits === 0) {
        emit("greenfield");
    }

    // 默认分支
    let defBranch = "";
    const symbolic = git(["symbolic-ref", "refs/remotes/origin/HEAD"]);
    if (symbolic && symbolic.startsWith("refs/remotes/")) {
        defBranch = symbolic.replace(/^refs\/remotes\//, "").split("/").slice(1).join("/");
    }
    if (!defBranch) {
        for (const branch of ["main", "master"]) {
            if (git(["rev-parse", "--verify", `origin/${branch}`])) {
                defBranch = branch;
                break;
            }
        }
        if (!defBranch) {
            defBranch = "main";
        }
    }
    if (!defBranch) {
        defBranch = "main";
    }
    const current = git(["rev-parse", "--abbrev-ref", "HEAD"]) || "";

    // 特性分支存在待评审提交
    if (current && current !== defBranch && current !== "HEAD") {
        let base = "";
        if (git(["rev-parse", "--verify", `origin/${defBranch}`])) {
            base = `origin/${defBranch}`;
        } else if (git(["rev-parse", "--verify", defBranch])) {
            base = defBranch;
        }
        if (base) {
            const ahead = parseInt(git(["rev-list", "--count", `${base}..HEAD`]) || "0", 10) || 0;
            if (ahead > 0) {
                emit("branch_ahead");
            }
        }
    }

    // 默认分支存在未提交改动
    const dirty = git(["status", "--porcelain"]);
    if (dirty && (current === defBranch || current === "HEAD" || !current)) {
        emit("dirty_default");
    }

    // 根目录语言标记
    const top = git(["rev-parse", "--show-toplevel"]);
    if (!top) {
        // 无法读取工作树时保持静默
        process.exit(0);
    }
    // 检查文件是否存在于仓库根目录
    /**
     * 判断仓库顶层是否存在指定文件
     * @param name 文件名
     * @returns 是否存在
     */
    const existsAtTop = (name: string) => existsSync(`${top}/${name}`);
    if (existsAtTop("package.json")) {
        emit("code_node");
    }
    if (existsAtTop("pyproject.toml") || existsAtTop("setup.py") || existsAtTop("requirements.txt")) {
        emit("code_python");
    }
    if (existsAtTop("Cargo.toml")) {
        emit("code_rust");
    }
    if (existsAtTop("go.mod")) {
        emit("code_go");
    }
    if (existsAtTop("Gemfile")) {
        emit("code_ruby");
    }
    // 检测 iOS 目录和 Xcode 工程
    if (existsSync(`${top}/ios`) && statSync(`${top}/ios`).isDirectory()) {
        emit("code_ios");
    }
    try {
        if (readdirSync(top).some((entry) => entry.endsWith(".xcodeproj"))) {
            emit("code_ios");
        }
    } catch {
        // 读取失败时不分类
    }

    // 有历史的干净默认分支
    if (commits >= 5) {
        emit("clean_default");
    }

    // 没有足够信号时保持静默
    process.exit(0);
}

if (import.meta.main) {
    main();
}
