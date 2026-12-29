#!/usr/bin/env bun
/**
 * @fileoverview 记录各套项目测试的真实执行结果，并按待交付的改动核对记录
 */
import {execFileSync, spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {closeSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, unlinkSync, writeSync} from "node:fs";
import {join, relative} from "node:path";
import {constants} from "node:os";
import {assertAbsoluteStateRoot, deriveProjectIdentity, paraxStateRoot} from "../lib/config/settings";
import {scanSensitive} from "../lib/safety/sensitive-scan";
import {resolveVersionPath} from "../lib/services/version";
import {newId, paraxDbPath, projectStateDir, utcNow, withProjectRead, withProjectWrite, type TestEvidenceRow} from "../lib/db";

/**
 * 执行只读 Git 查询，保留失败诊断
 * @param args Git 参数
 */
function git(...args: string[]): string {
    return execFileSync("git", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
}

/**
 * 确定测试入口的分支、仓内相对目录和日志位置
 */
function paths() {
    const branch = git("symbolic-ref", "--short", "HEAD").trim();
    const cwd = git("rev-parse", "--show-prefix").replace(/\/?\r?\n$/, "") || ".";
    const root = paraxStateRoot();
    const {slug, gitRemote} = deriveProjectIdentity(process.cwd(), false);
    const directory = projectStateDir(root, slug);
    return {root, slug, gitRemote, branch, cwd, directory, logs: join(directory, "logs")};
}

/**
 * 取得已提交基线和当前工作区是否有改动
 */
function checkout() {
    return {commit: git("rev-parse", "--verify", "HEAD").trim(), dirty: git("status", "--porcelain", "-uall") !== ""};
}

/**
 * 报告保存或核对时遇到的实际错误
 * @param error 错误原因
 */
function warn(error: unknown) {
    console.error(`parax-evidence: warning: ${error instanceof Error ? error.message : error}`);
}

/**
 * 将原始参数编成可重放的命令文本
 * @param args 程序及其参数
 */
function displayCommand(args: string[]): string {
    if (args.length === 1) {
        return args[0]!;
    }
    return args.map((arg) => /^[\w./:@%+=,-]+$/.test(arg) ? arg
        : `'${arg.replaceAll("'", "'\\''")}'`).join(" ");
}

/**
 * 运行一套测试，实时转发输出，保存失败不改变测试退出码
 * @param label 套件标签
 * @param args 原始命令或参数列表
 */
async function run(label: string, args: string[]) {
    assertAbsoluteStateRoot();
    const command = displayCommand(args);
    let redacted = true;
    try {
        redacted = scanSensitive(command).counts.HIGH > 0;
    } catch {
        // 扫描未完成时用遮蔽文本入账
    }
    let dest: ReturnType<typeof paths> | undefined;
    let log: string | null = null;
    let fd: number | undefined;
    let remaining = 2 * 1024 * 1024;
    let truncated = false;
    let before: ReturnType<typeof checkout> | undefined;
    try {
        dest = paths();
        mkdirSync(dest.logs, {recursive: true});
        for (const name of readdirSync(dest.logs)) {
            const path = join(dest.logs, name);
            try {
                if (/^test-.*\.log$/.test(name) && Date.now() - statSync(path).mtimeMs > 30 * 86400000) {
                    unlinkSync(path);
                }
            } catch (error) {
                warn(error);
            }
        }
        const path = join(dest.logs, `test-${randomUUID()}.log`);
        fd = openSync(path, "wx", 0o600);
        log = path;
    } catch (error) {
        warn(error);
    }
    try {
        before = checkout();
    } catch (error) {
        warn(error);
    }
    const start = Date.now();
    const argv = args.length === 1 ? ["bash", "-c", args[0]!] : args;
    const child = spawn(argv[0]!, argv.slice(1), {stdio: ["inherit", "pipe", "pipe"]});
    for (const key of ["stdout", "stderr"] as const) {
        child[key].on("data", (chunk: Buffer) => {
            process[key].write(chunk);
            if (fd === undefined) {
                return;
            }
            try {
                const size = Math.min(remaining, chunk.length);
                if (size) {
                    writeSync(fd, chunk.subarray(0, size));
                    remaining -= size;
                }
                if (size < chunk.length && !truncated) {
                    truncated = true;
                    warn("test log truncated at 2 MiB; full output continues on the console");
                }
            } catch (error) {
                warn(error);
                closeSync(fd);
                fd = undefined;
                log = null;
            }
        });
    }
    let launchFailed = false;
    child.on("error", (error) => {
        launchFailed = true;
        console.error(`parax-evidence: ${error.message}`);
    });
    const exit = await new Promise<number>((done) => child.once("close", (code, signal) => {
        done(launchFailed ? 127 : code ?? (128 + (constants.signals[signal!] || 0)));
    }));
    if (fd !== undefined) {
        closeSync(fd);
    }
    let dirty = before?.dirty ?? null;
    try {
        const after = checkout();
        if (before?.commit !== after.commit || after.dirty) {
            dirty = true;
        }
    } catch (error) {
        dirty = null;
        warn(error);
    }
    const duration = (Date.now() - start) / 1000;
    if (dest) {
        const {root, slug, branch, cwd, directory} = dest;
        try {
            withProjectWrite(root, slug, (db, project, user) => {
                db.run(`INSERT INTO parax_test_evidence (id, created_by, created_at, updated_by, updated_at,
                    project_id, branch, cwd, label, command, is_redacted, exit_code, duration_s, commit_sha, is_dirty, log_rel_path)
                    VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
                [newId(), user, utcNow(), project, branch, cwd, label, redacted ? "[REDACTED]" : command, Number(redacted),
                    exit, duration, before?.commit ?? null, dirty === null ? null : Number(dirty), log && relative(directory, log)]);
            }, dest.gitRemote);
            console.error(`parax-evidence: recorded label=${label} exit=${exit} ledger=${paraxDbPath(root)} log=${log ?? "-"}`);
        } catch (error) {
            warn(error);
        }
    }
    return exit;
}

/**
 * 去掉版本字段后按顶层键比较包清单，保留条件导出的匹配顺序
 * @param text 包清单原文
 */
function manifestContent(text: string): string {
    const pkg = JSON.parse(text);
    if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg)) {
        throw new Error("package.json root must be an object");
    }
    return JSON.stringify(Object.keys(pkg).sort().filter((key) => key !== "version").map((key) => [key, pkg[key]]));
}

/**
 * 找出待推提交、索引和工作区与测试基线之间的差异
 * @param commit 当时测试的提交
 * @param allow 交付本轮明确豁免的发布元数据路径
 */
function changed(commit: string, allow: string[]): boolean {
    const repo = git("rev-parse", "--show-toplevel").trim();
    const versionPath = allow.length ? resolveVersionPath(repo).relativePath : undefined;
    /**
     * 读取 Git 按空字符分隔的文件路径
     * @param args 输出路径列表的 Git 命令参数
     */
    const names = (args: string[]) => git("-C", repo, ...args).split("\0").filter(Boolean);
    const untracked = names(["ls-files", "--others", "--exclude-standard", "-z"]);
    const outgoing = names(["diff", "--name-only", "--no-renames", "-z", commit, "HEAD", "--"]);
    const staged = names(["diff", "--cached", "--name-only", "--no-renames", "-z", commit, "--"]);
    const work = names(["diff", "--name-only", "--no-renames", "-z", commit, "--"]);
    for (const name of new Set([...outgoing, ...untracked, ...staged, ...work])) {
        if (!allow.includes(name)) {
            return true;
        }
        if (name === "CHANGELOG.md" || (name === versionPath && name !== "package.json")) {
            continue;
        }
        if (name !== "package.json" || untracked.includes(name)) {
            return true;
        }
        try {
            const base = manifestContent(git("-C", repo, "show", `${commit}:package.json`));
            for (const text of [
                git("-C", repo, "show", "HEAD:package.json"),
                git("-C", repo, "show", ":package.json"),
                readFileSync(join(repo, name), "utf8"),
            ]) {
                if (base !== manifestContent(text)) {
                    return true;
                }
            }
        } catch {
            return true;
        }
    }
    return false;
}

/**
 * 读取记录并逐项报告当前结果，不执行测试
 * @param argv 检查参数
 */
function check(argv: string[]) {
    const pairs = new Map<string, string | undefined>();
    let label: string | undefined;
    let maxAge = 24;
    let all = false;
    let allow: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--all") {
            all = true;
            continue;
        }
        const value = argv[++i];
        if (!value || value.startsWith("--")) {
            return usage();
        }
        if (arg === "--label") {
            label = value;
            pairs.set(label, undefined);
        } else if (arg === "--expect-cmd" && label) {
            pairs.set(label, value);
        } else if (arg === "--max-age" && Number.isFinite(Number(value)) && Number(value) > 0) {
            maxAge = Number(value);
        } else if (arg === "--allow-paths") {
            allow = value.split(",").map((path) => path.trim()).filter(Boolean);
        } else {
            return usage();
        }
    }
    if (all === (pairs.size > 0)) {
        return usage();
    }
    assertAbsoluteStateRoot();
    const {root, slug, branch, cwd, directory} = paths();
    // 只在当前目录内按标签取最后追加的一条，再判断能否复用
    const rows = withProjectRead(root, slug, (db, project) => db.query<TestEvidenceRow, [string, string, string, string | null]>(`
        WITH labels(label) AS (
            SELECT value FROM json_each(?4)
            UNION ALL
            SELECT DISTINCT label FROM parax_test_evidence WHERE ?4 IS NULL AND project_id = ?1 AND branch = ?2 AND cwd = ?3
        )
        SELECT e.* FROM labels JOIN parax_test_evidence e ON e.project_id = ?1 AND e.rowid = (
            SELECT rowid FROM parax_test_evidence WHERE project_id = ?1 AND branch = ?2 AND cwd = ?3 AND label = labels.label
            ORDER BY rowid DESC LIMIT 1
        )`).all(project, branch, cwd, all ? null : JSON.stringify([...pairs.keys()]))) ?? [];
    const latest = new Map(rows.map((row) => {
        if (!Number.isFinite(Date.parse(row.created_at))) {
            throw new Error("invalid test record");
        }
        return [row.label, row];
    }));
    if (all) {
        for (const key of latest.keys()) {
            pairs.set(key, undefined);
        }
    }
    let ok = pairs.size > 0;
    for (const [key, expected] of pairs) {
        const row = latest.get(key);
        const age = row ? (Date.now() - Date.parse(row.created_at)) / 3600000 : 0;
        let reason = "";
        if (!row) {
            reason = "no run";
        } else if (row.exit_code !== 0) {
            reason = `test exited ${row.exit_code}`;
        } else if (row.is_redacted) {
            reason = "command redacted";
        } else if (expected !== undefined && expected !== row.command) {
            reason = "command changed";
        } else if (age < 0 || age > maxAge) {
            reason = "outside time window";
        } else if (!row.commit_sha || row.is_dirty !== 0) {
            reason = "tested content is unverified";
        } else if (changed(row.commit_sha, allow)) {
            reason = "content changed";
        }
        let status = "MISSING";
        if (row) {
            status = reason ? "STALE" : "FRESH";
        }
        console.log(JSON.stringify({label: key, status, reason, exit: row?.exit_code ?? null, ts: row?.created_at ?? null,
            log_path: row?.log_rel_path ? join(directory, row.log_rel_path) : null}));
        if (reason) {
            ok = false;
        }
    }
    return ok ? 0 : 1;
}

/**
 * 输出运行和检查命令的合法参数
 */
function usage() {
    console.error("usage: parax-evidence run --label <label> -- <command...>"
        + " | check (--label <label> [--expect-cmd <command>] ... | --all) [--max-age <hours>] [--allow-paths <csv>]");
    return 2;
}

if (import.meta.main) {
    const [cmd, ...args] = process.argv.slice(2);
    try {
        if (cmd === "check") {
            process.exitCode = check(args);
        } else if (cmd === "run" && args[0] === "--label" && args[1]
            && args[2] === "--" && args.slice(3).join(" ").trim().length > 0) {
            process.exitCode = await run(args[1], args.slice(3));
        } else {
            process.exitCode = usage();
        }
    } catch (error) {
        console.error(`parax-evidence: ${(error as Error).message}`);
        process.exitCode = 1;
    }
}
