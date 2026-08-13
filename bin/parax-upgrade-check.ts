/**
 * @fileoverview 版本更新检测:对比本地 package.json 与 npm registry,输出 3 种状态之一。
 * JUST_UPGRADED <old> <new>  — 上次运行后升过级(marker 一次性)
 * UPGRADE_AVAILABLE <old> <new> — 远端比本地新(受 snooze 抑制)
 * (无输出) — 已最新 / snooze 期内 / 检测跳过 / 网络不可达
 *
 * 缓存 TTL 不对称:UP_TO_DATE=60min,UPGRADE_AVAILABLE=720min(持续提醒),
 * CHECK_FAILED=10min(暂时故障,快速重试),IDENTITY_MISMATCH=60min(稳定状态)。
 * **无输出的原因写在缓存 token 里** —— 别再把失败记成"已最新"。
 * Snooze 递进:level 1=24h, 2=48h, 3+=7d。新版本号变动 → snooze 重置。
 * 用法: bun parax-upgrade-check.ts [--force]   stdout=状态行或空
 *
 * `--force` = 用户显式请求(手动 /parax-upgrade):删缓存、删 snooze,并越过
 * `update_check: false`。不带它时三者都照旧生效 —— 自动检查仍受配置管辖。
 */
import {execFileSync} from "node:child_process";
import {readFileSync, existsSync, mkdirSync, writeFileSync, unlinkSync} from "node:fs";
import {join, dirname} from "node:path";
import {homedir} from "node:os";
import {fileURLToPath} from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PKG_PATH = join(SCRIPT_DIR, "..", "package.json");
// 与 question-log / question-preference / uninstall 同一条约定:PARAX_STATE_ROOT
// 覆盖状态根。这里以前写死 homedir(),于是隔离环境里的缓存/标记仍写进操作者真实 ~/.parax。
const STATE_DIR = process.env["PARAX_STATE_ROOT"] ?? join(homedir(), ".parax");
const CACHE_FILE = join(STATE_DIR, "last-update-check");
const MARKER_FILE = join(STATE_DIR, "just-upgraded-from");
const SNOOZE_FILE = join(STATE_DIR, "update-snoozed");
const REMOTE_CMD_TIMEOUT = 10000;

/** 缓存条目:token + 本地版本 + 远端版本(UPGRADE_AVAILABLE 时) + 写时间戳。 */
interface CacheEntry {
    /**
     * `CHECK_FAILED` 与 `IDENTITY_MISMATCH` 此前都被记成 `UP_TO_DATE` —— 一次
     * **失败的**检查被写成"已最新"并压住 60 分钟,网络抖一下升级检查就哑一小时,
     * 事后连"发生过失败"都查不出来。两者现在分开,TTL 也不同(见下)。
     */
    token: "UP_TO_DATE" | "UPGRADE_AVAILABLE" | "CHECK_FAILED" | "IDENTITY_MISMATCH";
    local: string;
    remote?: string;
    ts: number; // Date.now() ms
}

// ─── 缓存 TTL(分钟) ───
const CACHE_TTL_UP_TO_DATE = 60;
/** 暂时性故障(registry 不可达、版本号不可解析)。短 TTL:网络恢复后很快就能重试。 */
const CACHE_TTL_CHECK_FAILED = 10;
/** 身份不符是稳定状态,节奏与"已最新"相同 —— 但**单独一个常量**:日后调 60 这个数
 *  多半是想调"已最新"那一档,共用一个名字会把这一档悄悄一起改了。 */
const CACHE_TTL_IDENTITY_MISMATCH = 60;
const CACHE_TTL_UPGRADE = 720;

/** 本地版本号,从 package.json 读取。失败退空。 */
function localVersion(): string {
    try {
        if (!existsSync(PKG_PATH)) {return "";}
        const v = JSON.parse(readFileSync(PKG_PATH, "utf8")).version;
        return typeof v === "string" ? v.trim() : "";
    } catch {
        return "";
    }
}

