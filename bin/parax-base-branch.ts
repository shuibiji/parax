/**
 * @fileoverview 基线分支探测:这个分支的工作该跟哪条分支比。
 * 探测链从强到弱:开着的 PR/MR 的目标分支(gh/glab)→ 仓库默认分支(gh/glab API)
 * → git 本地推断(origin/HEAD 符号引用 → origin/main → origin/master)→ 兜底 main。
 * 平台从 origin URL 判;URL 认不出再试 gh/glab 登录态(覆盖自建域名)。
 * 输出两行:PLATFORM: github|gitlab|unknown 与 BASE_BRANCH: <名>,
 * 供 skill 散文把 <base> 代换成真实分支名,平台值供后续对接 gh/glab 的步骤复用。
 * 用法: bun parax-base-branch.ts
 */
import {execFileSync} from "node:child_process";

/** 托管平台;unknown = 只能走 git 本地推断。 */
type Platform = "github" | "gitlab" | "unknown";

/** 外部命令快捷封装;失败静默退空串(每一级探测失败都自然滑向下一级)。 */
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

/** 平台判定:origin URL 含 github.com/gitlab → 直接定;认不出再看 gh/glab 登录态。 */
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
    } catch { /* 未装或未登录 → 试下一个 */
    }
    try {
        execFileSync("glab", ["auth", "status"], {stdio: "ignore", timeout: 15000});
        return "gitlab";
    } catch { /* 未装或未登录 → unknown */
    }
    return "unknown";
}

/** GitHub:PR 目标分支 → 仓库默认分支;都拿不到退空。 */
function githubBase(): string {
    const pr = sh("gh", ["pr", "view", "--json", "baseRefName", "-q", ".baseRefName"]);
    if (pr) {
        return pr;
    }
    return sh("gh", ["repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"]);
}

/** GitLab:MR 目标分支 → 仓库默认分支;字段用正则抽,避免 CLI 输出夹杂非 JSON 行。 */
function gitlabBase(): string {
    const mr = sh("glab", ["mr", "view", "-F", "json"]);
    const target = mr.match(/"target_branch"\s*:\s*"([^"]+)"/)?.[1];
    if (target) {
        return target;
    }
    const repo = sh("glab", ["repo", "view", "-F", "json"]);
    return repo.match(/"default_branch"\s*:\s*"([^"]+)"/)?.[1] ?? "";
}

/** git 本地推断:origin/HEAD 符号引用 → origin/main → origin/master;都没有退空。 */
function gitNativeBase(): string {
    const symbolic = sh("git", ["symbolic-ref", "refs/remotes/origin/HEAD"]);
    if (symbolic) {
        return symbolic.replace(/^refs\/remotes\/origin\//, "");
    }
    if (sh("git", ["rev-parse", "--verify", "origin/main"])) {
        return "main";
    }
    if (sh("git", ["rev-parse", "--verify", "origin/master"])) {
        return "master";
    }
    return "";
}

/** 全链探测;平台途径失败滑向 git 推断,全部失败静默兜底 main。 */
function detectBaseBranch(platform: Platform): string {
    let base = "";
    if (platform === "github") {
        base = githubBase();
    } else if (platform === "gitlab") {
        base = gitlabBase();
    }
    if (!base) {
        base = gitNativeBase();
    }
    return base || "main";
}

function main(): void {
    const platform = detectPlatform();
    const base = detectBaseBranch(platform);
    process.stdout.write(`PLATFORM: ${platform}\n`);
    process.stdout.write(`BASE_BRANCH: ${base}\n`);
}

if (import.meta.main) {
    main();
}
