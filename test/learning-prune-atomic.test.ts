/**
 * @fileoverview 验证经验删除以原子方式重写台账且保留无关记录
 *
 * Tier: gate · Cost: free · Method: production CLI subprocesses in an isolated repository and HOME.
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawn, spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-learning.ts");
let home: string;
let repo: string;
let file: string;

/**
 * 在夹具仓库中执行 Git 命令
 * @param args Git 参数
 */
function git(...args: string[]): void {
    const result = spawnSync("git", args, {cwd: repo, encoding: "utf8", timeout: 10_000});
    expect(result.status, result.stderr).toBe(0);
}

/**
 * 执行经验删除命令
 * @param input 命令输入
 * @returns 命令结果
 */
function remove(input: unknown): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bun", [CLI, "remove"], {
        cwd: repo,
        input: typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: home},
    });
    return {status: result.status, stdout: result.stdout, stderr: result.stderr};
}

/**
 * 启动并发经验命令
 * @param command 命令名称
 * @param input 命令输入
 * @returns 子进程和完成结果
 */
function start(command: "log" | "remove", input: unknown) {
    const inputFile = join(home, `${command}.stdin.json`);
    writeFileSync(inputFile, JSON.stringify(input));
    const child = spawn("bash", [
        "-c",
        'exec bun "$1" "$2" < "$3"',
        "parax-learning-test",
        CLI,
        command,
        inputFile,
    ], {
        cwd: repo,
        env: {...process.env, HOME: home},
        stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => stdout += chunk);
    child.stderr.setEncoding("utf8").on("data", (chunk) => stderr += chunk);
    const completed = new Promise<{status: number | null; stdout: string; stderr: string}>((resolve) => {
        child.on("close", (status) => resolve({status, stdout, stderr}));
    });
    return {child, completed};
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-learning-remove-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-learning-remove-repo-"));
    git("init", "-q", "-b", "main");
    git("config", "user.name", "learning fixture");
    git("config", "user.email", "learning@fixture.test");
    git("remote", "add", "origin", "https://example.com/acme/widget.git");
    git("commit", "-q", "--allow-empty", "-m", "seed");
    file = join(home, ".parax", "projects", "acme-widget", "learnings.jsonl");
    mkdirSync(join(home, ".parax", "projects", "acme-widget"), {recursive: true});
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
    rmSync(repo, {recursive: true, force: true});
});

describe("learning removal", () => {
    test("removes every matching type and key with one atomic replacement", () => {
        const target1 = JSON.stringify({type: "pitfall", key: "stale-key", insight: "old", confidence: 4, ts: "2026-01-01"});
        const keep = JSON.stringify({type: "pattern", key: "keep-key", insight: "keep", confidence: 8, ts: "2026-01-02"});
        const target2 = JSON.stringify({type: "pitfall", key: "stale-key", insight: "new", confidence: 6, ts: "2026-01-03"});
        writeFileSync(file, `${target1}\n${keep}\nnot-json\n${target2}\n`);
        const inode = statSync(file).ino;

        const result = remove({type: "pitfall", key: "stale-key"});
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain("REMOVED: 2");
        expect(readFileSync(file, "utf8")).toBe(`${keep}\nnot-json\n`);
        expect(statSync(file).ino).not.toBe(inode);
    });

    test("rejects malformed identity without changing the ledger", () => {
        const original = `${JSON.stringify({type: "pattern", key: "keep-key"})}\n`;
        writeFileSync(file, original);

        for (const input of ["{", {type: "unknown", key: "keep-key"}, {type: "pattern", key: ""}]) {
            expect(remove(input).status).not.toBe(0);
            expect(readFileSync(file, "utf8")).toBe(original);
        }
    });


    test("serializes removal with a concurrent append", async () => {
        const target = JSON.stringify({type: "pitfall", key: "stale-key"});
        writeFileSync(file, `${target}\nnot-json\n`);
        const lock = `${file}.lock`;
        mkdirSync(lock);
        writeFileSync(join(lock, "owner.json"), JSON.stringify({
            pid: process.pid,
            token: "test-owner",
            createdAt: Date.now(),
        }));

        const removing = start("remove", {type: "pitfall", key: "stale-key"});
        const logging = start("log", {
            type: "pattern",
            key: "concurrent-key",
            insight: "preserve concurrent append",
            confidence: 8,
            source: "observed",
        });
        await Bun.sleep(100);
        if (removing.child.exitCode !== null) {
            throw new Error(`remove exited before lock release: ${JSON.stringify(await removing.completed)}`);
        }
        if (logging.child.exitCode !== null) {
            throw new Error(`log exited before lock release: ${JSON.stringify(await logging.completed)}`);
        }
        rmSync(lock, {recursive: true, force: true});

        const [removed, logged] = await Promise.all([removing.completed, logging.completed]);
        expect(removed.status, removed.stderr).toBe(0);
        expect(logged.status, logged.stderr).toBe(0);
        const current = readFileSync(file, "utf8");
        expect(current).not.toContain('"key":"stale-key"');
        expect(current).toContain('"key":"concurrent-key"');
        expect(current).toContain("not-json\n");
    });
});