function localPackageName(): string {
    try {
        if (!existsSync(PKG_PATH)) {return "";}
        const name = JSON.parse(readFileSync(PKG_PATH, "utf8")).name;
        return typeof name === "string" ? name.trim() : "";
    } catch {
        return "";
    }
}

/** 本地 package.json 的 description,用来核远端那个包是不是同一个项目。 */
function localDescription(): string {
    try {
        if (!existsSync(PKG_PATH)) {return "";}
        const d = JSON.parse(readFileSync(PKG_PATH, "utf8")).description;
        return typeof d === "string" ? d.trim() : "";
    } catch {
        return "";
    }
}

/**
 * 远端版本号,从 npm registry 拉取。超时/失败/未发布/**不是同一个包** 退空。
 *
 * 远端版本号从 package.json 的包名读取，并用 description 核对远端身份；
 * 这样发布名变化时不会把查询目标另抄一份，也不会把同名陌生包当成 parax。
 */
/** 查远端的三种结果。调用方按不同 TTL 缓存 —— 身份不符是稳定状态，故障是暂时的。 */
type RemoteProbe =
    | {kind: "ok"; version: string}
    | {kind: "identity-mismatch"}
    | {kind: "failed"};

/**
 * 查 npm 上那个包的版本。
 *
 * **分不开的一处**:npm 命令失败与 description 字段本身为空,都只得到空串。
 * 两者一律归入 `failed` 而不是 `identity-mismatch` —— "问不到"不等于
 * "不是同一个包",把问不到判成身份不符会让它按稳定状态压 60 分钟。
 */
function remoteVersion(): RemoteProbe {
    const packageName = localPackageName();
    const wantDesc = localDescription();
    if (packageName === "" || wantDesc === "") {return {kind: "failed"};}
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
    if (gotDesc === "") {return {kind: "failed"};}
    // 身份都不对就别再问版本 —— 省一次网络往返,也别让缓存记下别人的版本号。
    if (gotDesc !== wantDesc) {return {kind: "identity-mismatch"};}
    const version = view("version");
    return version === "" ? {kind: "failed"} : {kind: "ok", version};
}

/** 有意义的版本号(^数字+点+数字)。 */
function looksLikeVersion(s: string): boolean {
    return /^\d+\.\d[\d.]*$/.test(s);
}

/** semver 比较:remote > local 才返回 true。 */
function remoteIsNewer(local: string, remote: string): boolean {
    const a = local.split(".").map(Number);
    const b = remote.split(".").map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const an = a[i] ?? 0;
        const bn = b[i] ?? 0;
        if (bn > an) {return true;}
        if (bn < an) {return false;}
    }
    return false; // 相等
}

// ─── Snooze ───
// 格式: <version> <level> <epoch_seconds>

function snoozeExpired(remoteVer: string): boolean {
    if (!existsSync(SNOOZE_FILE)) {return true;}
    try {
        const raw = readFileSync(SNOOZE_FILE, "utf8").trim();
        const [ver, lvlStr, epochStr] = raw.split(/\s+/);
        if (!ver || !lvlStr || !epochStr) {return true;}
        const level = parseInt(lvlStr, 10);
        const epoch = parseInt(epochStr, 10);
        if (isNaN(level) || isNaN(epoch)) {return true;}
        // 新版本号 → 重置 snooze
        if (ver !== remoteVer) {return true;}
        const duration = level === 1 ? 86400 : level === 2 ? 172800 : 604800;
        return (Math.floor(Date.now() / 1000) - epoch) >= duration;
    } catch {
        return true;
    }
}

function writeSnooze(remoteVer: string, level: number): void {
    try {
        mkdirSync(STATE_DIR, {recursive: true});
        writeFileSync(SNOOZE_FILE, `${remoteVer} ${level} ${Math.floor(Date.now() / 1000)}\n`);
    } catch {
        // 写入失败不阻塞
    }
}

// ─── 缓存 ───

