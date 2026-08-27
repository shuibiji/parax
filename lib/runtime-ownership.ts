/**
 * @fileoverview 核对并记录宿主运行时目录的 ParaX 所有权
 */

import {lstatSync, readFileSync, readlinkSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join, resolve} from "node:path";
import type {HostConfig} from "../scripts/host-config.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

// ParaX 运行时的安装来源
export type RuntimeInstallation =
    | {method: "git"; source: string}
    | {method: "npm"; mode: "global" | "npx"}
    | {method: "package"};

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
        const marker = JSON.parse(readFileSync(join(root, ".parax-owned.json"), "utf8")) as {
            package?: unknown;
        };
        if (isParaxPackageName(marker.package)) {
            return true;
        }
    } catch {
        // 没有当前所有权标记时继续检查旧版安装
    }

    try {
        if (!lstatSync(join(root, "bin")).isSymbolicLink()) {
            return false;
        }
        const source = resolve(root, readlinkSync(join(root, "bin")));
        return readParaxPackageName(dirname(source)) !== null;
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
    const marker = join(root, ".parax-owned.json");
    const sourcePackage = JSON.parse(
        readFileSync(join(sourceRoot, "package.json"), "utf8"),
    ) as {name?: unknown; version?: unknown};
    let normalizedInstallation: Exclude<RuntimeInstallation, {method: "package"}>;
    if (installation.method === "git") {
        normalizedInstallation = {method: "git", source: resolve(installation.source)};
    } else if (installation.method === "npm") {
        normalizedInstallation = {method: "npm", mode: installation.mode};
    } else {
        normalizedInstallation = {method: "npm", mode: "global"};
    }
    withFileLock(marker, "parax setup ownership", () => {
        writeFileAtomic(
            marker,
            JSON.stringify({
                package: isParaxPackageName(sourcePackage.name)
                    ? sourcePackage.name
                    : "parax-skills",
                version: typeof sourcePackage.version === "string"
                    ? sourcePackage.version
                    : "unknown",
                host: host.name,
                installation: normalizedInstallation,
            }, null, 2) + "\n",
        );
    });
}
