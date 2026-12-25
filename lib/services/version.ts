/**
 * @fileoverview 统一版本产物的规范格式和仓库内路径解析
 */

import {
    existsSync,
    readFileSync,
    realpathSync,
} from "node:fs";
import {
    dirname,
    isAbsolute,
    relative,
    resolve,
    sep,
} from "node:path";

// 三段式版本产物的规范格式
export const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * 比较已解析的三段版本号
 * @param left 左侧版本
 * @param right 右侧版本
 * @returns 负数、零或正数，分别表示左侧更小、相等或更大
 */
export function compareVersionParts(left: readonly number[], right: readonly number[]): number {
    for (let index = 0; index < 3; index++) {
        if (left[index] !== right[index]) {
            return left[index]! - right[index]!;
        }
    }
    return 0;
}

/**
 * 按数字大小比较两个三段式版本号
 * @param left 左侧版本
 * @param right 右侧版本
 */
export function compareVersionStrings(left: string, right: string): number {
    return compareVersionParts(left.split(".").map(Number), right.split(".").map(Number));
}

/**
 * 版本产物路径
 */
interface VersionPath {
    absolutePath: string;
    relativePath: string;
}

/**
 * 解析规范的三段式版本值
 * @param value 版本值
 * @returns 规范版本，格式非法时返回 null
 */
export function parseVersionValue(value: string): string | null {
    if (!VERSION_PATTERN.test(value)) {
        return null;
    }
    const parts = value.split(".").map(Number);
    return parts.every(Number.isSafeInteger) ? value : null;
}

/**
 * 解析规范的 VERSION 文件正文
 * @param content 文件正文
 * @returns 规范版本，正文非法时返回 null
 */
export function parseVersionContent(content: string): string | null {
    if (content.includes("\0") || content.includes("\r")) {
        return null;
    }
    const match = content.match(/^([^\n]+)\n$/);
    return match ? parseVersionValue(match[1]!) : null;
}

/**
 * 校验仓库内的规范相对路径
 * @param repoRoot 仓库根目录
 * @param relativePath 仓库内相对路径
 * @param source 路径来源说明
 * @returns 规范绝对路径和相对路径
 */
export function containedPath(
    repoRoot: string,
    relativePath: string,
    source: string,
): VersionPath {
    const root = realpathSync(repoRoot);
    if (
        relativePath === ""
        || relativePath !== relativePath.trim()
        || relativePath.includes("\0")
        || relativePath.includes("\r")
        || relativePath.includes("\n")
        || relativePath.includes("\\")
        || isAbsolute(relativePath)
    ) {
        throw new Error(`${source} must contain one canonical repository-relative path`);
    }
    const absolutePath = resolve(root, relativePath);
    const nativeRelative = relative(root, absolutePath);
    const canonicalRelative = nativeRelative.split(sep).join("/");
    if (
        nativeRelative === ""
        || canonicalRelative !== relativePath
        || nativeRelative.startsWith(`..${sep}`)
        || nativeRelative === ".."
        || isAbsolute(nativeRelative)
    ) {
        throw new Error(`${source} resolves outside the repository or uses a path alias`);
    }

    let probe = absolutePath;
    while (!existsSync(probe)) {
        const parent = dirname(probe);
        if (parent === probe) {
            break;
        }
        probe = parent;
    }
    const realProbe = realpathSync(probe);
    if (realProbe !== root && !realProbe.startsWith(`${root}${sep}`)) {
        throw new Error(`${source} resolves through a symlink outside the repository`);
    }
    return {absolutePath, relativePath: canonicalRelative};
}

/**
 * 解析显式参数、固定路径文件或默认 VERSION 路径
 * @param repoRoot 仓库根目录
 * @param explicit 显式相对路径
 * @returns 版本产物路径
 */
export function resolveVersionPath(
    repoRoot: string,
    explicit?: string,
): VersionPath {
    if (explicit !== undefined) {
        return containedPath(repoRoot, explicit, "--version-path");
    }
    const pinRelative = ".parax/version-path";
    const pinPath = containedPath(repoRoot, pinRelative, pinRelative).absolutePath;
    if (!existsSync(pinPath)) {
        return containedPath(repoRoot, "VERSION", "default VERSION path");
    }
    const content = readFileSync(pinPath, "utf8");
    if (content.includes("\0") || content.includes("\r")) {
        throw new Error(`${pinRelative} must contain one canonical path followed by LF`);
    }
    const match = content.match(/^([^\n]+)\n$/);
    if (!match) {
        throw new Error(`${pinRelative} must contain one canonical path followed by LF`);
    }
    return containedPath(repoRoot, match[1]!, pinRelative);
}
