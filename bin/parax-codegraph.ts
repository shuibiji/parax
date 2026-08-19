/**
 * @fileoverview codegraph 可用性探测:db 存在性 / 索引新鲜度 / 语法文件语言检测。
 * 用法: bun parax-codegraph.ts [root]
 */
import {existsSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";
import {execFileSync} from "node:child_process";

interface CodegraphResult {
    available: boolean;
    exitCode: number;
    reason?: string;
}

export const CODEGRAPH_EXIT = {
    OK: 0,
    MISSING: 1,
    STALE: 2,
} as const;

/** 检查 .codegraph/codegraph.db 是否存在。 */
function probeCodegraphDb(root: string): CodegraphResult & { dbExists: boolean } {
    const cg = join(root, ".codegraph");
    if (!existsSync(cg)) {
        return {
            available: false,
            dbExists: false,
            exitCode: CODEGRAPH_EXIT.MISSING,
            reason: ".codegraph/ directory not found — run codegraph init"
        };
    }
    const db = join(cg, "codegraph.db");
    if (!existsSync(db)) {
        return {
            available: false,
            dbExists: false,
            exitCode: CODEGRAPH_EXIT.MISSING,
            reason: ".codegraph/codegraph.db not found — run codegraph index"
        };
    }
    return {available: true, dbExists: true, exitCode: CODEGRAPH_EXIT.OK};
}

/** git ls-files 获取工作树最新源文件 mtime;非 git 目录返回 null。 */
function defaultNewestSrcMtime(root: string): bigint | null {
    const listTracked = execFileSync("git", ["-C", root, "ls-files", "-z"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"]
    });
    const listUntracked = execFileSync("git", ["-C", root, "ls-files", "--others", "--exclude-standard", "-z"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"]
    });
    const files = (listTracked + listUntracked).split("\0").filter((f) => f !== "");
    if (files.length === 0) {
        return null;
    }
    let newest = 0n;
    for (const rel of files) {
        try {
            const m = BigInt(Math.floor(statSync(join(root, rel)).mtimeMs));
            if (m > newest) {
                newest = m;
            }
        } catch {
            // 列出后文件消失/不可读 → 跳过
        }
    }
    return newest > 0n ? newest : null;
}

/** 比较 db mtime 与源文件 mtime 判陈旧;任一不可用则跳过陈旧检测。 */
function probeCodegraphStaleness(
    root: string,
    newestSrcMtimeFn: (r: string) => bigint | null = defaultNewestSrcMtime,
    dbMtimeFn: (r: string) => bigint = (r) => BigInt(Math.floor(statSync(join(r, ".codegraph", "codegraph.db")).mtimeMs)),
): CodegraphResult & { stale?: boolean } {
    let srcMtime: bigint | null;
    try {
        srcMtime = newestSrcMtimeFn(root);
    } catch {
        return {
            available: true,
            stale: undefined,
            exitCode: CODEGRAPH_EXIT.OK,
            reason: "source mtime unavailable — staleness check skipped"
        };
    }
    if (srcMtime === null) {
        return {
            available: true,
            stale: undefined,
            exitCode: CODEGRAPH_EXIT.OK,
            reason: "no git or no source files — staleness check skipped"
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
            reason: "index mtime unavailable — staleness check skipped"
        };
    }
    if (dbMtime < srcMtime) {
        return {
            available: true,
            stale: true,
            exitCode: CODEGRAPH_EXIT.STALE,
            reason: "index behind the working tree — run codegraph sync"
        };
    }
    return {available: true, stale: false, exitCode: CODEGRAPH_EXIT.OK};
}

/** 检查 tree-sitter-*.wasm 语法文件是否存在。 */
function probeCodegraphLanguages(root: string): CodegraphResult & { languages?: string[] } {
    const cg = join(root, ".codegraph");
    if (!existsSync(cg)) {
        return {available: true, languages: undefined, exitCode: CODEGRAPH_EXIT.OK};
    }
    try {
        const files = readdirSync(cg);
        const grammars = files
            .filter((f) => f.startsWith("tree-sitter-") && f.endsWith(".wasm"))
            .map((f) => f.replace(/^tree-sitter-/, "").replace(/\.wasm$/, ""));
        return {available: true, languages: grammars, exitCode: CODEGRAPH_EXIT.OK};
    } catch {
        return {
            available: true,
            languages: undefined,
            exitCode: CODEGRAPH_EXIT.OK,
            reason: "could not read grammar files — language detection skipped"
        };
    }
}

function main(): void {
    const root = process.argv[2] ?? process.cwd();
    try {
        const db = probeCodegraphDb(root);
        if (!db.available) {
            process.stdout.write(JSON.stringify(db));
            process.exit(db.exitCode);
        }
        const stale = probeCodegraphStaleness(root);
        const langs = probeCodegraphLanguages(root);
        process.stdout.write(
            JSON.stringify({
                available: true,
                exitCode: stale.exitCode !== CODEGRAPH_EXIT.OK ? stale.exitCode : CODEGRAPH_EXIT.OK,
                reason: stale.reason ?? langs.reason,
                dbExists: true,
                stale: stale.stale,
                languages: langs.languages,
            }),
        );
        process.exit(stale.exitCode !== CODEGRAPH_EXIT.OK ? stale.exitCode : CODEGRAPH_EXIT.OK);
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        process.stdout.write(
            JSON.stringify({available: false, dbExists: false, exitCode: CODEGRAPH_EXIT.MISSING, reason: `probe error: ${msg}`}),
        );
        process.exit(CODEGRAPH_EXIT.MISSING);
    }
}

if (import.meta.main) {
    main();
}
