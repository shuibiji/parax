/**
 * @fileoverview 验证测试夹具不会回退到真实仓库执行写操作
 *
 * Tier: gate · Cost: free · Method: static guard + guard mutation + real subprocess.
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readdirSync, readFileSync, rmSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 在真实仓库执行只读 Git 查询
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const result = spawnSync("git", args, {cwd: ROOT, encoding: "utf8", timeout: 10_000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.error || `exit ${result.status}`}`);
    }
    return (result.stdout ?? "").trim();
}

/**
 * 查找作为 cwd 使用的空字符串变量
 * @param source 测试源码
 * @returns 变量及使用次数
 */
export function emptyCwdVariables(source: string): string[] {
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

/**
 * 读取真实仓库的关键 Git 状态
 * @returns 提交、分支引用和工作树状态
 */
function repositoryState(): {head: string; refs: string; status: string} {
    return {
        head: git("rev-parse", "HEAD"),
        refs: git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"),
        status: git("status", "--porcelain=v1"),
    };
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

    test("the static guard detects the dangerous shape", () => {
        const bad = [
            'let repo = "";',
            'beforeEach(() => { repo = mkdtempSync("/tmp/x"); });',
            'spawnSync("git", ["init"], {cwd: repo});',
        ].join("\n");
        expect(emptyCwdVariables(bad)).toEqual(["repo(1)"]);
    });

    test("an uninitialized fixture cwd fails without changing the real repository", () => {
        rmSync(UNINITIALIZED_DIR, {recursive: true, force: true});
        expect(existsSync(UNINITIALIZED_DIR)).toBe(false);
        const before = repositoryState();

        const result = spawnSync("git", ["checkout", "-b", "parax-fixture-escape"], {
            cwd: UNINITIALIZED_DIR,
            encoding: "utf8",
            timeout: 10_000,
        });

        expect(result.status).not.toBe(0);
        expect(repositoryState()).toEqual(before);
    });
});
