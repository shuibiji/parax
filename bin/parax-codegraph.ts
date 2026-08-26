/**
 * @fileoverview 探测 Codegraph 索引状态和支持的语言
 */

import {execFileSync} from "node:child_process";
import {existsSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

/**
 * Codegraph 探测结果
 */
interface CodegraphResult {
    available: boolean;
    exitCode: number;
    reason?: string;
}

// Codegraph 探测退出码
export const CODEGRAPH_EXIT = {
    OK: 0,
    MISSING: 1,
    STALE: 2,
} as const;

/**
 * 检查 Codegraph 数据库是否存在
 * @param root 项目根目录
 * @returns 数据库可用性和退出码
 */
function probeCodegraphDb(root: string): CodegraphResult & {dbExists: boolean} {
    const codegraphDir = join(root, ".codegraph");
    if (!existsSync(codegraphDir)) {
        return {
            available: false,
            dbExists: false,
            exitCode: CODEGRAPH_EXIT.MISSING,
            reason: ".codegraph/ directory not found — run codegraph init",
        };
    }
    const database = join(codegraphDir, "codegraph.db");
    if (!existsSync(database)) {
        return {
            available: false,
            dbExists: false,
            exitCode: CODEGRAPH_EXIT.MISSING,
            reason: ".codegraph/codegraph.db not found — run codegraph index",
        };
    }
    return {available: true, dbExists: true, exitCode: CODEGRAPH_EXIT.OK};
}

/**
 * 读取工作树中最新源文件的修改时间
 * @param root 项目根目录
 * @returns 最新修改时间或空值
 */
function defaultNewestSrcMtime(root: string): bigint | null {
    const listTracked = execFileSync("git", ["-C", root, "ls-files", "-z"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
    });
    const listUntracked = execFileSync("git", ["-C", root, "ls-files", "--others", "--exclude-standard", "-z"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
    });
    const files = (listTracked + listUntracked).split("\0").filter((file) => file !== "");
    if (files.length === 0) {
        return null;
    }
    let newest = 0n;
    for (const relativePath of files) {
        try {
            const modifiedAt = BigInt(Math.floor(statSync(join(root, relativePath)).mtimeMs));
            if (modifiedAt > newest) {
                newest = modifiedAt;
            }
        } catch {
            // 跳过列出后消失或无法读取的文件
        }
    }
    return newest > 0n ? newest : null;
}

/**
 * 比较数据库与源文件的修改时间
 * @param root 项目根目录
 * @param newestSrcMtimeFn 源文件修改时间读取函数
 * @param dbMtimeFn 数据库修改时间读取函数
 * @returns 索引新鲜度和退出码
 */
function probeCodegraphStaleness(
    root: string,
    newestSrcMtimeFn: (root: string) => bigint | null = defaultNewestSrcMtime,
    dbMtimeFn: (root: string) => bigint = (candidateRoot) =>
        BigInt(Math.floor(statSync(join(candidateRoot, ".codegraph", "codegraph.db")).mtimeMs)),
): CodegraphResult & {stale?: boolean} {
    let srcMtime: bigint | null;
    try {
        srcMtime = newestSrcMtimeFn(root);
    } catch {
        return {
            available: true,
            stale: undefined,
            exitCode: CODEGRAPH_EXIT.OK,
            reason: "source mtime unavailable — staleness check skipped",
        };
    }
    if (srcMtime === null) {
        return {
            available: true,
            stale: undefined,
            exitCode: CODEGRAPH_EXIT.OK,
            reason: "no git or no source files — staleness check skipped",
        };
    }
    let dbMtime: bigint;
    try {
        dbMtime = dbMtimeFn(root);
    } catch {
        return {
            available: true,
            stale: undefined,
            exitCode: CODEGRAPH_EXIT.OK,
            reason: "index mtime unavailable — staleness check skipped",
        };
    }
    if (dbMtime < srcMtime) {
        return {
            available: true,
            stale: true,
            exitCode: CODEGRAPH_EXIT.STALE,
            reason: "index behind the working tree — run codegraph sync",
        };
    }
    return {available: true, stale: false, exitCode: CODEGRAPH_EXIT.OK};
}

/**
 * 读取 Codegraph 的语法文件语言列表
 * @param root 项目根目录
 * @returns 语言列表和探测退出码
 */
function probeCodegraphLanguages(root: string): CodegraphResult & {languages?: string[]} {
    const codegraphDir = join(root, ".codegraph");
    if (!existsSync(codegraphDir)) {
        return {available: true, languages: undefined, exitCode: CODEGRAPH_EXIT.OK};
    }
    try {
        const files = readdirSync(codegraphDir);
        const grammars = files
            .filter((file) => file.startsWith("tree-sitter-") && file.endsWith(".wasm"))
            .map((file) => file.replace(/^tree-sitter-/, "").replace(/\.wasm$/, ""));
        return {available: true, languages: grammars, exitCode: CODEGRAPH_EXIT.OK};
    } catch {
        return {
            available: true,
            languages: undefined,
            exitCode: CODEGRAPH_EXIT.OK,
            reason: "could not read grammar files — language detection skipped",
        };
    }
}

/**
 * 运行 Codegraph 探测并输出 JSON 结果
 */
function main(): void {
    const root = process.argv[2] ?? process.cwd();
    try {
        const database = probeCodegraphDb(root);
        if (!database.available) {
            process.stdout.write(JSON.stringify(database));
            process.exit(database.exitCode);
        }
        const stale = probeCodegraphStaleness(root);
        const languages = probeCodegraphLanguages(root);
        process.stdout.write(
            JSON.stringify({
                available: true,
                exitCode: stale.exitCode !== CODEGRAPH_EXIT.OK ? stale.exitCode : CODEGRAPH_EXIT.OK,
                reason: stale.reason ?? languages.reason,
                dbExists: true,
                stale: stale.stale,
                languages: languages.languages,
            }),
        );
        process.exit(stale.exitCode !== CODEGRAPH_EXIT.OK ? stale.exitCode : CODEGRAPH_EXIT.OK);
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        process.stdout.write(
            JSON.stringify({
                available: false,
                dbExists: false,
                exitCode: CODEGRAPH_EXIT.MISSING,
                reason: `probe error: ${message}`,
            }),
        );
        process.exit(CODEGRAPH_EXIT.MISSING);
    }
}

if (import.meta.main) {
    main();
}
