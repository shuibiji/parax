/**
 * @fileoverview 仓库协作模式探测:单人维护(solo)还是多人协作(collaborative)。
 * 输出 solo | collaborative | unknown,供 preamble 回显、repo-mode 行为段据此分支:
 * solo=一切归你,看到问题主动修;collaborative/unknown=只 flag 不擅改。
 * 用法: bun parax-repo-mode.ts <slug>   stdout=模式值
 */
import {existsSync, readFileSync, mkdirSync, writeFileSync, renameSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {join, dirname} from "node:path";
import {homedir} from "node:os";
import {fileURLToPath} from "node:url";

/** 合法模式;preamble bash 与行为散文段共用这一套取值。 */
const MODES = ["solo", "collaborative", "unknown"] as const;
type RepoMode = (typeof MODES)[number];

/** 缓存文件 TTL(秒)= 7 天;期间不重算 git shortlog。 */
const CACHE_TTL_SEC = 7 * 24 * 3600;

/** 最低提交数:少于这个不分类,退 unknown。 */
const MIN_COMMITS = 5;

/** top author 占比门槛:≥ 此值 = solo,< 此值 = collaborative。 */
const SOLO_THRESHOLD = 80;

/** parax 数据根;preamble bash 实际落盘在 ~/.parax/。 */
const DATA_ROOT = join(homedir(), ".parax");

/** 本脚本所在目录;以此定位同级 bin CLI(如 parax-config.ts)。 */
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

/** 取 parax-config 值;失败返回空(不抛,正常降级)。 */
function getConfig(key: string): string {
    try {
        return execFileSync("bun", [join(SCRIPT_DIR, "parax-config.ts"), "get", key], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 5000,
        }).trim();
    } catch {
        return "";
    }
}

/** 合规校验,滤掉意外值;不在合法集内退 unknown。 */
function validateMode(raw: string): RepoMode {
    if (MODES.includes(raw as RepoMode)) {
        return raw as RepoMode;
    }
    return "unknown";
}

/** git 命令快捷封装;失败静默退空串。 */
function git(args: string[]): string {
    try {
        return execFileSync("git", args, {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 15000,
        }).trim();
    } catch {
        return "";
    }
}

/** 读缓存(未过期+可解析→有效);否则退 null。 */
function readCache(cacheFile: string): RepoMode | null {
    if (!existsSync(cacheFile)) {
        return null;
    }
    try {
        const raw = readFileSync(cacheFile, "utf8");
        const obj = JSON.parse(raw);
        const mode = obj["mode"];
        const age = (Date.now() / 1000) - (obj["cached_at"] ?? 0);
        if (age < CACHE_TTL_SEC && typeof mode === "string") {
            return validateMode(mode);
        }
    } catch {
        // 缓存损坏/不可读 → 忽略
    }
    return null;
}

/** 写缓存(原子:先写 tmp 再 rename)。失败沉默。 */
function writeCache(cacheFile: string, mode: RepoMode, topPct: number, authors: number, total: number): void {
    try {
        mkdirSync(dirname(cacheFile), {recursive: true});
        const tmp = `${cacheFile}.tmp-${process.pid}`;
        writeFileSync(tmp, JSON.stringify({
            mode,
            top_pct: topPct,
            authors,
            total,
            cached_at: Date.now() / 1000,
        }));
        renameSync(tmp, cacheFile);
    } catch {
        // 缓存写入失败不影响探测
    }
}

/** 探测默认分支:origin/HEAD → origin/main → origin/master → HEAD。 */
function defaultBranch(): string {
    const symbolic = git(["symbolic-ref", "refs/remotes/origin/HEAD"]);
    if (symbolic && symbolic.startsWith("refs/remotes/")) {
        return symbolic.replace(/^refs\/remotes\//, "");
    }
    for (const b of ["origin/main", "origin/master"]) {
        if (git(["rev-parse", "--verify", b])) {
            return b;
        }
    }
    return "HEAD";
}

/** 从 git shortlog 算模式。 */
function computeMode(branch: string): { mode: RepoMode; topPct: number; authors: number; total: number } {
    const zero = {mode: "unknown" as RepoMode, topPct: 0, authors: 0, total: 0};

    const shortlog = git(["shortlog", "-sn", "--since=90 days ago", "--no-merges", branch]);
    if (!shortlog) {
        return zero;
    }

    const lines = shortlog.split("\n").filter((l) => l.trim());
    if (lines.length === 0) {
        return zero;
    }

    let total = 0;
    const counts: number[] = [];
    for (const line of lines) {
        const m = line.match(/^\s*(\d+)/);
        if (m?.[1]) {
            const c = parseInt(m[1], 10);
            counts.push(c);
            total += c;
        }
    }

    if (total < MIN_COMMITS) {
        return zero;
    }

    const top = counts[0] ?? 0;
    const topPct = Math.round((top * 100) / total);
    const mode: RepoMode = topPct >= SOLO_THRESHOLD ? "solo" : "collaborative";

    return {mode, topPct, authors: counts.length, total};
}

/**
 * 探测仓库协作模式,优先级从高到低:
 * 1. 无 git remote → 直接 unknown(远端是项目级分类的前提)。
 * 2. parax-config repo_mode 显式覆盖(仅当远端存在时生效)。
 * 3. 缓存(7 天 TTL,~/.parax/projects/<slug>/repo-mode.json)。
 * 4. 90 天 git shortlog,最少提交/默认分支取样/无合并四护栏。
 * 5. 兜底 unknown——信息不足不做判断。
 * @param slug 项目标识(parax-slug.ts 输出)
 */
export function detectRepoMode(slug: string): RepoMode {
    // 1. 无远端 → 无法做有意义的项目级分类(先于 override)
    if (!git(["remote", "get-url", "origin"])) {
        return "unknown";
    }

    // 2. 覆盖(非默认值 = 用户显式声明过)
    const override = getConfig("repo_mode");
    if (override && override !== "unknown") {
        return validateMode(override);
    }

    // 3. 缓存
    const cacheFile = join(DATA_ROOT, "projects", slug, "repo-mode.json");
    const cached = readCache(cacheFile);
    if (cached) {
        return cached;
    }

    // 4. 计算(默认分支回退 HEAD 是偏差——只当有强证据时才输出,否则退 unknown)
    const branch = defaultBranch();
    if (branch === "HEAD") {
        return "unknown";
    }
    const result = computeMode(branch);

    // 5. 落缓存(非 unknown 时)
    if (result.mode !== "unknown") {
        writeCache(cacheFile, result.mode, result.topPct, result.authors, result.total);
    }
    return result.mode;
}

function main(): void {
    const slug = process.argv[2] ?? "unknown";
    process.stdout.write(detectRepoMode(slug));
}

if (import.meta.main) {
    main();
}
