/**
 * @fileoverview 校验文件路径是否位于已冻结的写入边界内
 */

import {homedir} from "node:os";
import {isAbsolute, relative, resolve} from "node:path";

/**
 * 展开冻结边界中的用户主目录
 * @param boundary 原始冻结边界
 * @returns 展开后的边界
 */
export function expandFreezeBoundary(boundary: string): string {
    if (boundary.startsWith("~/")) {
        return `${homedir()}/${boundary.slice(2)}`;
    }
    if (boundary === "~") {
        return homedir();
    }
    return boundary;
}

/**
 * 检查写入路径是否位于冻结边界内
 * @param boundary 冻结边界
 * @param filePath 写入文件路径
 * @returns 检查结果
 */
export function checkFreezeBoundary(
    boundary: string | null,
    filePath: string | null,
): "PASS" | "DENY" {
    if (!boundary) {
        return "PASS";
    }
    const expanded = expandFreezeBoundary(boundary);
    if (expanded === "/" || !isAbsolute(expanded)) {
        return "DENY";
    }
    if (!filePath) {
        return "DENY";
    }
    const resolvedBoundary = resolve(expanded);
    const resolvedFile = resolve(filePath);
    if (resolvedFile === resolvedBoundary) {
        return "PASS";
    }
    const relativePath = relative(resolvedBoundary, resolvedFile);
    const inside = relativePath.length > 0
        && !relativePath.startsWith("..")
        && !isAbsolute(relativePath);
    return inside ? "PASS" : "DENY";
}
