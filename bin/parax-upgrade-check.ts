/**
 * @fileoverview 检测并缓存 ParaX 的发布版本
 */
import {DEFAULT_RELEASE_BASE_URL, PARAX_PACKAGE_NAME, readRuntimeOwnership, UPDATE_STATE_FILES} from "../lib/platform/host-install.ts";
import {cmpVersion, VERSION_PATTERN} from "../lib/services/version.ts";
import {existsSync, readFileSync, rmSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

import {withFileLock, writeFileAtomic} from "../lib/file-write.ts";

import {getConfigValue, PARAX_ENV, paraxStateRoot} from "../lib/config/settings.ts";

// 当前脚本目录
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
// 本地包清单路径
const PKG_PATH = join(SCRIPT_DIR, "..", "package.json");

/**
 * 升级检查时将全空白的状态根目录视为未设置
 */
function upgradeStateEnv(): NodeJS.ProcessEnv {
    if (process.env[PARAX_ENV.STATE_ROOT]?.trim() === "") {
        return {...process.env, [PARAX_ENV.STATE_ROOT]: ""};
    }
    return process.env;
}

/**
 * 按本次调用的状态根定位升级文件
 */
function updateFiles() {
    const root = paraxStateRoot(upgradeStateEnv());
    return {
        cache: join(root, UPDATE_STATE_FILES.cache),
        marker: join(root, UPDATE_STATE_FILES.marker),
        snooze: join(root, UPDATE_STATE_FILES.snooze),
    };
}

// 一次检查共用的状态文件路径
type UpdateFiles = ReturnType<typeof updateFiles>;

/**
 * 描述一次更新检查的缓存条目
 */
interface CacheEntry {
    // 检查结果分类
    token: "UP_TO_DATE" | "UPGRADE_AVAILABLE" | "CHECK_FAILED";
    // 检查时的本地版本
    local: string;
    baseUrl: string;
    // 检查到的远端版本
    remote?: string;
    // 写入时的毫秒时间戳
    ts: number;
}

/**
 * 更新提醒暂缓条目
 */
interface SnoozeEntry {
    version: string;
    level: 1 | 2 | 3;
    epoch: number;
}

// 更新缓存支持的结果分类
const CACHE_TOKENS = new Set<CacheEntry["token"]>([
    "UP_TO_DATE",
    "UPGRADE_AVAILABLE",
    "CHECK_FAILED",
]);
// 各暂缓级别的持续秒数
const SNOOZE_DURATIONS = {1: 86400, 2: 172800, 3: 604800};

// 已是最新状态的缓存分钟数
const CACHE_TTL_UP_TO_DATE = 60;
// 暂时检查失败的缓存分钟数
const CACHE_TTL_CHECK_FAILED = 10;
// 可升级状态的缓存分钟数
const CACHE_TTL_UPGRADE = 720;

/**
 * 读取并核对本地 ParaX 包的版本
 * @param warn 主动检查的错误提示
 */
function localVersion(warn: (message: string) => void): string {
    let pkg: {name?: unknown; version?: unknown} | null;
    try {
        pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
    } catch (error) {
        warn(`parax-upgrade-check: local package: ${(error as Error).message}`);
        return "";
    }
    if (pkg?.name !== PARAX_PACKAGE_NAME || typeof pkg.version !== "string" || !looksLikeVersion(pkg.version)) {
        warn(`parax-upgrade-check: local package: invalid ParaX package identity at ${PKG_PATH}`);
        return "";
    }
    return pkg.version;
}

/**
 * 限时查询发布源的最新版本
 * @param baseUrl 发布基址
 * @param warn 主动检查的错误提示
 * @returns 远端版本，查询失败时返回空串
 */
async function remoteVersion(baseUrl: string, warn: (message: string) => void): Promise<string> {
    let failure: string;
    try {
        const response = await fetch(`${baseUrl}/latest/download/VERSION`, {signal: AbortSignal.timeout(10_000)});
        if (response.ok) {
            const version = (await response.text()).trim();
            if (looksLikeVersion(version)) {
                return version;
            }
            failure = "invalid release version";
        } else {
            failure = `HTTP ${response.status}`;
        }
    } catch (error) {
        failure = (error as Error).message;
    }
    warn(`parax-upgrade-check: ${failure}`);
    return "";
}

/**
 * 判断文本是否为规范的三段版本号
 *
 * @param s 待检查文本
 * @returns 是否符合三段版本号格式
 */
function looksLikeVersion(s: string): boolean {
    return VERSION_PATTERN.test(s);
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
    return cmpVersion(remoteSegments, localSegments) > 0;
}

/**
 * 判断值是否为普通对象
 * @param value 待判断值
 * @returns 是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 判断对象字段是否与闭集完全一致
 * @param value 待判断对象
 * @param fields 固定字段名
 * @returns 字段是否一致
 */
function exactFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
    const expected = new Set(fields);
    return Object.keys(value).length === expected.size
        && Object.keys(value).every((field) => expected.has(field));
}

