/**
 * @fileoverview 为真实代理子进程构建隔离的环境和状态目录
 */
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    statSync,
    symlinkSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";

// 子进程允许原样继承的环境变量
const ALLOW_EXACT: ReadonlySet<string> = new Set([
    "PATH", "TMPDIR", "TERM", "COLORTERM", "LANG", "LC_ALL", "SHELL",
    "USER", "LOGNAME", "TZ", "NODE_ENV", "CI",
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
    "http_proxy", "https_proxy", "no_proxy",
    "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
    "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN",
]);

// 评测开关和 CI 元数据允许按前缀继承
const ALLOW_PREFIXES: readonly string[] = ["PARAX_EVALS_", "GITHUB_"];

/**
 * 隔离环境的额外放行和凭据模式
 */
export interface HermeticEnvOpts {
    extraAllow?: readonly string[];
    credentials?: "operator" | "none";
}

/**
 * 判断当前进程是否启用评测隔离
 * @param env 待检查的环境变量
 * @returns 是否启用隔离
 */
export function isHermeticEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env["PARAX_EVALS_HERMETIC"] !== "0";
}

/**
 * 过滤环境变量并应用隔离值和场景覆盖值
 * @param base 操作者环境快照
 * @param hermeticVars 隔离目录变量
 * @param overrides 场景覆盖值
 * @param opts 额外放行和凭据模式
 * @returns 子进程环境
 */
export function buildHermeticEnv(
    base: NodeJS.ProcessEnv,
    hermeticVars: Record<string, string>,
    overrides?: Record<string, string | undefined>,
    opts?: HermeticEnvOpts,
): Record<string, string> {
    if (!isHermeticEnabled(base)) {
        const legacy: Record<string, string> = {};
        for (const [key, value] of Object.entries(base)) {
            if (value !== undefined) {
                legacy[key] = value;
            }
        }
        for (const [key, value] of Object.entries(overrides ?? {})) {
            if (value !== undefined) {
                legacy[key] = value;
            }
        }
        return legacy;
    }

    const extraExact = new Set<string>();
    const extraPrefixes: string[] = [];
    for (const entry of opts?.extraAllow ?? []) {
        if (entry.endsWith("*")) {
            extraPrefixes.push(entry.slice(0, -1));
        } else {
            extraExact.add(entry);
        }
    }

    const output: Record<string, string> = {};
    for (const [key, value] of Object.entries(base)) {
        if (value === undefined) {
            continue;
        }
        if (opts?.credentials === "none" && [
            "ANTHROPIC_API_KEY",
            "ANTHROPIC_AUTH_TOKEN",
        ].includes(key)) {
            continue;
        }
        if (
            ALLOW_EXACT.has(key) ||
            ALLOW_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
            extraExact.has(key) ||
            extraPrefixes.some((prefix) => key.startsWith(prefix))
        ) {
            output[key] = value;
        }
    }
    if (!output["TERM"]) {
        output["TERM"] = "xterm-256color";
    }
    Object.assign(output, hermeticVars);
    for (const [key, value] of Object.entries(overrides ?? {})) {
        if (value !== undefined) {
            output[key] = value;
        }
    }
    return output;
}

/**
 * 单个凭据模式使用的隔离目录
 */
export interface HermeticDirs {
    // 子进程 HOME
    home: string;
    // 子进程 Claude 配置目录
    configDir: string;
    // ParaX 状态根目录
    stateRoot: string;
}

const DIR_PREFIX = "parax-hermetic-";
let cachedDirs: HermeticDirs | null = null;
let cachedCredentialFreeDirs: HermeticDirs | null = null;

/**
 * 返回操作者凭据文件路径但不读取内容
 * @returns 凭据文件路径
 */
function operatorCredentialsPath(): string {
    return join(homedir(), ".claude", ".credentials.json");
}

/**
 * 创建或复用当前进程的隔离目录
 * @param credentials 凭据模式
 * @returns 隔离目录
 */
export function getHermeticDirs(
    credentials: "operator" | "none" = "operator",
): HermeticDirs {
    const cached = credentials === "operator" ? cachedDirs : cachedCredentialFreeDirs;
    if (cached) {
        return cached;
    }

    gcStaleHermeticDirs();
    const runRoot = mkdtempSync(join(tmpdir(), `${DIR_PREFIX}${process.pid}-`));
    const configDir = join(runRoot, ".claude");
    const stateRoot = join(runRoot, ".parax");

    try {
        mkdirSync(configDir, {recursive: true});
        mkdirSync(stateRoot, {recursive: true});
        const credentialsPath = operatorCredentialsPath();
        if (credentials === "operator" && existsSync(credentialsPath)) {
            symlinkSync(credentialsPath, join(configDir, ".credentials.json"));
        }
    } catch (error) {
        try {
            rmSync(runRoot, {recursive: true, force: true});
        } catch {
            // 后续进程会回收残留目录
        }
        throw error;
    }

    process.on("exit", () => {
        try {
            rmSync(runRoot, {recursive: true, force: true});
        } catch {
            // 后续进程会回收残留目录
        }
    });

    const result = {home: runRoot, configDir, stateRoot};
    if (credentials === "operator") {
        cachedDirs = result;
    } else {
        cachedCredentialFreeDirs = result;
    }
    return result;
}

// 避免因进程编号复用而删除刚创建的目录
const GC_MIN_AGE_MS = 60 * 60 * 1000;

/**
 * 检查进程编号是否仍然存活
 * @param pid 进程编号
 * @returns 进程是否存活
 */
function isProcessAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

/**
 * 回收超过最小年龄且所属进程已退出的隔离目录
 * @param directory 临时目录根路径
 */
export function gcStaleHermeticDirs(directory: string = tmpdir()): void {
    let entries: string[];
    try {
        entries = readdirSync(directory);
    } catch {
        return;
    }
    const now = Date.now();
    for (const name of entries) {
        if (!name.startsWith(DIR_PREFIX)) {
            continue;
        }
        const pid = Number(name.slice(DIR_PREFIX.length).split("-")[0]);
        if (!Number.isInteger(pid) || pid <= 0) {
            continue;
        }
        if (pid === process.pid || isProcessAlive(pid)) {
            continue;
        }
        const full = join(directory, name);
        try {
            if (now - statSync(full).mtimeMs < GC_MIN_AGE_MS) {
                continue;
            }
        } catch {
            continue;
        }
        try {
            rmSync(full, {recursive: true, force: true});
        } catch {
            // 下一次回收会再次处理
        }
    }
}

/**
 * 构建真实代理运行器使用的隔离子进程环境
 * @param runtimeRoot ParaX 运行时根目录
 * @param overrides 场景覆盖值
 * @param opts 额外放行和凭据模式
 * @returns 子进程环境
 */
export function hermeticChildEnv(
    runtimeRoot: string,
    overrides?: Record<string, string | undefined>,
    opts?: HermeticEnvOpts,
): Record<string, string> {
    if (!isHermeticEnabled()) {
        return buildHermeticEnv(
            process.env,
            {},
            {PARAX_ROOT: runtimeRoot, ...overrides},
            opts,
        );
    }
    const dirs = getHermeticDirs(opts?.credentials);
    return buildHermeticEnv(
        process.env,
        {
            HOME: dirs.home,
            CLAUDE_CONFIG_DIR: dirs.configDir,
            PARAX_STATE_ROOT: dirs.stateRoot,
            PARAX_ROOT: runtimeRoot,
            PARAX_SESSION_KIND: "headless",
        },
        overrides,
        opts,
    );
}
