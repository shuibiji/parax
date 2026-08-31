#!/usr/bin/env bun
/**
 * @fileoverview 计算并输出宿主感知的下一发布版本
 */

import {spawnSync} from "node:child_process";
import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

import {
    parseVersionContent,
    parseVersionValue,
    resolveVersionArtifactPath,
} from "../lib/version-artifact.ts";

// 版本提升级别
type Bump = "major" | "minor" | "patch";
// 三段式版本元组
type Version = [number, number, number];

// 开放请求已认领的版本
interface ClaimedPR {
    pr: number;
    branch: string;
    version: string;
    url?: string;
}

// 同仓库兄弟工作区的版本状态
interface Sibling {
    path: string;
    branch: string;
    version: string;
    last_commit_ts: number;
    has_open_pr: boolean;
    is_active: boolean;
}

// 下一发布版本的固定输出结构
interface Output {
    version: string;
    current_version: string;
    base_version: string;
    version_path: string;
    bump: Bump;
    host: "github" | "gitlab" | "unknown";
    offline: boolean;
    claimed: ClaimedPR[];
    siblings: Sibling[];
    active_siblings: Sibling[];
    reason: string;
    warnings: string[];
}

// 活跃兄弟工作区的最大提交年龄
const ACTIVE_SIBLING_MAX_AGE_S = 24 * 60 * 60;
// GitHub 内容请求的并发上限
const GH_API_CONCURRENCY = 10;

/**
 * 解析严格的三段式版本号
 *
 * @param value 待解析的版本文本
 * @returns 版本元组；格式无效时返回 null
 */
function parseVersion(value: string): Version | null {
    const parsed = parseVersionValue(value);
    if (!parsed) {
        return null;
    }
    const [major, minor, patch] = parsed.split(".").map(Number);
    return [major!, minor!, patch!];
}

/**
 * 将版本元组格式化为三段式文本
 *
 * @param version 待格式化的版本元组
 * @returns 三段式版本文本
 */
function fmtVersion(version: Version): string {
    return version.join(".");
}

/**
 * 按指定级别提升版本号
 *
 * @param version 当前版本元组
 * @param level 升级级别
 * @returns 提升后的版本元组
 */
function bumpVersion(version: Version, level: Bump): Version {
    switch (level) {
        case "major":
            return [version[0] + 1, 0, 0];
        case "minor":
            return [version[0], version[1] + 1, 0];
        case "patch":
            return [version[0], version[1], version[2] + 1];
    }
}

/**
 * 比较两个版本元组
 *
 * @param left 左侧版本
 * @param right 右侧版本
 * @returns 负数、零或正数，分别表示左侧更小、相等或更大
 */
function cmpVersion(left: Version, right: Version): number {
    for (let index = 0; index < 3; index++) {
        if (left[index] !== right[index]) {
            return left[index]! - right[index]!;
        }
    }
    return 0;
}

/**
 * 选择避开已认领版本的下一个发布号
 *
 * @param base 基准版本
 * @param claimed 已认领的版本
 * @param level 升级级别
 * @returns 选中的版本及选择原因
 */
function pickNextSlot(
    base: Version,
    claimed: Version[],
    level: Bump,
): {version: Version; reason: string} {
    const candidate = bumpVersion(base, level);
    const sortedClaimed = [...claimed].sort(cmpVersion);
    const highest = sortedClaimed[sortedClaimed.length - 1];
    if (highest && cmpVersion(highest, base) > 0) {
        // 队列已越过基准版本时，从最高认领号继续升级
        const bumpedPastHighest = bumpVersion(highest, level);
        if (cmpVersion(bumpedPastHighest, candidate) > 0) {
            return {version: bumpedPastHighest, reason: `bumped past claimed ${fmtVersion(highest)}`};
        }
    }
    return {version: candidate, reason: "no collision; clean bump from base"};
}

/**
 * 同步执行外部命令并收集输出
 *
 * @param command 可执行文件名
 * @param args 命令参数
 * @param timeoutMs 超时时间，单位为毫秒
 * @returns 命令是否成功及标准输出和错误输出
 */
