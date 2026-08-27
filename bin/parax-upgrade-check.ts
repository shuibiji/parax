/**
 * @fileoverview 检测并缓存 ParaX 的 npm 更新状态
 */
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

// 当前脚本目录
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
// 本地包清单路径
const PKG_PATH = join(SCRIPT_DIR, "..", "package.json");
// 更新检查使用的状态目录
const STATE_DIR = process.env["PARAX_STATE_ROOT"] ?? join(homedir(), ".parax");
// 最近一次检查的缓存文件
const CACHE_FILE = join(STATE_DIR, "last-update-check");
// 升级前版本标记文件
const MARKER_FILE = join(STATE_DIR, "just-upgraded-from");
// 更新提醒暂缓文件
const SNOOZE_FILE = join(STATE_DIR, "update-snoozed");
// npm 远端查询超时毫秒数
const REMOTE_CMD_TIMEOUT = 10000;

/**
 * 描述一次更新检查的缓存条目
 */
interface CacheEntry {
    // 检查结果分类
    token: "UP_TO_DATE" | "UPGRADE_AVAILABLE" | "CHECK_FAILED" | "IDENTITY_MISMATCH";
    // 检查时的本地版本
    local: string;
    // 检查到的远端版本
    remote?: string;
    // 写入时的毫秒时间戳
    ts: number;
}

// 已是最新状态的缓存分钟数
const CACHE_TTL_UP_TO_DATE = 60;
// 暂时检查失败的缓存分钟数
const CACHE_TTL_CHECK_FAILED = 10;
// 包身份不符状态的缓存分钟数
const CACHE_TTL_IDENTITY_MISMATCH = 60;
// 可升级状态的缓存分钟数
const CACHE_TTL_UPGRADE = 720;

/**
 * 读取本地包版本
 *
 * @returns 本地版本；读取失败时返回空串
 */
function localVersion(): string {
    try {
        if (!existsSync(PKG_PATH)) {
            return "";
        }
        const version = JSON.parse(readFileSync(PKG_PATH, "utf8")).version;
        return typeof version === "string" ? version.trim() : "";
    } catch {
        return "";
    }
}

/**
 * 读取本地包名
 *
 * @returns 本地包名；读取失败时返回空串
 */
function localPackageName(): string {
    try {
        if (!existsSync(PKG_PATH)) {
            return "";
        }
        const name = JSON.parse(readFileSync(PKG_PATH, "utf8")).name;
        return typeof name === "string" ? name.trim() : "";
    } catch {
        return "";
    }
}

/**
 * 读取本地包描述
 *
 * @returns 本地包描述；读取失败时返回空串
 */
function localDescription(): string {
    try {
        if (!existsSync(PKG_PATH)) {
            return "";
        }
        const description = JSON.parse(readFileSync(PKG_PATH, "utf8")).description;
        return typeof description === "string" ? description.trim() : "";
    } catch {
        return "";
    }
}

/**
 * 描述 npm 远端查询的结果分类
 */
type RemoteProbe =
    | {kind: "ok"; version: string}
    | {kind: "identity-mismatch"}
    | {kind: "failed"};

/**
 * 查询 npm 包版本并核对包描述
 *
 * @returns 远端版本、身份不符或查询失败结果
 */
function remoteVersion(): RemoteProbe {
    const packageName = localPackageName();
    const wantDesc = localDescription();
    if (packageName === "" || wantDesc === "") {
        return {kind: "failed"};
    }
    /**
     * 查询 npm 包的单个字段
     *
     * @param field 待查询字段
     * @returns 字段文本；查询失败时返回空串
     */
    const view = (field: string): string => {
        try {
            return execFileSync("npm", ["view", packageName, field], {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
                timeout: REMOTE_CMD_TIMEOUT,
            }).trim();
        } catch {
            return "";
        }
    };
    const gotDesc = view("description");
    if (gotDesc === "") {
        return {kind: "failed"};
    }
    // 描述不匹配时不再查询版本，避免缓存其他包的版本号
    if (gotDesc !== wantDesc) {
        return {kind: "identity-mismatch"};
    }
    const version = view("version");
    return version === "" ? {kind: "failed"} : {kind: "ok", version};
}

