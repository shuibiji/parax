/**
 * @fileoverview 管理宿主安装目录、安装来源和运行时归属标记
 */

import {spawnSync} from "node:child_process";
import {lstatSync, readFileSync, readdirSync, readlinkSync} from "node:fs";
import {homedir} from "node:os";
import {delimiter, dirname, isAbsolute, join, resolve} from "node:path";
import type {HostConfig} from "../../scripts/host-config.ts";
import {routingInstructionPath} from "./skill-routing-files.ts";
import {withFileLock, writeFileAtomic} from "../file-write.ts";

export {codexHomeDir} from "./skill-routing-files.ts";

// 正式发行包名
export const PARAX_PACKAGE_NAME = "parax-skills";

// 宿主运行时中的插件和技能目录
export const HOST_DIR = {
    CLAUDE_PLUGIN: "claude-plugin",
    CLAUDE_SKILLS: "claude-skills",
    CODEX_SKILLS: "codex-skills",
} as const;

/**
 * Claude 钩子事件条目
 */
export interface HookEntry {
    matcher?: string;
    hooks?: Array<{command?: unknown; [key: string]: unknown}>;
    [key: string]: unknown;
}

/**
 * 安装、体检和卸载共用的 Claude 设置字段
 */
export interface ClaudeSettings {
    hooks?: Record<string, HookEntry[]>;
    [key: string]: unknown;
}

/**
 * 匹配旧版 Claude 设置中指向当前运行时的钩子命令
 * @param runtime Claude 持久运行时目录
 */
export function ownedClaudeHookPattern(runtime: string): RegExp {
    return new RegExp(`^["']?${RegExp.escape(runtime)}["']?/hosts/claude/hooks/`);
}

/**
 * 按命令统计当前运行时的旧版 Claude 钩子
 * @param settings Claude 设置
 * @param runtime Claude 持久运行时目录
 */
export function countOwnedClaudeHooks(settings: ClaudeSettings, runtime: string): number {
    const command = ownedClaudeHookPattern(runtime);
    return Object.values(settings.hooks ?? {})
        .filter(Array.isArray)
        .flat()
        .flatMap((entry) => entry?.hooks ?? [])
        .filter(hook => typeof hook?.command === "string" && command.test(hook.command))
        .length;
}

/**
 * 从设置中移除当前运行时的旧版 Claude 钩子，返回删除的命令数
 * @param settings 待清理的 Claude 设置
 * @param runtime Claude 持久运行时目录
 * @param uninstall 卸载时保留非数组事件和原有空事件
 */
export function stripOwnedClaudeHooks(settings: ClaudeSettings, runtime: string, uninstall = false): number {
    const hooks = settings.hooks ?? {};
    const command = ownedClaudeHookPattern(runtime);
    let removed = 0;
    for (const event of Object.keys(hooks)) {
        const entries = hooks[event] ?? [];
        if (uninstall && (!Array.isArray(entries) || entries.length === 0)) {
            continue;
        }
        hooks[event] = entries.filter((entry) => {
            if (!entry?.hooks?.length) {
                return true;
            }
            const before = entry.hooks.length;
            entry.hooks = entry.hooks.filter(hook => typeof hook?.command !== "string" || !command.test(hook.command));
            removed += before - entry.hooks.length;
            return entry.hooks.length > 0;
        });
        if (hooks[event]!.length === 0) {
            delete hooks[event];
        }
    }
    if (removed > 0 && Object.keys(hooks).length === 0) {
        delete settings.hooks;
    }
    return removed;
}

// 默认发布地址
export const DEFAULT_RELEASE_BASE_URL = "https://github.com/shuibiji/parax/releases";

// 发布安装目录和版本指针
export const DEFAULT_INSTALL_ROOT = join(homedir(), ".parax", "install");
export const INSTALL_ROOT_FILE = ".parax-install-root";
export const CURRENT_VERSION_FILE = "current-version";

// 宿主运行时的所有权标记文件名
export const RUNTIME_OWNERSHIP_FILE = ".parax-owned.json";

// 升级检查、换版和卸载共用的状态文件名
export const UPDATE_STATE_FILES = {
    cache: "last-update-check",
    marker: "just-upgraded-from",
    snooze: "update-snoozed",
} as const;

// ParaX 运行时的安装来源
export type RuntimeInstallation =
    | {method: "git"; source: string}
    | {method: "release"; baseUrl: string};

