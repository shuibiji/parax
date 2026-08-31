/**
 * @fileoverview 检测并缓存 ParaX 的 npm 更新状态
 */
import {execFileSync} from "node:child_process";
import {existsSync, readFileSync, rmSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";

// 当前脚本目录
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
// 本地包清单路径
const PKG_PATH = join(SCRIPT_DIR, "..", "package.json");
// 更新检查使用的状态目录
const STATE_DIR = resolve(
    process.env["PARAX_STATE_ROOT"]
        ?? join(process.env.HOME ?? homedir(), ".parax"),
);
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

/**
 * 更新提醒暂缓条目
 */
interface SnoozeEntry {
    version: string;
    level: 1 | 2 | 3;
    epoch: number;
}

// 三段版本号的规范格式
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// 更新缓存支持的结果分类
const CACHE_TOKENS = new Set<CacheEntry["token"]>([
    "UP_TO_DATE",
    "UPGRADE_AVAILABLE",
    "CHECK_FAILED",
    "IDENTITY_MISMATCH",
]);
// 各暂缓级别的持续秒数
const SNOOZE_DURATIONS = {1: 86400, 2: 172800, 3: 604800} as const;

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
 * @returns 暂缓条目，文件不存在或非法时返回 null
 */
function readSnooze(): SnoozeEntry | null {
    try {
        return parseSnooze(readFileSync(SNOOZE_FILE, "utf8"));
    } catch {
        return null;
    }
}

/**
 * 判断指定远端版本的暂缓提醒是否过期
 * @param remoteVer 远端版本
 * @returns 暂缓记录不存在、失效或过期时返回 true
 */
function snoozeExpired(remoteVer: string): boolean {
    const entry = readSnooze();
    if (!entry || entry.version !== remoteVer) {
        return true;
    }
    return Math.floor(Date.now() / 1000) - entry.epoch >= SNOOZE_DURATIONS[entry.level];
}

/**
 * 原子写入指定版本的下一档暂缓提醒
 * @param remoteVer 远端版本
 * @returns 写入后的暂缓条目
 */
function writeSnooze(remoteVer: string): SnoozeEntry {
    if (!looksLikeVersion(remoteVer)) {
        throw new Error(`invalid snooze version '${remoteVer}'`);
    }
    return withFileLock(CACHE_FILE, "parax update state", () => {
        const current = readSnooze();
        const level = current?.version === remoteVer
            ? Math.min(current.level + 1, 3) as SnoozeEntry["level"]
            : 1;
        const entry: SnoozeEntry = {
            version: remoteVer,
            level,
            epoch: Math.floor(Date.now() / 1000),
        };
        writeFileAtomic(SNOOZE_FILE, `${entry.version} ${entry.level} ${entry.epoch}\n`);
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
    if (content.includes("\0") || content.includes("\r") || !content.endsWith("\n") || content.endsWith("\n\n")) {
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
        ? ["token", "local", "remote", "ts"]
        : ["token", "local", "ts"];
    if (
        !exactFields(value, fields)
        || typeof value.local !== "string"
        || !looksLikeVersion(value.local)
        || typeof value.ts !== "number"
        || !Number.isSafeInteger(value.ts)
        || value.ts < 0
    ) {
        return null;
    }
    let entry: CacheEntry;
    if (token === "UPGRADE_AVAILABLE") {
        if (
            typeof value.remote !== "string"
            || !looksLikeVersion(value.remote)
            || !remoteIsNewer(value.local, value.remote)
        ) {
            return null;
        }
        entry = {token, local: value.local, remote: value.remote, ts: value.ts};
    } else {
        entry = {token, local: value.local, ts: value.ts};
    }
    return serializeCache(entry) === content ? entry : null;
}

/**
 * 读取更新检查缓存
 * @returns 缓存条目，文件不存在或正文非法时返回 null
 */
function readCache(): CacheEntry | null {
    try {
        return parseCache(readFileSync(CACHE_FILE, "utf8"));
    } catch {
        return null;
    }
}

/**
 * 原子写入更新检查缓存
 * @param entry 缓存条目
 */
function writeCache(entry: CacheEntry): void {
    try {
        withFileLock(CACHE_FILE, "parax update state", () => {
            writeFileAtomic(CACHE_FILE, serializeCache(entry));
        });
    } catch {
        // 缓存写入失败不阻塞更新检查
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
 * 在更新状态锁内消费一次性升级标记
 * @returns 规范的升级前版本，标记不存在或非法时返回 null
 */
function consumeUpgradeMarker(): string | null {
    try {
        return withFileLock(CACHE_FILE, "parax update state", () => {
            if (!existsSync(MARKER_FILE)) {
                return null;
            }
            let content: string;
            try {
                content = readFileSync(MARKER_FILE, "utf8");
            } catch {
                return null;
            }
            const oldVersion = parseVersionMarker(content);
            rmSync(MARKER_FILE, {force: true});
            if (oldVersion) {
                rmSync(SNOOZE_FILE, {force: true});
            }
            return oldVersion;
        });
    } catch {
        return null;
    }
}

/**
 * 在更新状态锁内清除检查缓存和暂缓提醒
 */
function clearCheckState(): void {
    try {
        withFileLock(CACHE_FILE, "parax update state", () => {
            rmSync(CACHE_FILE, {force: true});
            rmSync(SNOOZE_FILE, {force: true});
        });
    } catch {
        // 清理失败时后续仍可按现有状态继续检查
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

// CLI 帮助文本
const UPGRADE_CHECK_USAGE = "Usage: parax-upgrade-check [--force | --snooze <version>]\n";

/**
 * 执行更新检查并输出状态
 */
function main(): void {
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
        const entry = writeSnooze(args[1]!);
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

    const force = args[0] === "--force";
    if (force) {
        clearCheckState();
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
    const oldVersion = consumeUpgradeMarker();
    if (oldVersion) {
        process.stdout.write(`JUST_UPGRADED ${oldVersion} ${local}\n`);
        // 升级标记不替代本次远端检查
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