/**
 * 判断文本是否符合最低版本号格式
 *
 * @param s 待检查文本
 * @returns 文本是否以数字版本段开头
 */
function looksLikeVersion(s: string): boolean {
    return /^\d+\.\d[\d.]*$/.test(s);
}

/**
 * 比较远端版本是否高于本地版本
 *
 * @param local 本地版本
 * @param remote 远端版本
 * @returns 远端版本较新时返回 true
 */
function remoteIsNewer(local: string, remote: string): boolean {
    const localSegments = local.split(".").map(Number);
    const remoteSegments = remote.split(".").map(Number);
    const segmentCount = Math.max(localSegments.length, remoteSegments.length);
    for (let index = 0; index < segmentCount; index++) {
        const localSegment = localSegments[index] ?? 0;
        const remoteSegment = remoteSegments[index] ?? 0;
        if (remoteSegment > localSegment) {
            return true;
        }
        if (remoteSegment < localSegment) {
            return false;
        }
    }
    return false;
}

/**
 * 判断指定远端版本的暂缓提醒是否过期
 *
 * @param remoteVer 远端版本
 * @returns 暂缓记录不存在、失效或过期时返回 true
 */
function snoozeExpired(remoteVer: string): boolean {
    if (!existsSync(SNOOZE_FILE)) {
        return true;
    }
    try {
        const raw = readFileSync(SNOOZE_FILE, "utf8").trim();
        const [ver, lvlStr, epochStr] = raw.split(/\s+/);
        if (!ver || !lvlStr || !epochStr) {
            return true;
        }
        const level = parseInt(lvlStr, 10);
        const epoch = parseInt(epochStr, 10);
        if (isNaN(level) || isNaN(epoch)) {
            return true;
        }
        // 远端版本变化会使原暂缓记录失效
        if (ver !== remoteVer) {
            return true;
        }
        let duration = 604800;
        if (level === 1) {
            duration = 86400;
        } else if (level === 2) {
            duration = 172800;
        }
        return (Math.floor(Date.now() / 1000) - epoch) >= duration;
    } catch {
        return true;
    }
}

/**
 * 写入指定版本的暂缓提醒记录
 *
 * @param remoteVer 远端版本
 * @param level 暂缓级别
 */
function writeSnooze(remoteVer: string, level: number): void {
    try {
        mkdirSync(STATE_DIR, {recursive: true});
        writeFileSync(SNOOZE_FILE, `${remoteVer} ${level} ${Math.floor(Date.now() / 1000)}\n`);
    } catch {
        // 暂缓记录写入失败不阻塞更新检查
    }
}

/**
 * 读取更新检查缓存
 *
 * @returns 缓存条目；文件不存在或损坏时返回 null
 */
function readCache(): CacheEntry | null {
    try {
        if (!existsSync(CACHE_FILE)) {
            return null;
        }
        return JSON.parse(readFileSync(CACHE_FILE, "utf8")) as CacheEntry;
    } catch {
        return null;
    }
}

/**
 * 写入更新检查缓存
 *
 * @param entry 缓存条目
 */
function writeCache(entry: CacheEntry): void {
    try {
        mkdirSync(STATE_DIR, {recursive: true});
        writeFileSync(CACHE_FILE, JSON.stringify(entry));
    } catch {
        // 缓存写入失败不阻塞更新检查
    }
}

/**
 * 计算缓存条目的存续分钟数
 *
 * @param entry 缓存条目
 * @returns 距写入时刻的分钟数
 */
function cacheMinutesOld(entry: CacheEntry): number {
    return (Date.now() - entry.ts) / 60000;
}

/**
 * 读取自动更新检查开关
 *
 * @returns 配置未明确关闭时返回 true
 */
function updateCheckEnabled(): boolean {
    try {
        const value = execFileSync(
            "bun",
            [join(SCRIPT_DIR, "parax-config.ts"), "get", "update_check"],
            {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
                timeout: 5000,
            },
        ).trim();
        return value !== "false";
    } catch {
        // 配置不可达时默认开启
        return true;
    }
}

// CLI 接受的参数闭集
const UPGRADE_CHECK_FLAGS = ["--force", "--help", "-h"] as const;

/**
 * 执行更新检查并输出状态
 */