function runCommand(
    command: string,
    args: string[],
    timeoutMs = 15_000,
): {ok: boolean; stdout: string; stderr: string} {
    const result = spawnSync(command, args, {
        encoding: "utf8",
        timeout: timeoutMs,
    });
    let stderr = result.stderr ?? "";
    if (!stderr && result.error) {
        stderr = String(result.error);
    }
    return {
        ok: result.status === 0 && !result.error,
        stdout: result.stdout ?? "",
        stderr,
    };
}

/**
 * 按参数、仓库配置和默认值解析版本文件路径
 *
 * @param override 命令行指定的版本文件路径
 * @param repoRoot 仓库根目录
 * @returns 相对仓库根目录的版本文件路径
 */
function resolveVersionPath(override: string | undefined, repoRoot: string): string {
    return resolveVersionArtifactPath(repoRoot, override).relativePath;
}

/**
 * 查找当前仓库的顶层目录
 *
 * @returns 仓库顶层目录；查询失败时返回当前目录
 */
function repoToplevel(): string {
    const result = runCommand("git", ["rev-parse", "--show-toplevel"]);
    if (result.ok) {
        return result.stdout.trim();
    }
    return process.cwd();
}

/**
 * 识别当前仓库使用的代码托管平台
 *
 * @returns GitHub、GitLab 或未知平台标记
 */
function detectHost(): "github" | "gitlab" | "unknown" {
    const remote = runCommand("git", ["remote", "get-url", "origin"]);
    if (remote.ok) {
        const url = remote.stdout.trim();
        if (url.includes("github.com")) {
            return "github";
        }
        if (url.includes("gitlab")) {
            return "gitlab";
        }
    }
    const gh = runCommand("gh", ["auth", "status"]);
    if (gh.ok) {
        return "github";
    }
    const glab = runCommand("glab", ["auth", "status"]);
    if (glab.ok) {
        return "gitlab";
    }
    return "unknown";
}

/**
 * 读取远端基准分支的版本号
 *
 * @param base 基准分支名
 * @param versionPath 版本文件路径
 * @param warnings 收集非致命警告的数组
 * @returns 读取到的版本；失败时返回初始版本
 */
function readBaseVersion(base: string, versionPath: string, warnings: string[]): string {
    // 获取失败时继续读取现有远端引用
    runCommand("git", ["fetch", "origin", base, "--quiet"], 10_000);
    const result = runCommand("git", ["show", `origin/${base}:${versionPath}`]);
    if (!result.ok) {
        warnings.push(`could not read ${versionPath} at origin/${base}; assuming 0.0.0`);
        return "0.0.0";
    }
    const version = parseVersionContent(result.stdout);
    if (!version) {
        warnings.push(`${versionPath} at origin/${base} is not a canonical VERSION artifact`);
        return "";
    }
    return version;
}

/**
 * 读取 GitHub 开放拉取请求占用的版本号
 *
 * @param base 基准分支名
 * @param versionPath 版本文件路径
 * @param excludePR 需要排除的拉取请求编号
 * @param warnings 收集非致命警告的数组
 * @returns 已认领版本及离线状态
 */
