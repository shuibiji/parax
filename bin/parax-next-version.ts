#!/usr/bin/env bun
/**
 * @fileoverview 计算并输出宿主感知的下一发布版本。
 */

import {spawnSync} from "node:child_process";
import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

type Bump = "major" | "minor" | "patch";
type Version = [number, number, number];

type ClaimedPR = {
    pr: number;
    branch: string;
    version: string;
    url?: string;
};

type Sibling = {
    path: string;
    branch: string;
    version: string;
    last_commit_ts: number;
    has_open_pr: boolean;
    is_active: boolean;
};

type Output = {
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
};

// 活跃兄弟工作区的最大提交年龄。
const ACTIVE_SIBLING_MAX_AGE_S = 24 * 60 * 60;
// GitHub 内容请求的并发上限。
const GH_API_CONCURRENCY = 10;

/**
 * 解析严格的三段式版本号
 * @param s 待解析的版本文本。
 * @returns 版本元组；格式无效时返回 null。
 */
function parseVersion(s: string): Version | null {
    const m = s.trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
    if (!m) {
        return null;
    }
    return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/**
 * 将版本元组格式化为三段式文本
 * @param v 待格式化的版本元组。
 * @returns 三段式版本文本。
 */
function fmtVersion(v: Version): string {
    return v.join(".");
}

/**
 * 按指定级别提升版本号
 * @param v 当前版本元组。
 * @param level 升级级别。
 * @returns 提升后的版本元组。
 */
function bumpVersion(v: Version, level: Bump): Version {
    switch (level) {
        case "major":
            return [v[0] + 1, 0, 0];
        case "minor":
            return [v[0], v[1] + 1, 0];
        case "patch":
            return [v[0], v[1], v[2] + 1];
    }
}

/**
 * 比较两个版本元组
 * @param a 左侧版本。
 * @param b 右侧版本。
 * @returns 负数、零或正数，分别表示左侧更小、相等或更大。
 */
function cmpVersion(a: Version, b: Version): number {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i]! - b[i]!;
        }
    }
    return 0;
}

/**
 * 选择避开已认领版本的下一个发布号
 * @param base 基准版本。
 * @param claimed 已认领的版本。
 * @param level 升级级别。
 * @returns 选中的版本及选择原因。
 */
function pickNextSlot(base: Version, claimed: Version[], level: Bump): { version: Version; reason: string } {
    const candidate = bumpVersion(base, level);
    const sortedClaimed = [...claimed].sort(cmpVersion);
    const highest = sortedClaimed[sortedClaimed.length - 1];
    if (highest && cmpVersion(highest, base) > 0) {
        // 队列已越过基准版本时，从最高认领号继续升级。
        const bumpedPastHighest = bumpVersion(highest, level);
        if (cmpVersion(bumpedPastHighest, candidate) > 0) {
            return {version: bumpedPastHighest, reason: `bumped past claimed ${fmtVersion(highest)}`};
        }
    }
    return {version: candidate, reason: "no collision; clean bump from base"};
}

/**
 * 同步执行外部命令并收集输出
 * @param cmd 可执行文件名。
 * @param args 命令参数。
 * @param timeoutMs 超时时间，单位为毫秒。
 * @returns 命令是否成功及标准输出和错误输出。
 */
function runCommand(cmd: string, args: string[], timeoutMs = 15000): { ok: boolean; stdout: string; stderr: string } {
    const r = spawnSync(cmd, args, {encoding: "utf8", timeout: timeoutMs});
    return {
        ok: r.status === 0 && !r.error,
        stdout: r.stdout ?? "",
        stderr: r.stderr ?? (r.error ? String(r.error) : ""),
    };
}

/**
 * 按参数、仓库配置和默认值解析版本文件路径
 * @param override 命令行指定的版本文件路径。
 * @param repoRoot 仓库根目录。
 * @returns 相对仓库根目录的版本文件路径。
 */
