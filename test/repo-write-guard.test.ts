/**
 * @fileoverview 验证测试夹具不会回退到真实仓库执行写操作
 */
import {describe, expect, test} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 查找作为 cwd 使用的空字符串变量
 * @param source 测试源码
 * @returns 变量及使用次数
 */
function emptyCwdVariables(source: string): string[] {
    const found: string[] = [];
    for (const match of source.matchAll(/let\s+(\w+)\s*(?::\s*string\s*)?=\s*(?:""|'')\s*;/g)) {
        const name = match[1]!;
        const uses = [...source.matchAll(new RegExp(`cwd\\s*:\\s*${name}\\b`, "g"))].length;
        if (uses > 0) {
            found.push(`${name}(${uses})`);
        }
    }
    return found;
}

/**
 * 递归列出测试源码
 * @returns 测试文件路径
 */
function testFiles(): string[] {
    const files: string[] = [];
    /**
     * 遍历测试目录
     * @param dir 当前目录
     */
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, {withFileTypes: true})) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(path);
            } else if (entry.name.endsWith(".ts")) {
                files.push(path);
            }
        }
    };
    walk(join(ROOT, "test"));
    return files.sort();
}

describe("Git fixture cwd isolation", () => {
    test("no test variable starts empty and is later passed as cwd", () => {
        const offenders: string[] = [];
        for (const file of testFiles()) {
            if (file.endsWith("repo-write-guard.test.ts")) {
                continue;
            }
            const variables = emptyCwdVariables(readFileSync(file, "utf8"));
            if (variables.length > 0) {
                offenders.push(`${file.replace(`${ROOT}/`, "")}: ${variables.join(", ")}`);
            }
        }
        expect(offenders).toEqual([]);
    });
});