async function fetchGithubClaimed(
    base: string,
    versionPath: string,
    excludePR: number | null,
    warnings: string[],
): Promise<{claimed: ClaimedPR[]; offline: boolean}> {
    const list = runCommand("gh", [
        "pr", "list",
        "--state", "open",
        "--base", base,
        "--limit", "200",
        "--json", "number,headRefName,headRepositoryOwner,url,isDraft",
    ]);
    if (!list.ok) {
        warnings.push(`gh pr list failed: ${list.stderr.trim().slice(0, 200)}`);
        return {claimed: [], offline: true};
    }
    let pullRequests: Array<{
        number: number;
        headRefName: string;
        headRepositoryOwner?: {login: string};
        url: string;
        isDraft: boolean;
    }>;
    try {
        pullRequests = JSON.parse(list.stdout);
    } catch {
        warnings.push(`gh pr list returned invalid JSON`);
        return {claimed: [], offline: true};
    }
    // 只保留当前仓库自身分支的开放请求
    const viewer = runCommand("gh", [
        "repo",
        "view",
        "--json",
        "owner",
        "-q",
        ".owner.login",
    ]);
    const repositoryOwner = viewer.ok ? viewer.stdout.trim() : "";
    let sameRepoPullRequests = pullRequests;
    if (repositoryOwner) {
        sameRepoPullRequests = pullRequests.filter(
            (pullRequest) => (
                pullRequest.headRepositoryOwner?.login ?? ""
            ) === repositoryOwner,
        );
    }
    sameRepoPullRequests = sameRepoPullRequests.filter(
        (pullRequest) => excludePR === null || pullRequest.number !== excludePR,
    );
    // 使用有界并发读取每个开放请求头部的版本文件
    const results: ClaimedPR[] = [];
    const queue = [...sameRepoPullRequests];
    const workerCount = Math.min(GH_API_CONCURRENCY, sameRepoPullRequests.length);
    const workers = Array.from({length: workerCount}, async () => {
        while (queue.length) {
            const pullRequest = queue.shift();
            if (!pullRequest) {
                return;
            }
            // 参数数组保持分支名与路径不经过 shell 展开
            const encodedPath = encodeURI(versionPath);
            const encodedBranch = encodeURIComponent(pullRequest.headRefName);
            const content = runCommand("gh", [
                "api",
                `repos/{owner}/{repo}/contents/${encodedPath}?ref=${encodedBranch}`,
                "-q",
                ".content",
            ]);
            if (!content.ok) {
                warnings.push([
                    `PR #${pullRequest.number}: could not fetch ${versionPath}`,
                    "(fork, private, or wrong path — try --version-path or .parax/version-path)",
                ].join(" "));
                continue;
            }
            let version: string | null;
            try {
                const decoded = Buffer.from(content.stdout.trim(), "base64").toString("utf8");
                version = parseVersionContent(decoded);
            } catch {
                warnings.push(`PR #${pullRequest.number}: VERSION is not valid base64`);
                continue;
            }
            if (!version) {
                warnings.push(`PR #${pullRequest.number}: VERSION is not canonical`);
                continue;
            }
            results.push({
                pr: pullRequest.number,
                branch: pullRequest.headRefName,
                version,
                url: pullRequest.url,
            });
        }
    });
    await Promise.all(workers);
    return {claimed: results, offline: false};
}

/**
 * 读取 GitLab 开放合并请求占用的版本号
 *
 * @param base 基准分支名
 * @param versionPath 版本文件路径
 * @param excludePR 需要排除的合并请求编号
 * @param warnings 收集非致命警告的数组
 * @returns 已认领版本及离线状态
 */
async function fetchGitlabClaimed(
    base: string,
    versionPath: string,
    excludePR: number | null,
    warnings: string[],
): Promise<{claimed: ClaimedPR[]; offline: boolean}> {
    const list = runCommand("glab", [
        "mr", "list",
        "--opened",
        "--target-branch", base,
        "--output", "json",
        "--per-page", "200",
    ]);
    if (!list.ok) {
        warnings.push(`glab mr list failed: ${list.stderr.trim().slice(0, 200)}`);
        return {claimed: [], offline: true};
    }
    let mergeRequests: Array<{
        iid: number;
        source_branch: string;
        web_url: string;
    }>;
    try {
        mergeRequests = JSON.parse(list.stdout);
    } catch {
        warnings.push("glab mr list returned invalid JSON");
        return {claimed: [], offline: true};
    }
    if (excludePR !== null) {
        mergeRequests = mergeRequests.filter(
            (mergeRequest) => mergeRequest.iid !== excludePR,
        );
    }
    const results: ClaimedPR[] = [];
    for (const mergeRequest of mergeRequests) {
        // GitLab 文件接口要求对完整路径编码
        const encodedPath = encodeURIComponent(versionPath);
        const encodedBranch = encodeURIComponent(mergeRequest.source_branch);
        const content = runCommand("glab", [
            "api",
            `projects/:id/repository/files/${encodedPath}?ref=${encodedBranch}`,
        ]);
        if (!content.ok) {
            warnings.push([
                `MR !${mergeRequest.iid}: could not fetch ${versionPath}`,
                "(wrong path? — try --version-path or .parax/version-path)",
            ].join(" "));
            continue;
        }
        try {
            const response = JSON.parse(content.stdout) as {content: string};
            const decoded = Buffer.from(response.content, "base64").toString("utf8");
            const version = parseVersionContent(decoded);
            if (!version) {
                warnings.push(`MR !${mergeRequest.iid}: VERSION is not canonical`);
                continue;
            }
            results.push({
                pr: mergeRequest.iid,
                branch: mergeRequest.source_branch,
                version,
                url: mergeRequest.web_url,
            });
        } catch {
            warnings.push(`MR !${mergeRequest.iid}: unexpected glab api response`);
        }
    }
    return {claimed: results, offline: false};
}