/**
 * 解析规范的暂缓提醒正文
 * @param content 状态文件正文
 * @returns 暂缓条目，正文非法时返回 null
 */
function parseSnooze(content: string): SnoozeEntry | null {
    if (content.includes("\0") || content.includes("\r") || !content.endsWith("\n") || content.endsWith("\n\n")) {
        return null;
    }
    const match = content.match(/^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)) ([123]) (0|[1-9]\d*)\n$/);
    if (!match) {
        return null;
    }
    const epoch = Number(match[3]);
    if (!Number.isSafeInteger(epoch) || epoch < 0) {
        return null;
    }
    return {
        version: match[1]!,
        level: Number(match[2]) as SnoozeEntry["level"],
        epoch,
    };
}

/**
 * 读取规范的暂缓提醒条目
 * @param files 本次调用的状态文件路径
 * @returns 暂缓条目，文件不存在或非法时返回 null
 */
function readSnooze(files: UpdateFiles): SnoozeEntry | null {
    try {
        return parseSnooze(readFileSync(files.snooze, "utf8"));
    } catch {
        return null;
    }
}

/**
 * 判断指定远端版本的暂缓提醒是否过期
 * @param files 本次调用的状态文件路径
 * @param remoteVer 远端版本
 * @returns 暂缓记录不存在、失效或过期时返回 true
 */
function snoozeExpired(files: UpdateFiles, remoteVer: string): boolean {
    const entry = readSnooze(files);
    if (!entry || entry.version !== remoteVer) {
        return true;
    }
    return Math.floor(Date.now() / 1000) - entry.epoch >= SNOOZE_DURATIONS[entry.level];
}

/**
 * 原子写入指定版本的下一档暂缓提醒
 * @param files 本次调用的状态文件路径
 * @param remoteVer 远端版本
 * @returns 写入后的暂缓条目
 */
function writeSnooze(files: UpdateFiles, remoteVer: string): SnoozeEntry {
    return withFileLock(files.cache, "parax update state", () => {
        const current = readSnooze(files);
        const level = current?.version === remoteVer
            ? Math.min(current.level + 1, 3) as SnoozeEntry["level"]
            : 1;
        const entry: SnoozeEntry = {
            version: remoteVer,
            level,
            epoch: Math.floor(Date.now() / 1000),
        };
        writeFileAtomic(files.snooze, `${entry.version} ${entry.level} ${entry.epoch}\n`);
        return entry;
    });
}

/**
 * 序列化规范的更新缓存
 * @param entry 缓存条目
 * @returns 带唯一末尾换行的 JSON
 */
function serializeCache(entry: CacheEntry): string {
    return `${JSON.stringify(entry)}\n`;
}

/**
 * 解析规范的更新缓存正文
 * @param content 状态文件正文
 * @returns 缓存条目，正文非法时返回 null
 */
