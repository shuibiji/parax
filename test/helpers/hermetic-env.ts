/**
 * @fileoverview 真跑代理时给子进程的干净环境。
 *
 * 不隔离会怎样:子进程会继承操作者的整个会话上下文——~/.claude 下的全局
 * CLAUDE.md、settings、MCP 配置,以及 ~/.parax 下的真实状态。前者让评测失去
 * 因果归因(实测见下),后者会被子代理直接改写(已经发生过一次)。
 *
 * 三件事各自的证据:
 *
 * 1. **记忆污染是真的,不是假想。** 实测同一个问题跑两遍:
 *      默认环境                        → 代理答 YES(认得操作者 CLAUDE.md 里的原话)
 *      CLAUDE_CONFIG_DIR 指向临时目录  → 代理答 NO
 *    污染会把"分段设计有没有促使代理去读文件"这个断言变成宽松守卫:操作者的
 *    CLAUDE.md 里本来就写着"去读真文件、别猜",于是 parax 的引导即使退化,
 *    测试照样通过。所以必须隔离。
 *
 * 2. **认证靠软链,不复制。** 本机没有 ANTHROPIC_API_KEY,认证是 OAuth 凭据文件。
 *    gstack 的隔离建立在"操作者导出了 API key"之上,这里没有这个前提。
 *    做法:临时配置目录里只放一个指向真凭据的**软链**——不复制密钥、同一个 uid、
 *    目录 0700,暴露面没有变大。实测这样认证仍然通过且记忆已隔离。
 *
 * 3. **HOME 必须换。** parax 的数据根契约是分裂的:parax-uninstall /
 *    parax-question-log / parax-question-preference 认 PARAX_STATE_ROOT 覆盖,
 *    但 bin/parax-slug.ts 的 DATA_ROOT 是写死的 "~/.parax",靠 homedir() 展开——
 *    parax-config / parax-learning / parax-review-log 全走这条,无视
 *    PARAX_STATE_ROOT。这是 parax 自己的缺陷(gstack 有统一的 GSTACK_HOME,
 *    这边没有等价物),已记为后续。在它修好之前,唯一挡得住的办法就是换 HOME。
 *    顺带也堵住了"代理用 Write 往 ~/.parax 写"这条路——~ 现在展开到临时目录。
 *
 * 逃生口:PARAX_EVALS_HERMETIC=0 原样还原操作者环境(排查用)。取值在**调用时**读,
 * 不在模块加载时读——ESM 会把 import 提到文件内赋值之前,加载时读会静默忽略测试里的钉值。
 */
import {existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, readdirSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";

/**
 * 子进程保留的环境变量名(精确匹配)。没列出、也不匹配下面前缀规则的一律丢掉。
 *
 * 刻意**不**保留的:CLAUDE_*(含 CLAUDE_CODE_ENTRYPOINT——它会把会话类型翻成
 * interactive,见 bin/parax-session-kind.ts)、PARAX_*(测试自己钉值)、MCP_*、
 * 以及操作者的凭据类变量(GH_TOKEN / SSH_AUTH_SOCK / GIT_* / OPENAI_API_KEY)——
 * 子代理没有理由用它们。
 */
const ALLOW_EXACT: ReadonlySet<string> = new Set([
    // 进程基本面
    "PATH", "TMPDIR", "TERM", "COLORTERM", "LANG", "LC_ALL", "SHELL",
    "USER", "LOGNAME", "TZ", "NODE_ENV", "CI",
    // 网络可达性:代理网络下没有这些,子进程根本连不上 API
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
    "http_proxy", "https_proxy", "no_proxy",
    "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
    // 认证:点名保留,不用 ANTHROPIC_* 前缀规则——前缀会把改变评测行为的
    // 模型/beta/debug 开关一起放进来。本机这三个都没设(走 OAuth 凭据文件),
    // 列在这里是为了在设了 key 的机器上同样能跑。
    "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN",
]);

/** 前缀规则:评测开关与 CI 元数据。 */
const ALLOW_PREFIXES: readonly string[] = ["PARAX_EVALS_", "GITHUB_"];

/**
 * 按运行器额外放行的变量名。移植自参考实现的 extraAllow。
 *
 * 为什么需要:隔离默认把凭据类变量全剥掉(理由见 ALLOW_EXACT 上方注释),这对
 * Claude 子进程是对的。但**驱动外部服务的运行器**得把自己那几个放回去,否则那次
 * 调用必然认证失败——而"认证失败"和"功能坏了"在结果里长得一样,测试就白跑了。
 *
 * 名字以 `*` 结尾按前缀匹配,否则精确匹配。例:codex 传
 * `["OPENAI_API_KEY", "CODEX_*"]`。
 */
export interface HermeticEnvOpts {
    extraAllow?: readonly string[];
    /**
     * `operator` 保持既有付费 Eval 的认证软链；`none` 用于本地假 API 探针，既不创建
     * 软链，也不继承操作者的 ANTHROPIC_* 凭据。调用方仍可通过 overrides 显式传假 key。
     */
    credentials?: "operator" | "none";
}

/** 逃生口。调用时读,理由见文件头。 */
export function isHermeticEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env["PARAX_EVALS_HERMETIC"] !== "0";
}