function resolveVersionPath(override: string | undefined, repoRoot: string): string {
    if (override) {
        return override.trim();
    }
    const configFile = join(repoRoot, ".parax", "version-path");
    if (existsSync(configFile)) {
        try {
            const firstLine = readFileSync(configFile, "utf8").split("\n")[0]?.trim() ?? "";
            if (firstLine) {
                return firstLine;
            }
        } catch {
            // 读失败回落默认
        }
    }
    return "VERSION";
}

/**
 * 查找当前仓库的顶层目录
 * @returns 仓库顶层目录；查询失败时返回当前目录。
 */
function repoToplevel(): string {
    const r = runCommand("git", ["rev-parse", "--show-toplevel"]);
    return r.ok ? r.stdout.trim() : process.cwd();
}

/**
 * 识别当前仓库使用的代码托管平台
 * @returns GitHub、GitLab 或未知平台标记。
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
 * @param base 基准分支名。
 * @param versionPath 版本文件路径。
 * @param warnings 收集非致命警告的数组。
 * @returns 读取到的版本；失败时返回初始版本。
 */
function readBaseVersion(base: string, versionPath: string, warnings: string[]): string {
    // 获取失败时继续读取现有远端引用。
    runCommand("git", ["fetch", "origin", base, "--quiet"], 10000);
    const r = runCommand("git", ["show", `origin/${base}:${versionPath}`]);
    if (!r.ok) {
        warnings.push(`could not read ${versionPath} at origin/${base}; assuming 0.0.0`);
        return "0.0.0";
    }
    return r.stdout.trim();
}

/**
 * 读取 GitHub 开放拉取请求占用的版本号
 * @param base 基准分支名。
 * @param versionPath 版本文件路径。
 * @param excludePR 需要排除的拉取请求编号。
 * @param warnings 收集非致命警告的数组。
 * @returns 已认领版本及离线状态。
 */
async function fetchGithubClaimed(base: string, versionPath: string, excludePR: number | null, warnings: string[]): Promise<{ claimed: ClaimedPR[]; offline: boolean }> {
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
    let prs: {
        number: number;
        headRefName: string;
        headRepositoryOwner?: { login: string };
        url: string;
        isDraft: boolean;
    }[];
    try {
        prs = JSON.parse(list.stdout);
    } catch {
        warnings.push(`gh pr list returned invalid JSON`);
        return {claimed: [], offline: true};
    }
    // 认清自己的仓库 owner,把 fork 来的 PR 滤掉:contents?ref=<branch> 永远解析到
    // 本仓库,fork PR 会拿回主干的 VERSION 变成幽灵认领。
    const viewer = runCommand("gh", ["repo", "view", "--json", "owner", "-q", ".owner.login"]);
    const myOwner = viewer.ok ? viewer.stdout.trim() : "";
    const sameRepoPRs = (myOwner
        ? prs.filter((p) => (p.headRepositoryOwner?.login ?? "") === myOwner)
        : prs
    ).filter((p) => excludePR === null || p.number !== excludePR);
    // 并行(有界并发)取每个 PR 头部的 VERSION。
    const results: ClaimedPR[] = [];
    const queue = [...sameRepoPRs];
    const workers = Array.from({length: Math.min(GH_API_CONCURRENCY, sameRepoPRs.length)}, async () => {
        while (queue.length) {
            const pr = queue.shift();
            if (!pr) {
                return;
            }
            // 分支名走 argv 不走 shell,安全。encodeURI 容忍子项目路径里的空格,
            // 且不动 "/",Contents API 才能拿到完整路径。
            const content = runCommand("gh", [
                "api",
                `repos/{owner}/{repo}/contents/${encodeURI(versionPath)}?ref=${encodeURIComponent(pr.headRefName)}`,
                "-q",
                ".content",
            ]);
            if (!content.ok) {
                warnings.push(
                    `PR #${pr.number}: could not fetch ${versionPath} (fork, private, or wrong path — try --version-path or .parax/version-path)`,
                );
                continue;
            }
            let versionStr: string;
            try {
                versionStr = Buffer.from(content.stdout.trim(), "base64").toString("utf8").trim();
            } catch {
                warnings.push(`PR #${pr.number}: VERSION is not valid base64`);
                continue;
            }
            if (!parseVersion(versionStr)) {
                warnings.push(`PR #${pr.number}: VERSION is malformed (${versionStr})`);
                continue;
            }
            results.push({pr: pr.number, branch: pr.headRefName, version: versionStr, url: pr.url});
        }
    });
    await Promise.all(workers);
    return {claimed: results, offline: false};
}

