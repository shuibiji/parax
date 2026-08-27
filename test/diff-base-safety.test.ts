/**
 * @fileoverview 验证分支差异命令始终显式处理 merge-base 失败
 */
import {describe, expect, test} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

// 参与扫描的生成器与 Skill 目录
const ROOT = join(import.meta.dir, "..");
const GEN_DIR = join(ROOT, "scripts/resolvers");
const SKILLS_DIR = join(ROOT, "skills");

/**
 * 递归读取指定后缀的文件
 * @param directory 起始目录
 * @param extension 文件后缀
 * @returns 仓库相对路径和正文
 */
function filesWith(directory: string, extension: string): {path: string; text: string}[] {
    const output: {path: string; text: string}[] = [];
    for (const entry of readdirSync(directory, {withFileTypes: true, recursive: true})) {
        if (!entry.isFile() || !entry.name.endsWith(extension)) {
            continue;
        }
        const path = join(entry.parentPath ?? directory, entry.name);
        output.push({
            path: path.replace(ROOT + "/", ""),
            text: readFileSync(path, "utf8"),
        });
    }
    return output;
}

/**
 * 找出没有 HEAD 或空值兜底的差异基准命令
 * @param text 源码或文档正文
 * @returns 不安全的命令替换片段
 */
function unsafeDiffBases(text: string): string[] {
    const substitutions = text.match(/DIFF_BASE=\$\([^)]*\)/g) ?? [];
    return substitutions.filter((substitution) => {
        if (!substitution.includes("merge-base")) {
            return false;
        }
        const hasHeadFallback = substitution.includes("git rev-parse HEAD");
        const hasEmptyFallback = substitution.includes('echo ""');
        return !hasHeadFallback && !hasEmptyFallback;
    });
}

describe("branch diff base fallbacks", () => {
    test("keeps generator sources free of short-circuiting diff bases", () => {
        const offenders = filesWith(GEN_DIR, ".ts")
            .filter((file) => unsafeDiffBases(file.text).length > 0)
            .map((file) => file.path);
        expect(offenders).toEqual([]);
    });

    test("keeps Skill templates free of short-circuiting diff bases", () => {
        const offenders = filesWith(SKILLS_DIR, ".tmpl")
            .filter((file) => unsafeDiffBases(file.text).length > 0)
            .map((file) => file.path);
        expect(offenders).toEqual([]);
    });

    test("keeps generated Skills free of short-circuiting diff bases", () => {
        const offenders = filesWith(SKILLS_DIR, ".md")
            .filter((file) => unsafeDiffBases(file.text).length > 0)
            .map((file) => file.path);
        expect(offenders).toEqual([]);
    });
});