function readCache(): CacheEntry | null {
    try {
        if (!existsSync(CACHE_FILE)) {return null;}
        return JSON.parse(readFileSync(CACHE_FILE, "utf8")) as CacheEntry;
    } catch {
        return null;
    }
}

function writeCache(entry: CacheEntry): void {
    try {
        mkdirSync(STATE_DIR, {recursive: true});
        writeFileSync(CACHE_FILE, JSON.stringify(entry));
    } catch {
        // 写入失败不阻塞
    }
}

function cacheMinutesOld(entry: CacheEntry): number {
    return (Date.now() - entry.ts) / 60000;
}

// ─── 更新开关 ───

function updateCheckEnabled(): boolean {
    try {
        const r = execFileSync("bun", [join(SCRIPT_DIR, "parax-config.ts"), "get", "update_check"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 5000,
        }).trim();
        return r !== "false";
    } catch {
        return true; // 配置不可达 → 默认开启
    }
}

// ─── 主流程 ───

/** 接受的参数闭集。进门先挡一道:未知参数默默放行会让调用方以为自己传对了。 */
const UPGRADE_CHECK_FLAGS = ["--force", "--help", "-h"] as const;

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
        } catch { /* ok */
        }
        try {
            unlinkSync(SNOOZE_FILE);
        } catch { /* ok */
        }
    }

    // `update_check` 管的是**要不要自动去查**(开场白那条路)。`--force` 是用户
    // 手动敲 /parax-upgrade,属于显式意图,不受它压制 —— 否则用户在升级提示里
    // 选过一次「Never ask again」(那一档写的就是 `set update_check false`),
    // 此后连手动升级都没有出路,而 --force 只删缓存和 snooze,救不回来。
    if (!force && !updateCheckEnabled()) {
        process.exit(0);
    }

    const local = localVersion();
    if (!local || !looksLikeVersion(local)) {
        process.exit(0);
    }

    // Step 1: JUST_UPGRADED marker
    if (existsSync(MARKER_FILE)) {
        try {
            const oldVer = readFileSync(MARKER_FILE, "utf8").trim();
            unlinkSync(MARKER_FILE);
            try {
                unlinkSync(SNOOZE_FILE);
            } catch { /* ok */
            }
            if (oldVer && looksLikeVersion(oldVer)) {
                process.stdout.write(`JUST_UPGRADED ${oldVer} ${local}\n`);
                // 不 exit——继续查远端(标记和升级检查是两件事)
            }
        } catch {
            // marker 读失败 → 略过
        }
    }

    // Step 2: 缓存命中
    const cached = readCache();
    if (cached && cached.local === local) {
        const ageMin = cacheMinutesOld(cached);
        if (cached.token === "UP_TO_DATE" && ageMin < CACHE_TTL_UP_TO_DATE) {
            process.exit(0);
        }
        // 上次没查成:短时间内别反复打 registry(网络断着时每跑一个技能都重试很吵),
        // 但也别像"已最新"那样压满一小时 —— 网络恢复后要能很快发现新版。
        if (cached.token === "CHECK_FAILED" && ageMin < CACHE_TTL_CHECK_FAILED) {
            process.exit(0);
        }
        // 身份不符是稳定状态(npm 上那个 parax 是别人的包),沿用 60 分钟节奏。
        if (cached.token === "IDENTITY_MISMATCH" && ageMin < CACHE_TTL_IDENTITY_MISMATCH) {
            process.exit(0);
        }
        if (cached.token === "UPGRADE_AVAILABLE" && ageMin < CACHE_TTL_UPGRADE) {
            if (cached.remote && !snoozeExpired(cached.remote)) {
                process.exit(0); // snooze 期内
            }
            if (cached.remote && looksLikeVersion(cached.remote)) {
                process.stdout.write(`UPGRADE_AVAILABLE ${local} ${cached.remote}\n`);
            }
            process.exit(0);
        }
    }

    // Step 3: 慢路径——拉远端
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
        // 本地比远端新(dev/预发布版)→ 不提示降级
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
