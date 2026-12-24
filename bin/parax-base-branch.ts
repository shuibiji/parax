/**
 * @fileoverview 探测代码评审使用的托管平台和基线分支
 */

import {execFileSync} from "node:child_process";

// 支持的代码托管平台
type Platform = "github" | "gitlab" | "unknown";

/**
 * 执行带超时的外部命令
 * @param cmd 命令名称
 * @param args 命令参数
 * @returns 标准输出或空字符串
 */
function sh(cmd: string, args: string[]): string {
    try {
        return execFileSync(cmd, args, {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 15000,
        }).trim();
    } catch {
        return "";
    }
}

/**
 * 根据远端地址和命令行登录状态识别托管平台
 * @returns 托管平台
 */
function detectPlatform(): Platform {
    const url = sh("git", ["remote", "get-url", "origin"]);
    if (url.includes("github.com")) {
        return "github";
    }
    if (url.includes("gitlab")) {
        return "gitlab";
    }
    try {
        execFileSync("gh", ["auth", "status"], {stdio: "ignore", timeout: 15000});
        return "github";
    } catch {
        // GitHub 命令不可用时继续探测 GitLab
    }
    try {
        execFileSync("glab", ["auth", "status"], {stdio: "ignore", timeout: 15000});
        return "gitlab";
    } catch {
        // GitLab 命令不可用时返回未知平台
    }
    return "unknown";
}

/**
 * 读取 GitHub 拉取请求或仓库的基线分支
 * @returns 基线分支或空字符串
 */
function githubBase(): string {
    const pullRequest = sh("gh", ["pr", "view", "--json", "baseRefName", "-q", ".baseRefName"]);
    if (pullRequest) {
        return pullRequest;
    }
    return sh("gh", ["repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"]);
}

/**
 * 从 GitLab 返回的顶层对象读取分支名
 * @param output 命令输出
 * @param field 分支字段
 */
function gitlabBranch(output: string, field: "target_branch" | "default_branch"): string {
    try {
        // glab 可能在 JSON 前输出提示行
        const branch = JSON.parse(output.replace(/^[^{]*\n(?=\{)/, ""))?.[field];
        return typeof branch === "string" ? branch : "";
    } catch {
        return "";
    }
}

/**
 * 读取 GitLab 合并请求或仓库的基线分支
 * @returns 基线分支或空字符串
 */
function gitlabBase(): string {
    return gitlabBranch(sh("glab", ["mr", "view", "-F", "json"]), "target_branch")
        || gitlabBranch(sh("glab", ["repo", "view", "-F", "json"]), "default_branch");
}

/**
 * 从本地 Git 引用推导基线分支
 * @returns 基线分支或空字符串
 */
function gitNativeBase(): string {
    const symbolic = sh("git", ["symbolic-ref", "refs/remotes/origin/HEAD"]);
    if (symbolic) {
        return symbolic.replace(/^refs\/remotes\/origin\//, "");
    }
    if (sh("git", ["rev-parse", "--verify", "refs/remotes/origin/main"])) {
        return "main";
    }
    if (sh("git", ["rev-parse", "--verify", "refs/remotes/origin/master"])) {
        return "master";
    }
    return "";
}

/**
 * 按平台和本地引用确定基线分支
 * @param platform 托管平台
 * @param fallbackBase 所有查询都没有结果时采用的分支名
 * @returns 基线分支
 */
function detectBaseBranch(platform: Platform, fallbackBase = "main"): string {
    let base = "";
    if (platform === "github") {
        base = githubBase();
    } else if (platform === "gitlab") {
        base = gitlabBase();
    }
    if (!base) {
        base = gitNativeBase();
    }
    if (base) {
        return base;
    }
    process.stderr.write("BASE_SOURCE: fallback\n");
    return fallbackBase;
}

/**
 * 输出托管平台和基线分支
 */
function main(): void {
    const platform = detectPlatform();
    const base = detectBaseBranch(platform, process.argv[2] === "--fallback-base" ? process.argv[3] : undefined);
    process.stdout.write(`PLATFORM: ${platform}\n`);
    process.stdout.write(`BASE_BRANCH: ${base}\n`);
}

if (import.meta.main) {
    main();
}