function parseCache(content: string): CacheEntry | null {
    if (content.includes("\0") || content.includes("\r") || !content.endsWith("\n") || content.indexOf("\n") !== content.length - 1) {
        return null;
    }
    let value: unknown;
    try {
        value = JSON.parse(content);
    } catch {
        return null;
    }
    if (!isRecord(value) || typeof value.token !== "string" || !CACHE_TOKENS.has(value.token as CacheEntry["token"])) {
        return null;
    }
    const token = value.token as CacheEntry["token"];
    const fields = token === "UPGRADE_AVAILABLE"
        ? ["token", "baseUrl", "local", "remote", "ts"]
        : ["token", "baseUrl", "local", "ts"];
    if (
        !exactFields(value, fields)
        || typeof value.baseUrl !== "string"
        || typeof value.local !== "string"
        || !looksLikeVersion(value.local)
        || typeof value.ts !== "number"
        || !Number.isSafeInteger(value.ts)
        || value.ts < 0
    ) {
        return null;
    }
    if (token === "UPGRADE_AVAILABLE") {
        if (
            typeof value.remote !== "string"
            || !looksLikeVersion(value.remote)
            || !remoteIsNewer(value.local, value.remote)
        ) {
            return null;
        }
        return {token, baseUrl: value.baseUrl, local: value.local, remote: value.remote, ts: value.ts};
    }
    return {token, baseUrl: value.baseUrl, local: value.local, ts: value.ts};
}

/**
 * 读取更新检查缓存
 * @param files 本次调用的状态文件路径
 * @returns 缓存条目，文件不存在或正文非法时返回 null
 */
function readCache(files: UpdateFiles): CacheEntry | null {
    try {
        return parseCache(readFileSync(files.cache, "utf8"));
    } catch {
        return null;
    }
}

/**
 * 原子写入更新检查缓存
 * @param files 本次调用的状态文件路径
 * @param entry 缓存条目
 * @param warn 接收状态文件读写警告
 */
function writeCache(files: UpdateFiles, entry: CacheEntry, warn: (message: string) => void): void {
    try {
        withFileLock(files.cache, "parax update state", () => {
            writeFileAtomic(files.cache, serializeCache(entry));
        });
    } catch (error) {
        warn(`parax-upgrade-check: cache was not saved: ${(error as Error).message}`);
    }
}

/**
 * 解析规范的升级前版本标记
 * @param content 标记文件正文
 * @returns 升级前版本，正文非法时返回 null
 */
function parseVersionMarker(content: string): string | null {
    if (content.includes("\0") || content.includes("\r")) {
        return null;
    }
    const match = content.match(/^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))\n$/);
    return match?.[1] ?? null;
}

/**
 * 消费一次性升级标记并输出已确认的版本变化
 * @param files 本次调用的状态文件路径
 * @param local 当前版本
 * @param warn 接收状态文件读写警告
 */
function consumeUpgradeMarker(files: UpdateFiles, local: string, warn: (message: string) => void): void {
    try {
        withFileLock(files.cache, "parax update state", () => {
            if (!existsSync(files.marker)) {
                return;
            }
            const content = readFileSync(files.marker, "utf8");
            const oldVersion = parseVersionMarker(content);
            rmSync(files.marker, {force: true});
            if (oldVersion) {
                process.stdout.write(`JUST_UPGRADED ${oldVersion} ${local}\n`);
                rmSync(files.snooze, {force: true});
            }
        });
    } catch (error) {
        warn(`parax-upgrade-check: upgrade notice cleanup failed: ${(error as Error).message}`);
    }
}

/**
 * 在更新状态锁内清除检查缓存和暂缓提醒
 * @param files 本次调用的状态文件路径
 * @param warn 接收状态文件读写警告
 */