/**
 * 读取 GitLab 开放合并请求占用的版本号
 * @param base 基准分支名。
 * @param versionPath 版本文件路径。
 * @param excludePR 需要排除的合并请求编号。
 * @param warnings 收集非致命警告的数组。
 * @returns 已认领版本及离线状态。
 */
async function fetchGitlabClaimed(base: string, versionPath: string, excludePR: number | null, warnings: string[]): Promise<{ claimed: ClaimedPR[]; offline: boolean }> {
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
    let mrs: { iid: number; source_branch: string; web_url: string }[];
    try {
        mrs = JSON.parse(list.stdout);
    } catch {
        warnings.push(`glab mr list returned invalid JSON`);
        return {claimed: [], offline: true};
    }
    if (excludePR !== null) {
        mrs = mrs.filter((mr) => mr.iid !== excludePR);
    }
    const results: ClaimedPR[] = [];
    for (const mr of mrs) {
        // GitLab 文件 API 要整条路径 URL 编码(斜杠变 %2F)。
        const content = runCommand("glab", [
            "api",
            `projects/:id/repository/files/${encodeURIComponent(versionPath)}?ref=${encodeURIComponent(mr.source_branch)}`,
        ]);
        if (!content.ok) {
            warnings.push(
                `MR !${mr.iid}: could not fetch ${versionPath} (wrong path? — try --version-path or .parax/version-path)`,
            );
            continue;
        }
        try {
            const j = JSON.parse(content.stdout);
            const versionStr = Buffer.from(j.content, "base64").toString("utf8").trim();
            if (!parseVersion(versionStr)) {
                warnings.push(`MR !${mr.iid}: VERSION malformed (${versionStr})`);
                continue;
            }
            results.push({pr: mr.iid, branch: mr.source_branch, version: versionStr, url: mr.web_url});
        } catch {
            warnings.push(`MR !${mr.iid}: unexpected glab api response`);
        }
    }
    return {claimed: results, offline: false};
}

/**
 * 解析兄弟工作区根目录配置
 * @param override 命令行指定的根目录。
 * @returns 根目录路径；禁用扫描时返回 null。
 */
function resolveWorkspaceRoot(override?: string): string | null {
    if (override === "null") {
        return null;
    }
    if (override) {
        return override;
    }
    const r = runCommand("bun", [join(import.meta.dir, "parax-config.ts"), "get", "workspace_root"]);
    const configured = r.ok ? r.stdout.trim() : "";
    if (configured === "null") {
        return null;
    }
    if (configured) {
        return configured;
    }
    // 使用并行工作区工具的默认目录布局。
    return join(homedir(), "conductor", "workspaces");
}

/**
 * 从远端地址提取当前仓库标识
 * @returns 仓库的所有者与名称；无法识别时返回空串。
 */
