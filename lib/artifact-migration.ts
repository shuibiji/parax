/**
 * @fileoverview 迁移本机与共享位置之间的可移植协作产物
 */

import {
    existsSync,
    lstatSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";

import {writeFileAtomic} from "./file-transaction.ts";
import type {CollaborationPaths} from "./project-settings.ts";

/**
 * 单个协作产物迁移项
 */
export interface ArtifactMigrationEntry {
    source: string;
    target: string;
}

/**
 * 协作产物复制结果
 */
export interface ArtifactMigrationResult {
    entries: ArtifactMigrationEntry[];
    copied: number;
    present: number;
}

/**
 * 拒绝迁移符号链接或非普通文件
 * @param path 待检查的产物路径
 * @param required 路径是否必须存在
 */
function assertPortableFile(path: string, required: boolean): void {
    if (existsSync(path)) {
        const stat = lstatSync(path);
        if (stat.isSymbolicLink() || !stat.isFile()) {
            throw new Error(`artifact migration requires a regular file: ${path}`);
        }
    } else if (required) {
        throw new Error(`artifact migration source is missing: ${path}`);
    }
    let parent = dirname(path);
    while (true) {
        if (existsSync(parent)) {
            if (lstatSync(parent).isSymbolicLink() || realpathSync(parent) !== resolve(parent)) {
                throw new Error(`artifact migration rejects a symbolic-link directory: ${parent}`);
            }
        }
        const next = dirname(parent);
        if (next === parent) {
            break;
        }
        parent = next;
    }
}

/**
 * 列出目录中符合规则的普通文件
 * @param dir 目标目录
 * @param matches 文件名规则
 * @returns 匹配文件的绝对路径
 */
function matchingFiles(dir: string, matches: (name: string) => boolean): string[] {
    if (!existsSync(dir)) {
        return [];
    }
    return readdirSync(dir, {withFileTypes: true})
        .filter((entry) => entry.isFile() && matches(entry.name))
        .map((entry) => join(dir, entry.name));
}

/**
 * 建立可移植协作产物迁移清单
 * @param source 源路径集合
 * @param target 目标路径集合
 * @returns 去重后的迁移项
 */
export function artifactMigrationEntries(
    source: CollaborationPaths,
    target: CollaborationPaths,
): ArtifactMigrationEntry[] {
    if (source.root === target.root) {
        return [];
    }
    const entries: ArtifactMigrationEntry[] = [];
    for (const [from, to] of [
        [source.todos, target.todos],
        [source.designSystem, target.designSystem],
    ] as const) {
        if (existsSync(from)) {
            entries.push({source: from, target: to});
        }
    }
    for (const from of matchingFiles(
        source.planDir,
        (name) => name.includes("-plan-") && name.endsWith(".md"),
    )) {
        entries.push({source: from, target: join(target.planDir, basename(from))});
    }
    for (const from of matchingFiles(
        source.reviewDir,
        (name) => name.endsWith("-reviews.jsonl"),
    )) {
        entries.push({source: from, target: join(target.reviewDir, basename(from))});
    }
    const unique = new Map(entries.map((entry) => [`${entry.source}\0${entry.target}`, entry]));
    return [...unique.values()];
}

/**
 * 复制迁移项并拒绝真实内容冲突
 * @param entries 迁移项
 * @returns 复制和已存在数量
 */
export function copyArtifactMigration(entries: readonly ArtifactMigrationEntry[]): ArtifactMigrationResult {
    for (const entry of entries) {
        assertPortableFile(entry.source, true);
        assertPortableFile(entry.target, false);
    }
    const contents = entries.map((entry) => ({...entry, content: readFileSync(entry.source, "utf8")}));
    for (const entry of contents) {
        if (existsSync(entry.target) && readFileSync(entry.target, "utf8") !== entry.content) {
            throw new Error(`artifact migration conflict: ${entry.source} -> ${entry.target}`);
        }
    }
    let copied = 0;
    let present = 0;
    for (const entry of contents) {
        if (existsSync(entry.target)) {
            present++;
            continue;
        }
        writeFileAtomic(entry.target, entry.content);
        copied++;
    }
    return {entries: entries.map((entry) => ({...entry})), copied, present};
}

/**
 * 删除已经验证写入目标的迁移源文件
 * @param entries 已复制迁移项
 */
export function removeMigratedSources(entries: readonly ArtifactMigrationEntry[]): void {
    for (const entry of entries) {
        if (!existsSync(entry.source) || !existsSync(entry.target)) {
            continue;
        }
        assertPortableFile(entry.source, true);
        assertPortableFile(entry.target, true);
        if (readFileSync(entry.source, "utf8") !== readFileSync(entry.target, "utf8")) {
            throw new Error(`artifact migration cleanup conflict: ${entry.source} -> ${entry.target}`);
        }
        rmSync(entry.source, {force: true});
    }
}