// 持久化所有权标记
interface RuntimeOwnershipMarker {
    package: string;
    version: string;
    host: "claude" | "codex" | "agy";
    installation: RuntimeInstallation;
}

// 包版本采用单行安全标识
const RUNTIME_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,127}$/;

// 在宿主分派前定位 WSL 路径转换工具
const wslpath = process.platform === "linux" ? Bun.which("wslpath") : null;

/**
 * 为指定宿主选用原生命令，保留子进程需要的其他搜索目录
 * @param command 宿主命令
 * @param env 子进程环境
 */
export function hostEnvironment(command: string, env = process.env): NodeJS.ProcessEnv | null {
    if (!wslpath) {
        return Bun.which(command, {PATH: env.PATH}) ? env : null;
    }
    for (const dir of (env.PATH ?? "").split(delimiter)) {
        const candidate = Bun.which(command, {PATH: dir});
        if (candidate && !/^[A-Za-z]:\\/.test(spawnSync(wslpath, ["-w", candidate], {encoding: "utf8"}).stdout ?? "")) {
            return {...env, PATH: `${dirname(candidate)}${delimiter}${env.PATH}`};
        }
    }
    return null;
}

/**
 * 将值收窄为普通对象
 * @param value 待检查值
 * @returns 普通对象或空值
 */
function record(value: unknown): Record<string, unknown> | null {
    return typeof value === "object"
        && value !== null
        && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
}

/**
 * 检查对象是否只含固定字段
 * @param value 待检查对象
 * @param fields 固定字段名
 * @returns 字段是否完全一致
 */
function exactFields(
    value: Record<string, unknown>,
    fields: readonly string[],
): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...fields].sort();
    return actual.length === expected.length
        && actual.every((field, index) => field === expected[index]);
}

/**
 * 核对发布地址并去掉末尾斜杠
 * @param value 发布地址
 */
export function releaseBaseUrl(value: string): string {
    if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) {
        throw new Error(`invalid release base URL: ${value}`);
    }
    return value.replace(/\/+$/, "");
}

/**
 * 解析完整运行时所有权标记
 * @param value 待解析值
 * @returns 有效标记或空值
 */
function parseRuntimeOwnership(value: unknown): RuntimeOwnershipMarker | null {
    const marker = record(value);
    if (
        !marker
        || !exactFields(marker, ["package", "version", "host", "installation"])
        || !isParaxPackageName(marker.package)
        || typeof marker.version !== "string"
        || !RUNTIME_VERSION.test(marker.version)
        || (marker.host !== "claude" && marker.host !== "codex" && marker.host !== "agy")
    ) {
        return null;
    }
    const installation = record(marker.installation);
    if (!installation || typeof installation.method !== "string") {
        return null;
    }
    if (installation.method === "release") {
        if (
            !exactFields(installation, ["method", "baseUrl"])
            || typeof installation.baseUrl !== "string"
        ) {
            return null;
        }
        installation.baseUrl = releaseBaseUrl(installation.baseUrl);
    } else if (installation.method === "git") {
        if (
            !exactFields(installation, ["method", "source"])
            || typeof installation.source !== "string"
            || !isAbsolute(installation.source)
            || resolve(installation.source) !== installation.source
        ) {
            return null;
        }
    } else {
        return null;
    }
    return marker as unknown as RuntimeOwnershipMarker;
}

/**
 * 检查未知值是否为 ParaX 包名
 * @param value 待检查值
 * @returns 是否为已知 ParaX 包名
 */
function isParaxPackageName(value: unknown): value is string {
    return typeof value === "string" && ["parax", PARAX_PACKAGE_NAME].includes(value);
}

/**
 * 读取运行时目录中的 ParaX 包名
 * @param root 运行时目录
 * @returns ParaX 包名或空值
 */
export function readParaxPackageName(root: string): string | null {
    try {
        const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {name?: unknown};
        return isParaxPackageName(pkg.name) ? pkg.name : null;
    } catch {
        return null;
    }
}

/**
 * 解析符号链接指向的绝对路径
 * @param path 待检查路径
 * @returns 链接目标，路径无效或读取失败时返回 null
 */
export function linkedSource(path: string): string | null {
    try {
        if (!lstatSync(path).isSymbolicLink()) {
            return null;
        }
        return resolve(dirname(path), readlinkSync(path));
    } catch {
        return null;
    }
}

