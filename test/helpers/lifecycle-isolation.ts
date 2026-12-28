/**
 * @fileoverview 生命周期测试的临时目录与环境变量守卫
 */
import {existsSync, mkdirSync, realpathSync, symlinkSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";

const ISOLATED_PATH_KEYS = [
    "HOME",
    "CLAUDE_CONFIG_DIR",
    "CODEX_HOME",
    "GEMINI_HOME",
    "PARAX_STATE_ROOT",
    "XDG_CACHE_HOME",
    "XDG_CONFIG_HOME",
    "npm_config_prefix",
    "npm_config_cache",
    "npm_config_userconfig",
    "PLAYWRIGHT_BROWSERS_PATH",
    "BUN_INSTALL_CACHE_DIR",
    "GIT_CONFIG_GLOBAL",
    "TMPDIR",
] as const;

export type LifecycleEnvironment = Record<string, string> & {
    [Key in typeof ISOLATED_PATH_KEYS[number]]: string;
};

/**
 * 解析路径时保留不存在的尾部并展开现有祖先目录
 * @param path 待解析路径
 */
function resolvedThroughExistingAncestor(path: string): string {
    const missing: string[] = [];
    let cursor = resolve(path);
    while (!existsSync(cursor)) {
        const parent = dirname(cursor);
        if (parent === cursor) {
            return resolve(path);
        }
        missing.unshift(cursor.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
        cursor = parent;
    }
    return resolve(realpathSync(cursor), ...missing);
}

/**
 * 判断子路径是否严格位于父目录内
 * @param parent 临时根目录
 * @param child 待检查路径
 */
function strictlyInside(parent: string, child: string): boolean {
    const rel = relative(parent, child);
    return rel.length > 0 && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * 拒绝临时根目录以外的生命周期测试路径
 * @param sandbox 临时根目录
 * @param path 待检查路径
 * @param label 路径用途
 */
export function assertLifecyclePath(sandbox: string, path: string, label: string): void {
    const root = resolvedThroughExistingAncestor(sandbox);
    const target = resolvedThroughExistingAncestor(path);
    if (!strictlyInside(root, target)) {
        throw new Error(`${label} must stay inside the lifecycle sandbox: ${target}`);
    }
}

/**
 * 核验生命周期测试环境不会落入真实配置目录
 * @param sandbox 临时根目录
 * @param env 子进程环境变量
 * @param extraPaths 额外写入路径
 */
export function assertLifecycleIsolation(
    sandbox: string,
    env: Readonly<Record<string, string | undefined>>,
    extraPaths: readonly string[] = [],
): void {
    const root = resolvedThroughExistingAncestor(sandbox);
    const systemTemp = resolvedThroughExistingAncestor(tmpdir());
    if (!strictlyInside(systemTemp, root)) {
        throw new Error(`lifecycle sandbox must be a unique directory below the system temp root: ${root}`);
    }
    if (root === resolvedThroughExistingAncestor(homedir()) || root === resolvedThroughExistingAncestor(process.cwd())) {
        throw new Error(`lifecycle sandbox overlaps a real environment root: ${root}`);
    }
    for (const key of ISOLATED_PATH_KEYS) {
        const value = env[key];
        if (!value) {
            throw new Error(`lifecycle environment is missing ${key}`);
        }
        assertLifecyclePath(root, value, key);
    }
    for (const [index, path] of extraPaths.entries()) {
        assertLifecyclePath(root, path, `extra path ${index + 1}`);
    }
}

/**
 * 排除本机 agy 所在目录，单独保留同目录的安装工具
 * @param sandbox 临时根目录
 */
export function lifecyclePath(sandbox: string): string {
    const path = (process.env.PATH ?? "").split(delimiter).filter(dir => dir && !Bun.which("agy", {PATH: dir})).join(delimiter);
    const bin = join(sandbox, "host-tools");
    for (const name of ["bun", "codex", "claude"]) {
        const command = Bun.which(name);
        if (command && !Bun.which(name, {PATH: path})) {
            mkdirSync(bin, {recursive: true});
            const link = join(bin, basename(command));
            if (!existsSync(link)) {
                symlinkSync(command, link, "file");
            }
        }
    }
    return [bin, path].join(delimiter);
}

/**
 * 创建经过硬校验的生命周期测试环境
 * @param sandbox 临时根目录
 * @param overrides 调整后的临时路径或普通环境变量
 */
export function lifecycleEnvironment(
    sandbox: string,
    overrides: Readonly<Record<string, string>> = {},
): LifecycleEnvironment {
    const home = overrides.HOME ?? join(sandbox, "home");
    // 夹具合并父进程环境时也要移除模型服务凭据和路由
    const inherited = Object.keys(process.env).filter(key => /^(ANTHROPIC_|CLAUDE_CODE_|CODEX_API_KEY$|OPENAI_API_KEY$)/.test(key));
    const env: LifecycleEnvironment = {
        ...Object.fromEntries(inherited.map(key => [key, undefined])),
        HOME: home,
        CLAUDE_CONFIG_DIR: join(home, ".claude"),
        CODEX_HOME: join(home, ".codex"),
        GEMINI_HOME: join(home, ".gemini"),
        PARAX_STATE_ROOT: join(sandbox, "parax-state"),
        XDG_CACHE_HOME: join(sandbox, "xdg-cache"),
        XDG_CONFIG_HOME: join(sandbox, "xdg-config"),
        npm_config_prefix: join(sandbox, "npm-prefix"),
        npm_config_cache: join(sandbox, "npm-cache"),
        npm_config_userconfig: join(sandbox, "npmrc"),
        npm_config_update_notifier: "false",
        PLAYWRIGHT_BROWSERS_PATH: join(sandbox, "playwright-browsers"),
        BUN_INSTALL_CACHE_DIR: join(sandbox, "bun-cache"),
        GIT_CONFIG_GLOBAL: join(sandbox, "gitconfig"),
        GIT_CONFIG_NOSYSTEM: "1",
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
        TMPDIR: join(sandbox, "tmp"),
        ...overrides,
    };
    assertLifecycleIsolation(sandbox, env);
    env.PATH ??= lifecyclePath(sandbox);
    for (const key of [
        "HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "PARAX_STATE_ROOT",
        "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "npm_config_prefix", "npm_config_cache",
        "PLAYWRIGHT_BROWSERS_PATH", "BUN_INSTALL_CACHE_DIR", "TMPDIR",
    ] as const) {
        mkdirSync(env[key], {recursive: true});
    }
    return env;
}