/**
 * 纯粹的白名单过滤,不碰盘。overrides **最后**展开,所以单个用例的钉值永远压得过
 * 过滤结果——这是有意留的再污染出口(比如某个用例要验 interactive 分支)。
 */
export function buildHermeticEnv(
    base: NodeJS.ProcessEnv,
    hermeticVars: Record<string, string>,
    overrides?: Record<string, string | undefined>,
    opts?: HermeticEnvOpts,
): Record<string, string> {
    if (!isHermeticEnabled(base)) {
        const legacy: Record<string, string> = {};
        for (const [k, v] of Object.entries(base)) {
            if (v !== undefined) { legacy[k] = v; }
        }
        for (const [k, v] of Object.entries(overrides ?? {})) {
            if (v !== undefined) { legacy[k] = v; }
        }
        return legacy;
    }

    const extraExact = new Set<string>();
    const extraPrefixes: string[] = [];
    for (const entry of opts?.extraAllow ?? []) {
        if (entry.endsWith("*")) { extraPrefixes.push(entry.slice(0, -1)); }
        else { extraExact.add(entry); }
    }

    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(base)) {
        if (v === undefined) { continue; }
        if (opts?.credentials === "none" && [
            "ANTHROPIC_API_KEY",
            "ANTHROPIC_AUTH_TOKEN",
        ].includes(k)) {
            continue;
        }
        if (ALLOW_EXACT.has(k) || ALLOW_PREFIXES.some((p) => k.startsWith(p))
            || extraExact.has(k) || extraPrefixes.some((p) => k.startsWith(p))) {
            out[k] = v;
        }
    }
    if (!out["TERM"]) { out["TERM"] = "xterm-256color"; }
    Object.assign(out, hermeticVars);
    for (const [k, v] of Object.entries(overrides ?? {})) {
        if (v !== undefined) { out[k] = v; }
    }
    return out;
}

export interface HermeticDirs {
    /** 子进程的 HOME。~/.parax 会落在这里面,碰不到操作者的。 */
    home: string;
    /** 子进程的 CLAUDE_CONFIG_DIR。只有一个指向真凭据的软链,没有 CLAUDE.md。 */
    configDir: string;
    /** 三个认 PARAX_STATE_ROOT 的命令的落点。 */
    stateRoot: string;
}

const DIR_PREFIX = "parax-hermetic-";
let cachedDirs: HermeticDirs | null = null;
let cachedCredentialFreeDirs: HermeticDirs | null = null;

/** 真凭据的位置。软链的目标,不读内容。 */
function operatorCredentialsPath(): string {
    return join(homedir(), ".claude", ".credentials.json");
}

/**
 * 每进程一份,同步创建——检查缓存与创建之间不留 await 间隙,
 * 并发首调不会重复建或看到半成品。
 */