function currentRepoSlug(): string {
    const r = runCommand("git", ["remote", "get-url", "origin"]);
    if (!r.ok) {
        return "";
    }
    // 支持常见的 SSH 与 HTTPS 远端地址格式。
    const m = r.stdout.trim().match(/[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
    return m ? m[1]! : "";
}

/**
 * 扫描同仓库的兄弟工作区及其版本状态
 * @param root 兄弟工作区根目录。
 * @param versionPath 版本文件路径。
 * @param claimed 已由开放请求认领的版本。
 * @param warnings 收集非致命警告的数组。
 * @returns 发现的兄弟工作区列表。
 */
function scanSiblings(root: string | null, versionPath: string, claimed: ClaimedPR[], warnings: string[]): Sibling[] {
    if (!root || !existsSync(root)) {
        return [];
    }
    const mySlug = currentRepoSlug();
    if (!mySlug) {
        warnings.push("could not determine current repo slug; skipping sibling scan");
        return [];
    }
    const repoName = mySlug.split("/").pop() ?? "";
    // 工作区按根目录、仓库名和工作区名分层。
    const repoDir = join(root, repoName);
    if (!existsSync(repoDir)) {
        return [];
    }
    const myAbsPath = resolve(process.cwd());
    const results: Sibling[] = [];
    for (const name of readdirSync(repoDir)) {
        const p = join(repoDir, name);
        if (resolve(p) === myAbsPath) {
            continue;
        }
        try {
            const s = statSync(p);
            if (!s.isDirectory()) {
                continue;
            }
        } catch {
            continue;
        }
        if (!existsSync(join(p, ".git")) && !existsSync(join(p, ".git/HEAD"))) {
            continue;
        }
        const versionFile = join(p, versionPath);
        if (!existsSync(versionFile)) {
            continue;
        }
        let version: string;
        try {
            version = readFileSync(versionFile, "utf8").trim();
            if (!parseVersion(version)) {
                continue;
            }
        } catch {
            continue;
        }
        const branchR = runCommand("git", ["-C", p, "rev-parse", "--abbrev-ref", "HEAD"]);
        if (!branchR.ok) {
            continue;
        }
        const branch = branchR.stdout.trim();
        const commitTsR = runCommand("git", ["-C", p, "log", "-1", "--format=%ct"]);
        const last_commit_ts = commitTsR.ok ? Number(commitTsR.stdout.trim()) : 0;
        const has_open_pr = claimed.some((c) => c.branch === branch);
        results.push({
            path: p,
            branch,
            version,
            last_commit_ts,
            has_open_pr,
            is_active: false,
        });
    }
    return results;
}

/**
 * 根据版本前后关系和提交时间标记活跃工作区
 * @param siblings 兄弟工作区列表。
 * @param baseVersion 基准版本。
 * @returns 带活跃状态的新列表。
 */
function markActiveSiblings(siblings: Sibling[], baseVersion: Version): Sibling[] {
    const now = Math.floor(Date.now() / 1000);
    return siblings.map((s) => {
        const v = parseVersion(s.version);
        const isAhead = v ? cmpVersion(v, baseVersion) > 0 : false;
        const isFresh = s.last_commit_ts > 0 && now - s.last_commit_ts < ACTIVE_SIBLING_MAX_AGE_S;
        const is_active = isAhead && isFresh && !s.has_open_pr;
        return {...s, is_active};
    });
}

// 下一版本命令的已解析参数。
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

// 参数解析的成功或失败结果。
export type NextVersionArgvParseResult =
    | {ok: true; value: NextVersionArgs}
    | {ok: false; error: string};

/**
 * 判断参数是否为文档占位符
 * @param value 待检查的参数值。
 * @returns 值是否为占位符。
 */
function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/**
 * 解析下一版本命令的完整参数
 * @param argv 原始参数序列。
 * @param options 解析选项。
 * @returns 解析成功的参数或错误信息。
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
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i]!;
        if (a === "--base" || a === "--bump" || a === "--current-version" || a === "--workspace-root" || a === "--version-path" || a === "--exclude-pr") {
            const value = argv[i + 1];
            if (value === undefined || value.startsWith("--")) {
                return {ok: false, error: `${a} requires a value`};
            }
            i++;
            if (a === "--base") {
                base = value;
            } else if (a === "--bump") {
                bump = value as Bump;
            } else if (a === "--current-version") {
                current = value;
            } else if (a === "--workspace-root") {
                workspaceRoot = value;
            } else if (a === "--version-path") {
                versionPath = value;
            } else {
                const n = Number(value);
                // 非法编号按未指定处理，随后执行自动探测。
                excludePR = Number.isFinite(n) && n > 0 ? n : null;
            }
        } else if (a === "-h" || a === "--help") {
            help = true;
        } else {
            ignoredArgs.push(a);
        }
    }
    if (help) {
        return {ok: true, value: {base: "", bump: "patch", current: "", excludePR: null, help: true, ignoredArgs}};
    }
    if (!base) {
        base = "main";
    }
    if (!bump) {
        return {ok: false, error: "--bump is required (major|minor|patch)"};
    }
    if (!(options.allowPlaceholders && isPlaceholder(bump)) && !["major", "minor", "patch"].includes(bump)) {
        return {ok: false, error: `--bump must be major|minor|patch (got ${bump})`};
    }
    return {ok: true, value: {base, bump, current, workspaceRoot, excludePR, versionPath, help: false, ignoredArgs}};
}

/**
 * 自动探测当前分支已有的拉取请求编号
 * @returns 当前拉取请求编号；无法探测时返回 null。
 */
function autoDetectExcludePR(): number | null {
    const r = runCommand("gh", ["pr", "view", "--json", "number", "-q", ".number"]);
    if (!r.ok) {
        return null;
    }
    const n = Number(r.stdout.trim());
    return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * 执行下一版本命令并输出结果
 * @returns 无返回值。
 */
async function main(): Promise<void> {
    const parsed = parseNextVersionArgv(process.argv.slice(2));
    if (!parsed.ok) {
        console.error(`Error: ${parsed.error}`);
        process.exit(2);
    }
    const args = parsed.value;
    if (args.help) {
        console.log(
            "Usage: parax-next-version --base <branch> --bump <level> --current-version <X.Y.Z> [--workspace-root <path|null>] [--version-path <path>]",
        );
        process.exit(0);
    }
    const warnings: string[] = [];
    const host = detectHost();
    const versionPath = resolveVersionPath(args.versionPath, repoToplevel());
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
        ({claimed, offline} = await fetchGithubClaimed(args.base, versionPath, excludePR, warnings));
    } else if (host === "gitlab") {
        ({claimed, offline} = await fetchGitlabClaimed(args.base, versionPath, excludePR, warnings));
    } else {
        warnings.push("host unknown; queue-awareness unavailable");
    }

    // 只有 VERSION 真越过 base 的 PR 才算真认领:等于 base 的没认领任何号。
    const realClaims = claimed.filter((c) => {
        const v = parseVersion(c.version);
        return v !== null && cmpVersion(v, baseParsed) > 0;
    });
    const claimedVersions = realClaims
        .map((c) => parseVersion(c.version))
        .filter((v): v is Version => v !== null);

    const {version: picked, reason} = pickNextSlot(baseParsed, claimedVersions, args.bump);

    const workspaceRoot = resolveWorkspaceRoot(args.workspaceRoot);
    const siblings = markActiveSiblings(scanSiblings(workspaceRoot, versionPath, claimed, warnings), baseParsed);
    const activeSiblings = siblings.filter((s) => s.is_active);

    // 活跃兄弟工作区若压过我们挑的号,再从它往上升一级(同级别)。
    let finalVersion = picked;
    let finalReason = reason;
    const activeAhead = activeSiblings
        .map((s) => parseVersion(s.version))
        .filter((v): v is Version => v !== null)
        .filter((v) => cmpVersion(v, finalVersion) >= 0);
    if (activeAhead.length) {
        const highest = activeAhead.sort(cmpVersion)[activeAhead.length - 1]!;
        finalVersion = bumpVersion(highest, args.bump);
        finalReason = `bumped past active sibling ${fmtVersion(highest)}`;
    }

    const out: Output = {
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
    process.stdout.write(JSON.stringify(out, null, 2) + "\n");
}

// 纯函数导出给测试
export {parseVersion, fmtVersion, bumpVersion, cmpVersion, pickNextSlot, markActiveSiblings, resolveVersionPath};

// 仅作为脚本调用时跑 main(),被测试 import 时不跑。
if (import.meta.main) {
    main().catch((e) => {
        console.error("Unexpected error:", (e as Error)?.stack ?? e);
        process.exit(3);
    });
}
