/**
 * @fileoverview 核对并记录宿主运行时目录的 ParaX 所有权
 */

import {lstatSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {isAbsolute, join, resolve} from "node:path";
import type {HostConfig} from "../scripts/host-config.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// ParaX 运行时的安装来源
export type RuntimeInstallation =
    | {method: "git"; source: string}
    | {method: "npm"; mode: "global" | "npx"}
    | {method: "package"};

// 持久化所有权标记
interface RuntimeOwnershipMarker {
    package: string;
    version: string;
    host: "claude" | "codex";
    installation: Exclude<RuntimeInstallation, {method: "package"}>;
}

// 包版本采用单行安全标识
const RUNTIME_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,127}$/;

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
        || (marker.host !== "claude" && marker.host !== "codex")
    ) {
        return null;
    }
    const installation = record(marker.installation);
    if (!installation || typeof installation.method !== "string") {
        return null;
    }
    if (installation.method === "npm") {
        if (
            !exactFields(installation, ["method", "mode"])
            || (installation.mode !== "global" && installation.mode !== "npx")
        ) {
            return null;
        }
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
export function isParaxPackageName(value: unknown): value is string {
    return typeof value === "string" && ["parax", "parax-skills"].includes(value);
}

/**
 * 读取运行时根目录中的 ParaX 包名
 * @param root 运行时根目录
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
 * 检查指定运行时目录是否归 ParaX 所有
 * @param root 运行时根目录
 * @returns 运行时是否归 ParaX 所有
 */
export function isOwnedRuntimeRoot(root: string): boolean {
    try {
        const marker = JSON.parse(
            readFileSync(join(root, ".parax-owned.json"), "utf8"),
        ) as unknown;
        return parseRuntimeOwnership(marker) !== null;
    } catch {
        return false;
    }
}

/**
 * 检查宿主运行时是否归 ParaX 所有
 * @param host 宿主配置
 * @returns 运行时是否归 ParaX 所有
 */
export function isOwnedRuntime(host: HostConfig): boolean {
    return isOwnedRuntimeRoot(runtimeRoot(host));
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
    installation: RuntimeInstallation = {method: "npm", mode: "global"},
): void {
    const root = runtimeRoot(host);
    const markerPath = join(root, ".parax-owned.json");
    const sourcePackage = JSON.parse(
        readFileSync(join(sourceRoot, "package.json"), "utf8"),
    ) as unknown;
    const packageRecord = record(sourcePackage);
    let normalizedInstallation: Exclude<RuntimeInstallation, {method: "package"}>;
    if (installation.method === "git") {
        normalizedInstallation = {method: "git", source: resolve(installation.source)};
    } else if (installation.method === "npm") {
        normalizedInstallation = {method: "npm", mode: installation.mode};
    } else if (installation.method === "package") {
        normalizedInstallation = {method: "npm", mode: "global"};
    } else {
        throw new Error("invalid runtime installation method");
    }
    const marker = parseRuntimeOwnership({
        package: packageRecord?.name,
        version: packageRecord?.version,
        host: host.name,
        installation: normalizedInstallation,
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