export function getHermeticDirs(credentials: "operator" | "none" = "operator"): HermeticDirs {
    const cached = credentials === "operator" ? cachedDirs : cachedCredentialFreeDirs;
    if (cached) { return cached; }

    gcStaleHermeticDirs();

    // 目录名里带上自己的 pid,后续进程的 GC 才能判它死没死。
    const runRoot = mkdtempSync(join(tmpdir(), `${DIR_PREFIX}${process.pid}-`));
    const configDir = join(runRoot, ".claude");
    const stateRoot = join(runRoot, ".parax");

    try {
        mkdirSync(configDir, {recursive: true});
        mkdirSync(stateRoot, {recursive: true});
        // 软链而非复制:密钥不落第二份到盘上。真凭据不在(比如用 API key 的机器)
        // 就跳过,那种机器靠 ANTHROPIC_API_KEY 认证。
        const cred = operatorCredentialsPath();
        if (credentials === "operator" && existsSync(cred)) {
            symlinkSync(cred, join(configDir, ".credentials.json"));
        }
    } catch (err) {
        // 半成品配置目录会让子进程卡在首次运行提示上直到超时,比这里直接失败糟得多。
        // 但要先把半成品删掉再抛:目录名带的是本进程(活着的)pid,自家 GC 会跳过它。
        try { rmSync(runRoot, {recursive: true, force: true}); } catch { /* 尽力 */ }
        throw err;
    }

    process.on("exit", () => {
        // 退出钩子不能 await,只能同步尽力删。删不掉的由下个进程的 GC 回收。
        try { rmSync(runRoot, {recursive: true, force: true}); } catch { /* GC 回收 */ }
    });

    const result = {home: runRoot, configDir, stateRoot};
    if (credentials === "operator") cachedDirs = result;
    else cachedCredentialFreeDirs = result;
    return result;
}

/** 比这个年轻的目录一律不回收,防 pid 复用误删刚建好的目录。 */
const GC_MIN_AGE_MS = 60 * 60 * 1000;

function isProcessAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        // EPERM = 进程在,只是不归我管
        return (e as NodeJS.ErrnoException).code === "EPERM";
    }
}

/**
 * 回收崩溃残留。两个信号缺一不可:目录名里的 pid 已死 **且** 目录超过 GC_MIN_AGE_MS。
 * 只看 pid 会因 pid 复用误删活目录;只看年龄会把跑了一天还活着的评测配置删掉。
 */
export function gcStaleHermeticDirs(dir: string = tmpdir()): void {
    let entries: string[];
    try { entries = readdirSync(dir); } catch { return; }
    const now = Date.now();
    for (const name of entries) {
        if (!name.startsWith(DIR_PREFIX)) { continue; }
        const pid = Number(name.slice(DIR_PREFIX.length).split("-")[0]);
        if (!Number.isInteger(pid) || pid <= 0) { continue; }
        if (pid === process.pid || isProcessAlive(pid)) { continue; }
        const full = join(dir, name);
        try {
            if (now - statSync(full).mtimeMs < GC_MIN_AGE_MS) { continue; }
        } catch { continue; }
        try { rmSync(full, {recursive: true, force: true}); } catch { /* 尽力 */ }
    }
}

/**
 * 运行器实际调的那个:过滤 process.env、把子进程指向隔离目录、最后应用单例覆盖。
 *
 * `pluginRoot` 必填且没有默认值:parax 的 STOP 指针写的是
 * `${CLAUDE_PLUGIN_ROOT}/skills/<名>/sections/<段>.md`(绝对路径,不是 gstack 那种
 * 相对路径),指错地方代理就读不到分段,测试会以"没读该读的段"假红。
 */
export function hermeticChildEnv(
    pluginRoot: string,
    overrides?: Record<string, string | undefined>,
    opts?: HermeticEnvOpts,
): Record<string, string> {
    if (!isHermeticEnabled()) {
        // 逃生口只还原**隔离**,不还原功能:CLAUDE_PLUGIN_ROOT 是路径解析的必需值,
        // 不是隔离旋钮,丢了它分段指针就解析不出来。所以走 overrides 通道
        // (逃生分支认 overrides,不认 hermeticVars),单个用例的覆盖仍然压得过它。
        return buildHermeticEnv(process.env, {}, {CLAUDE_PLUGIN_ROOT: pluginRoot, ...overrides}, opts);
    }
    const dirs = getHermeticDirs(opts?.credentials);
    return buildHermeticEnv(
        process.env,
        {
            HOME: dirs.home,
            CLAUDE_CONFIG_DIR: dirs.configDir,
            PARAX_STATE_ROOT: dirs.stateRoot,
            CLAUDE_PLUGIN_ROOT: pluginRoot,
            // 无人值守:AUQ 失败时走 BLOCKED 分支,而不是输出一句没人看的散文提问。
            // 要验 interactive 回退的用例自己传 overrides 覆盖。
            PARAX_SESSION_KIND: "headless",
        },
        overrides,
        opts,
    );
}