function main(): void {
    const args = process.argv.slice(2);
    const unknown = args.filter((a) => !(UPGRADE_CHECK_FLAGS as readonly string[]).includes(a));
    if (unknown.length > 0) {
        process.stderr.write(
            `parax-upgrade-check: unknown argument "${unknown[0]}" (accepts ${UPGRADE_CHECK_FLAGS.join(" | ")})\n`,
        );
        process.exit(2);
    }
    if (args.includes("--help") || args.includes("-h")) {
        process.stdout.write("Usage: parax-upgrade-check [--force]\n");
        process.exit(0);
    }

    const force = args.includes("--force");
    if (force) {
        try {
            unlinkSync(CACHE_FILE);
        } catch {
            // 文件不存在时无需处理
        }
        try {
            unlinkSync(SNOOZE_FILE);
        } catch {
            // 文件不存在时无需处理
        }
    }

    // 手动强制检查不受自动更新开关限制
    if (!force && !updateCheckEnabled()) {
        process.exit(0);
    }

    const local = localVersion();
    if (!local || !looksLikeVersion(local)) {
        process.exit(0);
    }

    // 先消费一次性升级标记
    if (existsSync(MARKER_FILE)) {
        try {
            const oldVer = readFileSync(MARKER_FILE, "utf8").trim();
            unlinkSync(MARKER_FILE);
            try {
                unlinkSync(SNOOZE_FILE);
            } catch {
                // 暂缓文件不存在时无需处理
            }
            if (oldVer && looksLikeVersion(oldVer)) {
                process.stdout.write(`JUST_UPGRADED ${oldVer} ${local}\n`);
                // 升级标记不替代本次远端检查
            }
        } catch {
            // 标记读取失败时继续执行更新检查
        }
    }

    // 优先使用仍在有效期内的缓存
    const cached = readCache();
    if (cached && cached.local === local) {
        const ageMin = cacheMinutesOld(cached);
        if (cached.token === "UP_TO_DATE" && ageMin < CACHE_TTL_UP_TO_DATE) {
            process.exit(0);
        }
        // 暂时故障采用较短缓存，避免离线时频繁查询
        if (cached.token === "CHECK_FAILED" && ageMin < CACHE_TTL_CHECK_FAILED) {
            process.exit(0);
        }
        // 包身份不符采用稳定状态缓存
        if (cached.token === "IDENTITY_MISMATCH" && ageMin < CACHE_TTL_IDENTITY_MISMATCH) {
            process.exit(0);
        }
        if (cached.token === "UPGRADE_AVAILABLE" && ageMin < CACHE_TTL_UPGRADE) {
            if (cached.remote && !snoozeExpired(cached.remote)) {
                // 暂缓期内不重复提示
                process.exit(0);
            }
            if (cached.remote && looksLikeVersion(cached.remote)) {
                process.stdout.write(`UPGRADE_AVAILABLE ${local} ${cached.remote}\n`);
            }
            process.exit(0);
        }
    }

    // 缓存未命中时查询远端
    const probe = remoteVersion();
    if (probe.kind === "identity-mismatch") {
        writeCache({token: "IDENTITY_MISMATCH", local, ts: Date.now()});
        process.exit(0);
    }
    if (probe.kind === "failed") {
        writeCache({token: "CHECK_FAILED", local, ts: Date.now()});
        process.exit(0);
    }
    const remote = probe.version;
    if (!looksLikeVersion(remote)) {
        writeCache({token: "CHECK_FAILED", local, ts: Date.now()});
        process.exit(0);
    }

    if (local === remote) {
        writeCache({token: "UP_TO_DATE", local, ts: Date.now()});
        process.exit(0);
    }

    if (!remoteIsNewer(local, remote)) {
        // 本地版本较新时不提示降级
        writeCache({token: "UP_TO_DATE", local, ts: Date.now()});
        process.exit(0);
    }

    writeCache({token: "UPGRADE_AVAILABLE", local, remote, ts: Date.now()});

    if (!snoozeExpired(remote)) {
        process.exit(0);
    }

    process.stdout.write(`UPGRADE_AVAILABLE ${local} ${remote}\n`);
}

if (import.meta.main) {
    main();
}
