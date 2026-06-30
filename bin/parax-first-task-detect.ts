/**
 * @fileoverview 项目状态分类:首发运行时推断"第一件该做的事是什么"。
 * 输出一个枚举令牌(或空),供 first-run-guidance 散文段影射为一句话引导。
 * 用法: bun parax-first-task-detect.ts   stdout=令牌(或空)
 *
 * 契约:
 * - 只输出白名单令牌,或不输出(无信号)。
 * - 不挂:git 调用全带超时,fail-safe 回退空输出。
 * - 仅本机 git + 文件系统,无网络——前缀运行在延时敏感的 skill preamble 里。
 */
import {execFileSync} from "node:child_process";
import {existsSync, readdirSync, statSync} from "node:fs";

/** 合法令牌集;preamble 散文段据此射为一句引导。 */
const TOKENS = [
    "greenfield", "code_node", "code_python", "code_rust", "code_go",
    "code_ruby", "code_ios", "branch_ahead", "dirty_default", "clean_default", "nongit",
] as const;
type TaskToken = (typeof TOKENS)[number];

/** git 封装:2s 超时,失败静默退空串。 */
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

function emit(token: TaskToken): never {
    process.stdout.write(token + "\n");
    process.exit(0);
}

function main(): void {
    // 1. 非 git 仓库
    if (git(["rev-parse", "--is-inside-work-tree"]) !== "true") {
        emit("nongit");
    }

    // 2. 绿场(零提交)
    const commits = parseInt(git(["rev-list", "--count", "HEAD"]) || "0", 10) || 0;
    if (commits === 0) {
        emit("greenfield");
    }

    // 3. 默认分支
    let defBranch = "";
    const symbolic = git(["symbolic-ref", "refs/remotes/origin/HEAD"]);
    if (symbolic && symbolic.startsWith("refs/remotes/")) {
        defBranch = symbolic.replace(/^refs\/remotes\//, "").split("/").slice(1).join("/");
    }
    if (!defBranch) {
        for (const b of ["main", "master"]) {
            if (git(["rev-parse", "--verify", `origin/${b}`])) {
                defBranch = b;
                break;
            }
            if (git(["rev-parse", "--verify", b])) {
                defBranch = b;
                break;
            }
        }
    }
    if (!defBranch) {
        defBranch = "main";
    }
    const current = git(["rev-parse", "--abbrev-ref", "HEAD"]) || "";

    // 4. 特性分支(与远端基准比):有待审代码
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

    // 5. 默认分支上有未提交改动
    const dirty = git(["status", "--porcelain"]);
    if (dirty && (current === defBranch || current === "HEAD" || !current)) {
        emit("dirty_default");
    }

    // 6. 语言建标(根目录,单层 stop-at-first)
    const top = git(["rev-parse", "--show-toplevel"]);
    if (!top) {
        // --show-toplevel 超时或失败 → 无工作树信息,安全退出
        process.exit(0);
    }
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
    // 检测 .xcodeproj 工程文件和 ios/ 目录
    if (existsSync(`${top}/ios`) && statSync(`${top}/ios`).isDirectory()) {
        emit("code_ios");
    }
    try {
        if (readdirSync(top).some((e) => e.endsWith(".xcodeproj"))) {
            emit("code_ios");
        }
    } catch { /* readdir 失败=无分类 */
    }

    // 7. 干净默认分支(有历史,无识别语言)
    if (commits >= 5) {
        emit("clean_default");
    }

    // 8. 无足信信号 → 不输出(引导段沉默)
    process.exit(0);
}

if (import.meta.main) {
    main();
}