/**
 * 解析兄弟工作区根目录配置
 *
 * @param override 命令行指定的根目录
 * @returns 根目录路径；禁用扫描时返回 null
 */
function resolveWorkspaceRoot(override?: string): string | null {
    if (override === "null") {
        return null;
    }
    if (override) {
        return override;
    }
    const result = runCommand("bun", [
        join(import.meta.dir, "parax-config.ts"),
        "get",
        "workspace_root",
    ]);
    const configured = result.ok ? result.stdout.trim() : "";
    if (configured === "null") {
        return null;
    }
    if (configured) {
        return configured;
    }
    // 使用并行工作区工具的默认目录布局
    return join(homedir(), "conductor", "workspaces");
}

/**
 * 从远端地址提取当前仓库标识
 *
 * @returns 仓库的所有者与名称；无法识别时返回空串
 */
function currentRepoSlug(): string {
    const result = runCommand("git", ["remote", "get-url", "origin"]);
    if (!result.ok) {
        return "";
    }
    // 支持常见的 SSH 与 HTTPS 远端地址格式
    const match = result.stdout.trim().match(/[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
    if (!match) {
        return "";
    }
    return match[1]!;
}

/**
 * 扫描同仓库的兄弟工作区及其版本状态
 *
 * @param root 兄弟工作区根目录
 * @param versionPath 版本文件路径
 * @param claimed 已由开放请求认领的版本
 * @param warnings 收集非致命警告的数组
 * @returns 发现的兄弟工作区列表
 */
function scanSiblings(
    root: string | null,
    versionPath: string,
    claimed: ClaimedPR[],
    warnings: string[],
): Sibling[] {
    if (!root || !existsSync(root)) {
        return [];
    }
    const mySlug = currentRepoSlug();
    if (!mySlug) {
        warnings.push("could not determine current repo slug; skipping sibling scan");
        return [];
    }
    const repoName = mySlug.split("/").pop() ?? "";
    // 工作区按根目录、仓库名和工作区名分层
    const repoDir = join(root, repoName);
    if (!existsSync(repoDir)) {
        return [];
    }
    const currentPath = resolve(process.cwd());
    const results: Sibling[] = [];
    for (const name of readdirSync(repoDir)) {
        const siblingPath = join(repoDir, name);
        if (resolve(siblingPath) === currentPath) {
            continue;
        }
        try {
            const stats = statSync(siblingPath);
            if (!stats.isDirectory()) {
                continue;
            }
        } catch {
            continue;
        }
        if (
            !existsSync(join(siblingPath, ".git"))
            && !existsSync(join(siblingPath, ".git/HEAD"))
        ) {
            continue;
        }
        const versionFile = join(siblingPath, versionPath);
        if (!existsSync(versionFile)) {
            continue;
        }
        let version: string;
        try {
            const parsed = parseVersionContent(readFileSync(versionFile, "utf8"));
            if (!parsed) {
                continue;
            }
            version = parsed;
        } catch {
            continue;
        }
        const branchResult = runCommand("git", [
            "-C",
            siblingPath,
            "rev-parse",
            "--abbrev-ref",
            "HEAD",
        ]);
        if (!branchResult.ok) {
            continue;
        }
        const branch = branchResult.stdout.trim();
        const commitTimestampResult = runCommand("git", [
            "-C",
            siblingPath,
            "log",
            "-1",
            "--format=%ct",
        ]);
        const lastCommitTimestamp = commitTimestampResult.ok
            ? Number(commitTimestampResult.stdout.trim())
            : 0;
        const hasOpenPullRequest = claimed.some(
            (claim) => claim.branch === branch,
        );
        results.push({
            path: siblingPath,
            branch,
            version,
            last_commit_ts: lastCommitTimestamp,
            has_open_pr: hasOpenPullRequest,
            is_active: false,
        });
    }
    return results;
}

/**
 * 根据版本前后关系和提交时间标记活跃工作区
 *
 * @param siblings 兄弟工作区列表
 * @param baseVersion 基准版本
 * @returns 带活跃状态的新列表
 */
function markActiveSiblings(siblings: Sibling[], baseVersion: Version): Sibling[] {
    const now = Math.floor(Date.now() / 1_000);
    return siblings.map((sibling) => {
        const version = parseVersion(sibling.version);
        const isAhead = version !== null && cmpVersion(version, baseVersion) > 0;
        const isFresh = sibling.last_commit_ts > 0
            && now - sibling.last_commit_ts < ACTIVE_SIBLING_MAX_AGE_S;
        const isActive = isAhead && isFresh && !sibling.has_open_pr;
        return {
            ...sibling,
            is_active: isActive,
        };
    });
}

// 下一版本命令的已解析参数
export type NextVersionArgs = {
    base: string;
    bump: Bump;
    current: string;
    workspaceRoot?: string;
    excludePR: number | null;
    versionPath?: string;
    help: boolean;
    ignoredArgs: string[];
};

// 参数解析的成功或失败结果
export type NextVersionArgvParseResult =
    | {ok: true; value: NextVersionArgs}
    | {ok: false; error: string};

/**
 * 判断参数是否为文档占位符
 *
 * @param value 待检查的参数值
 * @returns 值是否为占位符
 */
function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/**
 * 解析下一版本命令的完整参数
 *
 * @param argv 原始参数序列
 * @param options 解析选项
 * @returns 解析成功的参数或错误信息
 */
export function parseNextVersionArgv(
    argv: readonly string[],
    options: {allowPlaceholders?: boolean} = {},
): NextVersionArgvParseResult {
    let base = "";
    let bump: Bump | "" = "";
    let current = "";
    let workspaceRoot: string | undefined;
    let excludePR: number | null = null;
    let versionPath: string | undefined;
    let help = false;
    const ignoredArgs: string[] = [];
    for (let index = 0; index < argv.length; index++) {
        const argument = argv[index]!;
        if (
            argument === "--base"
            || argument === "--bump"
            || argument === "--current-version"
            || argument === "--workspace-root"
            || argument === "--version-path"
            || argument === "--exclude-pr"
        ) {
            const value = argv[index + 1];
            if (value === undefined || value.startsWith("--")) {
                return {ok: false, error: `${argument} requires a value`};
            }
            index++;
            if (argument === "--base") {
                base = value;
            } else if (argument === "--bump") {
                bump = value as Bump;
            } else if (argument === "--current-version") {
                current = value;
            } else if (argument === "--workspace-root") {
                workspaceRoot = value;
            } else if (argument === "--version-path") {
                versionPath = value;
            } else {
                const pullRequestNumber = Number(value);
                // 非法编号按未指定处理，随后执行自动探测
                excludePR = Number.isFinite(pullRequestNumber)
                    && pullRequestNumber > 0
                    ? pullRequestNumber
                    : null;
            }
        } else if (argument === "-h" || argument === "--help") {
            help = true;
        } else {
            ignoredArgs.push(argument);
        }
    }
    if (help) {
        return {
            ok: true,
            value: {
                base: "",
                bump: "patch",
                current: "",
                excludePR: null,
                help: true,
                ignoredArgs,
            },
        };
    }
    if (!base) {
        base = "main";
    }
    if (!bump) {
        return {ok: false, error: "--bump is required (major|minor|patch)"};
    }
    if (
        !(options.allowPlaceholders && isPlaceholder(bump))
        && !["major", "minor", "patch"].includes(bump)
    ) {
        return {ok: false, error: `--bump must be major|minor|patch (got ${bump})`};
    }
    return {
        ok: true,
        value: {
            base,
            bump,
            current,
            workspaceRoot,
            excludePR,
            versionPath,
            help: false,
            ignoredArgs,
        },
    };
}

/**
 * 自动探测当前分支已有的拉取请求编号
 *
 * @returns 当前拉取请求编号；无法探测时返回 null
 */
function autoDetectExcludePR(): number | null {
    const result = runCommand("gh", ["pr", "view", "--json", "number", "-q", ".number"]);
    if (!result.ok) {
        return null;
    }
    const pullRequestNumber = Number(result.stdout.trim());
    if (!Number.isFinite(pullRequestNumber) || pullRequestNumber <= 0) {
        return null;
    }
    return pullRequestNumber;
}

/**
 * 执行下一版本命令并输出结果
 *
 * @returns 无返回值
 */
async function main(): Promise<void> {
    const parsed = parseNextVersionArgv(process.argv.slice(2));
    if (!parsed.ok) {
        console.error(`Error: ${parsed.error}`);
        process.exit(2);
    }
    const args = parsed.value;
    if (args.help) {
        console.log([
            "Usage: parax-next-version",
            "--base <branch>",
            "--bump <level>",
            "--current-version <X.Y.Z>",
            "[--workspace-root <path|null>]",
            "[--version-path <path>]",
        ].join(" "));
        process.exit(0);
    }
    const warnings: string[] = [];
    let versionPath: string;
    try {
        versionPath = resolveVersionPath(args.versionPath, repoToplevel());
    } catch (error) {
        console.error(`Error: ${(error as Error).message}`);
        process.exit(2);
    }
    const host = detectHost();
    const baseVersion = args.current || readBaseVersion(args.base, versionPath, warnings);
    const baseParsed = parseVersion(baseVersion);
    if (!baseParsed) {
        console.error(`Error: could not parse base version '${baseVersion}'`);
        process.exit(2);
    }

    const excludePR = args.excludePR ?? autoDetectExcludePR();
    if (excludePR !== null && args.excludePR === null) {
        warnings.push(`auto-excluded PR #${excludePR} (current branch's own PR)`);
    }

    let claimed: ClaimedPR[] = [];
    let offline = false;
    if (host === "github") {
        ({claimed, offline} = await fetchGithubClaimed(
            args.base,
            versionPath,
            excludePR,
            warnings,
        ));
    } else if (host === "gitlab") {
        ({claimed, offline} = await fetchGitlabClaimed(
            args.base,
            versionPath,
            excludePR,
            warnings,
        ));
    } else {
        warnings.push("host unknown; queue-awareness unavailable");
    }

    // 只将版本越过基准的开放请求视为已认领
    const realClaims = claimed.filter((claim) => {
        const version = parseVersion(claim.version);
        return version !== null && cmpVersion(version, baseParsed) > 0;
    });
    const claimedVersions = realClaims
        .map((claim) => parseVersion(claim.version))
        .filter((version): version is Version => version !== null);

    const {version: picked, reason} = pickNextSlot(baseParsed, claimedVersions, args.bump);

    const workspaceRoot = resolveWorkspaceRoot(args.workspaceRoot);
    const scannedSiblings = scanSiblings(
        workspaceRoot,
        versionPath,
        claimed,
        warnings,
    );
    const siblings = markActiveSiblings(scannedSiblings, baseParsed);
    const activeSiblings = siblings.filter((sibling) => sibling.is_active);

    // 活跃兄弟工作区占用候选版本时继续提升同一级别
    let finalVersion = picked;
    let finalReason = reason;
    const activeAhead = activeSiblings
        .map((sibling) => parseVersion(sibling.version))
        .filter((version): version is Version => version !== null)
        .filter((version) => cmpVersion(version, finalVersion) >= 0);
    if (activeAhead.length) {
        const highest = activeAhead.sort(cmpVersion)[activeAhead.length - 1]!;
        finalVersion = bumpVersion(highest, args.bump);
        finalReason = `bumped past active sibling ${fmtVersion(highest)}`;
    }

    const output: Output = {
        version: fmtVersion(finalVersion),
        current_version: args.current || baseVersion,
        base_version: baseVersion,
        version_path: versionPath,
        bump: args.bump,
        host,
        offline,
        claimed: realClaims,
        siblings,
        active_siblings: activeSiblings,
        reason: finalReason,
        warnings,
    };
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

// 版本选择纯函数
export {
    bumpVersion,
    cmpVersion,
    fmtVersion,
    markActiveSiblings,
    parseVersion,
    pickNextSlot,
    resolveVersionPath,
};

// 直接运行脚本时执行入口
if (import.meta.main) {
    main().catch((error) => {
        console.error("Unexpected error:", (error as Error)?.stack ?? error);
        process.exit(3);
    });
}