function clearCheckState(files: UpdateFiles, warn: (message: string) => void): void {
    try {
        withFileLock(files.cache, "parax update state", () => {
            rmSync(files.cache, {force: true});
            rmSync(files.snooze, {force: true});
        });
    } catch (error) {
        warn(`parax-upgrade-check: cleanup failed: ${(error as Error).message}`);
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
 * @returns 配置有效且未关闭时返回 true
 */
function updateCheckEnabled(): boolean {
    try {
        return getConfigValue("update_check", upgradeStateEnv()) === "true";
    } catch {
        return false;
    }
}

// CLI 帮助文本
const UPGRADE_CHECK_USAGE = "Usage: parax-upgrade-check [--force | --snooze <version>]\n";

/**
 * 执行更新检查并输出状态
 */
async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
        process.stdout.write(UPGRADE_CHECK_USAGE);
        return;
    }
    if (args[0] === "--snooze") {
        if (args.length !== 2 || !looksLikeVersion(args[1]!)) {
            process.stderr.write(`${UPGRADE_CHECK_USAGE.trimEnd()}\n`);
            process.exit(2);
        }
        const entry = writeSnooze(updateFiles(), args[1]!);
        process.stdout.write(
            `SNOOZED ${entry.version} ${entry.level} ${SNOOZE_DURATIONS[entry.level]}\n`,
        );
        return;
    }
    if (args.length > 1 || (args.length === 1 && args[0] !== "--force")) {
        const argument = args.find((value) => value !== "--force") ?? args[1] ?? args[0];
        process.stderr.write(
            `parax-upgrade-check: unknown argument "${argument}"\n${UPGRADE_CHECK_USAGE}`,
        );
        process.exit(2);
    }

    await runUpgradeCheck(args[0] === "--force", args[0] === "--force" ? console.warn : () => {});
}

/**
 * 检查版本并输出本次升级通知
 * @param force 是否立即查询远端版本
 * @param warn 接收状态文件读写警告
 */
export async function runUpgradeCheck(force: boolean, warn: (message: string) => void): Promise<void> {
    // 手动强制检查不受自动更新开关限制
    if (!force && !updateCheckEnabled()) {
        return;
    }

    const local = localVersion(warn);
    if (!local) {
        return;
    }

    const files = updateFiles();
    if (force) {
        clearCheckState(files, warn);
    }

    // 告知刚完成的升级后，继续检查远端版本
    consumeUpgradeMarker(files, local, warn);

    // 优先使用仍在有效期内的缓存
    const source = readRuntimeOwnership(join(SCRIPT_DIR, ".."))?.installation;
    const baseUrl = source?.method === "release" ? source.baseUrl
        : (process.env.PARAX_RELEASE_BASE_URL ?? DEFAULT_RELEASE_BASE_URL).replace(/\/+$/, "");
    const cached = force ? null : readCache(files);
    if (cached && cached.baseUrl === baseUrl && cached.local === local && cacheMinutesOld(cached) >= 0) {
        const ageMin = cacheMinutesOld(cached);
        if (cached.token === "UP_TO_DATE" && ageMin < CACHE_TTL_UP_TO_DATE) {
            return;
        }
        // 暂时故障采用较短缓存，避免离线时频繁查询
        if (cached.token === "CHECK_FAILED" && ageMin < CACHE_TTL_CHECK_FAILED) {
            return;
        }
        if (cached.token === "UPGRADE_AVAILABLE" && ageMin < CACHE_TTL_UPGRADE) {
            const remote = cached.remote!;
            if (snoozeExpired(files, remote)) {
                process.stdout.write(`UPGRADE_AVAILABLE ${local} ${remote}\n`);
            }
            return;
        }
    }

    // 缓存未命中时查询远端
    const remote = await remoteVersion(baseUrl, warn);
    if (!remote) {
        writeCache(files, {token: "CHECK_FAILED", baseUrl, local, ts: Date.now()}, warn);
        return;
    }

    if (!remoteIsNewer(local, remote)) {
        // 远端版本相同或更低时不提示升级
        writeCache(files, {token: "UP_TO_DATE", baseUrl, local, ts: Date.now()}, warn);
        return;
    }

    writeCache(files, {token: "UPGRADE_AVAILABLE", baseUrl, local, remote, ts: Date.now()}, warn);

    if (!force && !snoozeExpired(files, remote)) {
        return;
    }

    process.stdout.write(`UPGRADE_AVAILABLE ${local} ${remote}\n`);
}

if (import.meta.main) {
    await main();
}