/**
 * 平铺技能迁移后只剩用户资料的目录不再占用技能入口
 * @param skillDir 平铺技能路径
 */
export function hasFlatClaudeSkill(skillDir: string): boolean {
    try {
        if (!lstatSync(skillDir).isDirectory()) {
            return true;
        }
    } catch {
        return false;
    }
    const entries = readdirSync(skillDir);
    return entries.length === 0 || entries.includes("SKILL.md");
}

/**
 * 只认领真实目录中指向 ParaX 包的旧版技能链接
 * @param skillDir 技能目录
 */
export function isLegacyParaxSkill(skillDir: string): boolean {
    if (!lstatSync(skillDir, {throwIfNoEntry: false})?.isDirectory()) {
        return false;
    }
    const source = linkedSource(join(skillDir, "SKILL.md"));
    const root = source?.match(/^(.*)[/\\]skills[/\\][^/\\]+[/\\]SKILL\.md$/)?.[1];
    return root !== undefined && readParaxPackageName(root) !== null;
}

/**
 * 计算宿主的全局运行时目录
 * @param host 宿主配置
 * @returns 全局运行时目录
 */
export function runtimeRoot(host: HostConfig): string {
    return join(homedir(), host.globalRoot);
}

/**
 * 检查路径项是否存在并保留损坏符号链接
 * @param path 目标路径
 * @returns 路径项是否存在
 */
export function pathEntryExists(path: string): boolean {
    try {
        lstatSync(path);
        return true;
    } catch {
        return false;
    }
}

/**
 * 读取并核验运行时目录中的归属标记
 * @param root 运行时目录
 * @returns 受管标记，缺失或无效时返回空值
 */
export function readRuntimeOwnership(root: string): RuntimeOwnershipMarker | null {
    try {
        const marker = JSON.parse(
            readFileSync(join(root, RUNTIME_OWNERSHIP_FILE), "utf8"),
        ) as unknown;
        return parseRuntimeOwnership(marker);
    } catch {
        return null;
    }
}

/**
 * 判断运行时目录是否归指定宿主管理
 * @param root 运行时目录
 * @param host 指定宿主，省略时只检查标记
 */
export function isOwnedRuntimeRoot(root: string, host?: string): boolean {
    const marker = readRuntimeOwnership(root);
    return marker !== null && (host === undefined || marker.host === host);
}

/**
 * 检查宿主运行时是否归 ParaX 所有
 * @param host 宿主配置
 * @returns 运行时是否归 ParaX 所有
 */
export function isOwnedRuntime(host: HostConfig): boolean {
    return isOwnedRuntimeRoot(runtimeRoot(host), host.name);
}

/**
 * 返回 AGY 发现 ParaX 插件的目录
 */
export function agyPluginRoot(): string {
    return dirname(dirname(routingInstructionPath("agy")));
}

/**
 * 拒绝覆盖同名的第三方插件
 * @param root AGY 插件目录
 */
export function assertAgyPluginAvailable(root: string): void {
    if (pathEntryExists(root) && !isOwnedRuntimeRoot(root, "agy")) {
        throw new Error(`refusing to replace foreign AGY plugin at ${root}; move it before setup`);
    }
}

/**
 * 写入宿主运行时的所有权标记
 * @param host 宿主配置
 * @param sourceRoot ParaX 源目录
 * @param installation 安装来源
 */
export function writeRuntimeOwnership(
    host: HostConfig,
    sourceRoot: string,
    installation: RuntimeInstallation,
): void {
    const root = runtimeRoot(host);
    const markerPath = join(root, RUNTIME_OWNERSHIP_FILE);
    const sourcePackage = JSON.parse(
        readFileSync(join(sourceRoot, "package.json"), "utf8"),
    ) as unknown;
    const packageRecord = record(sourcePackage);
    const marker = parseRuntimeOwnership({
        package: packageRecord?.name,
        version: packageRecord?.version,
        host: host.name,
        installation,
    });
    if (!marker) {
        throw new Error("invalid ParaX runtime ownership marker");
    }
    withFileLock(markerPath, "parax setup ownership", () => {
        writeFileAtomic(
            markerPath,
            `${JSON.stringify(marker, null, 2)}\n`,
        );
    });
}
