#!/usr/bin/env bun
/**
 * @fileoverview /ship 的排号机:宿主感知的 VERSION 空号分配器(纯读者)。
 *
 * 查 PR 队列(GitHub 或 GitLab),取每个开放 PR 的 VERSION,扫兄弟工作区
 * (可配置的并行 worktree 目录),按请求的升级级别挑下一个空号,把全景以 JSON
 * 输出。契约:绝不写文件、绝不改状态——纯读者 + 报告者,/ship 拿 JSON 自己决定。
 *
 * 用法:
 *   parax-next-version --base <branch> --bump <major|minor|patch|micro> \
 *     --current-version <X.Y.Z.W> [--workspace-root <path>|null] [--version-path <path>]
 *
 * VERSION 路径解析(monorepo 支持):
 *   1. --version-path 旗标(最高优先)
 *   2. 仓库根 .parax/version-path 钉子文件(单行相对路径,可提交共享)
 *   3. 仓库根 "VERSION"(默认)
 *
 * 退出码:0 = 成功输出 JSON(可能含 "offline":true 或 "host":"unknown");
 *         2 = 参数错;3 = 工具自身异常。
 */

import {spawnSync} from "node:child_process";
import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

type Bump = "major" | "minor" | "patch" | "micro";
type Version = [number, number, number, number];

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

const ACTIVE_SIBLING_MAX_AGE_S = 24 * 60 * 60;
const GH_API_CONCURRENCY = 10;

function parseVersion(s: string): Version | null {
    const m = s.trim().match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (!m) {
        return null;
    }
    return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
}

function fmtVersion(v: Version): string {
    return v.join(".");
}

function bumpVersion(v: Version, level: Bump): Version {
    switch (level) {
        case "major":
            return [v[0] + 1, 0, 0, 0];
        case "minor":
            return [v[0], v[1] + 1, 0, 0];
        case "patch":
            return [v[0], v[1], v[2] + 1, 0];
        case "micro":
            return [v[0], v[1], v[2], v[3] + 1];
    }
}

function cmpVersion(a: Version, b: Version): number {
    for (let i = 0; i < 4; i++) {
        if (a[i] !== b[i]) {
            return a[i]! - b[i]!;
        }
    }
    return 0;
}

// 撞车解决:越过同级别里已被认领的最高号。语义:我的升级是 MINOR、队列已认领
// 1.7.0.0,那我进到 1.8.0.0(相对主干仍是一次 MINOR)——保住 ship 时的意图。
function pickNextSlot(base: Version, claimed: Version[], level: Bump): { version: Version; reason: string } {
    const candidate = bumpVersion(base, level);
    const sortedClaimed = [...claimed].sort(cmpVersion);
    const highest = sortedClaimed[sortedClaimed.length - 1];
    if (highest && cmpVersion(highest, base) > 0) {
        // 队列已越过 base;从最高认领号再升一级。
        const bumpedPastHighest = bumpVersion(highest, level);
        if (cmpVersion(bumpedPastHighest, candidate) > 0) {
            return {version: bumpedPastHighest, reason: `bumped past claimed ${fmtVersion(highest)}`};
        }
    }
    return {version: candidate, reason: "no collision; clean bump from base"};
}

function runCommand(cmd: string, args: string[], timeoutMs = 15000): { ok: boolean; stdout: string; stderr: string } {
    const r = spawnSync(cmd, args, {encoding: "utf8", timeout: timeoutMs});
    return {
        ok: r.status === 0 && !r.error,
        stdout: r.stdout ?? "",
        stderr: r.stderr ?? (r.error ? String(r.error) : ""),
    };
}

// VERSION 路径解析(monorepo)。优先级:旗标 > 仓库根钉子文件 > "VERSION"。
// 纯函数;repoRoot 由调用方传,测试可用夹具目录驱动而不必 mock git。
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

function repoToplevel(): string {
    const r = runCommand("git", ["rev-parse", "--show-toplevel"]);
    return r.ok ? r.stdout.trim() : process.cwd();
}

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

function readBaseVersion(base: string, versionPath: string, warnings: string[]): string {
    // fetch 是尽力而为;失败就用 origin/<base> 当前指到哪算哪。
    runCommand("git", ["fetch", "origin", base, "--quiet"], 10000);
    const r = runCommand("git", ["show", `origin/${base}:${versionPath}`]);
    if (!r.ok) {
        warnings.push(`could not read ${versionPath} at origin/${base}; assuming 0.0.0.0`);
        return "0.0.0.0";
    }
    return r.stdout.trim();
}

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
    // 默认:$HOME/conductor/workspaces/(并行 worktree 工具的惯例布局)
    return join(homedir(), "conductor", "workspaces");
}

function currentRepoSlug(): string {
    const r = runCommand("git", ["remote", "get-url", "origin"]);
    if (!r.ok) {
        return "";
    }
    // 从 git@host:owner/repo.git 或 https://host/owner/repo 提取 "owner/repo"
    const m = r.stdout.trim().match(/[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
    return m ? m[1]! : "";
}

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
    // 布局:<root>/<repo>/<workspace>/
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

export type NextVersionArgvParseResult =
    | {ok: true; value: NextVersionArgs}
    | {ok: false; error: string};

function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/** 解析排号器完整 argv。recognized flags 缺值拒绝;未知 token 继续按旧 CLI 忽略。 */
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
                // 兼容旧行为:非法值按未指定处理,后续走自动探测。
                excludePR = Number.isFinite(n) && n > 0 ? n : null;
            }
        } else if (a === "-h" || a === "--help") {
            help = true;
        } else {
            ignoredArgs.push(a);
        }
    }
    if (help) {
        return {ok: true, value: {base: "", bump: "micro", current: "", excludePR: null, help: true, ignoredArgs}};
    }
    if (!base) {
        base = "main";
    }
    if (!bump) {
        return {ok: false, error: "--bump is required (major|minor|patch|micro)"};
    }
    if (!(options.allowPlaceholders && isPlaceholder(bump)) && !["major", "minor", "patch", "micro"].includes(bump)) {
        return {ok: false, error: `--bump must be major|minor|patch|micro (got ${bump})`};
    }
    return {ok: true, value: {base, bump, current, workspaceRoot, excludePR, versionPath, help: false, ignoredArgs}};
}

// 没传 --exclude-pr 时自动探测:当前分支已有开放 PR 就默认排除它,防止 /ship
// 重跑时自己的 PR 把队列撑高的自指错误。
function autoDetectExcludePR(): number | null {
    const r = runCommand("gh", ["pr", "view", "--json", "number", "-q", ".number"]);
    if (!r.ok) {
        return null;
    }
    const n = Number(r.stdout.trim());
    return Number.isFinite(n) && n > 0 ? n : null;
}

async function main(): Promise<void> {
    const parsed = parseNextVersionArgv(process.argv.slice(2));
    if (!parsed.ok) {
        console.error(`Error: ${parsed.error}`);
        process.exit(2);
    }
    const args = parsed.value;
    if (args.help) {
        console.log(
            "Usage: parax-next-version --base <branch> --bump <level> --current-version <X.Y.Z.W> [--workspace-root <path|null>] [--version-path <path>]",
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
