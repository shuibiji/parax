/**
 * @fileoverview 验证经验删除以原子方式重写台账且保留无关记录
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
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
let env: NodeJS.ProcessEnv;

/**
 * 在临时测试仓库中执行 Git 命令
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
        env,
    });
    return {status: result.status, stdout: result.stdout, stderr: result.stderr};
}

/**
 * 构造字段顺序固定的经验记录行
 * @param type 经验类型
 * @param key 经验键
 * @param insight 经验正文
 * @param confidence 置信度
 * @param source 经验来源
 * @param timestamp 记录日期
 * @returns JSONL 行
 */
function record(
    type: "pattern" | "pitfall",
    key: string,
    insight: string,
    confidence: number,
    source: "observed" | "user-stated",
    timestamp: string,
): string {
    return JSON.stringify({
        type,
        key,
        insight,
        confidence,
        source,
        trusted: source === "user-stated",
        ts: timestamp,
    });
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
        env,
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
    env = {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: join(home, ".parax"), PARAX_PROJECT_SLUG: undefined};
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
        const target1 = record("pitfall", "stale-key", "old", 4, "observed", "2026-01-01");
        const keep = record("pattern", "keep-key", "keep", 8, "user-stated", "2026-01-02");
        const target2 = record("pitfall", "stale-key", "new", 6, "observed", "2026-01-03");
        writeFileSync(file, `${target1}\n${keep}\n${target2}\n`);
        chmodSync(file, 0o600);
        const inode = statSync(file).ino;

        const result = remove({type: "pitfall", key: "stale-key"});
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toBe("REMOVED: 2\n");
        expect(readFileSync(file, "utf8")).toBe(`${keep}\n`);
        expect(statSync(file).ino).not.toBe(inode);
        expect(statSync(file).mode & 0o777).toBe(0o600);
    });

    test("rejects malformed identity without changing the ledger", () => {
        const original = `${record("pattern", "keep-key", "keep", 8, "user-stated", "2026-01-02")}\n`;
        writeFileSync(file, original);

        for (const input of [
            "{",
            {key: "keep-key"},
            {type: "pattern", key: ""},
            {type: "pattern", key: "keep-key", unexpected: true},
        ]) {
            expect(remove(input).status).not.toBe(0);
            expect(readFileSync(file, "utf8")).toBe(original);
        }
    });
    test("preserves skipped lines when removing the only usable record", () => {
        const original = `${record("pattern", "keep-key", "keep", 8, "user-stated", "2026-01-02")}\nnot-json\n`;
        writeFileSync(file, original);

        const result = remove({type: "pattern", key: "keep-key"});

        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toBe("REMOVED: 1\n");
        expect(readFileSync(file, "utf8")).toBe("not-json\n");
    });

    test("removing the final line removes the ledger file", () => {
        const original = `${record("pattern", "last-key", "last", 8, "user-stated", "2026-01-02")}\n`;
        writeFileSync(file, original);

        const result = remove({type: "pattern", key: "last-key"});

        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain("REMOVED: 1");
        expect(existsSync(file)).toBe(false);
    });

    test("matches raw identities and preserves unrelated original bytes", () => {
        const otherType = '{ "type": "tool", "key": "Legacy Key::1", "insight": "keep" }\r\n';
        const otherKey = '{"type":"legacy","key":"different"}';
        const target = '{"key":"Legacy Key::1","type":"legacy"}\n';
        const remainder = otherType + "\nnot-json\n" + otherKey;
        writeFileSync(file, target + otherType + target + "\nnot-json\n" + otherKey);
        const result = remove({type: "legacy", key: "Legacy Key::1"});
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toBe("REMOVED: 2\n");
        expect(readFileSync(file, "utf8")).toBe(remainder);
        expect(remove({type: "legacy", key: "Legacy Key::1"}).stdout).toBe("REMOVED: 0\n");
        expect(readFileSync(file, "utf8")).toBe(remainder);
    });

    test("reports unreadable ledgers and failed appends without claiming success", () => {
        const original = `${record("pattern", "keep-key", "keep", 8, "user-stated", "2026-01-02")}\n`;
        writeFileSync(file, original);
        const input = JSON.stringify({type: "tool", key: "new-row", insight: "new", confidence: 8});
        for (const [mode, commands] of [[0o000, ["search", "stats", "log", "remove"]], [0o400, ["log"]]] as const) {
            chmodSync(file, mode);
            try {
                for (const command of commands) {
                    const result = spawnSync("bun", [CLI, command], {cwd: repo, encoding: "utf8", timeout: 10_000,
                        env, input: command === "remove" ? '{"type":"pattern","key":"keep-key"}' : input});
                    expect(result.status).not.toBe(0);
                    expect(result.stderr).toMatch(/cannot read ledger|EACCES/);
                    expect(result.stdout).toBe("");
                }
            } finally {
                chmodSync(file, 0o600);
            }
            expect(readFileSync(file, "utf8")).toBe(original);
        }
    });

    test("reports a held lock and preserves the original records", () => {
        const original = `${record("pattern", "keep-key", "keep", 8, "user-stated", "2026-01-02")}\n`;
        writeFileSync(file, original);
        const lock = `${file}.lock`;
        mkdirSync(lock);
        writeFileSync(join(lock, "owner.json"), JSON.stringify({pid: process.pid, token: "test-owner", createdAt: Date.now()}));
        const result = remove({type: "pattern", key: "keep-key"});
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("timed out waiting for lock");
        expect(result.stdout).toBe("");
        expect(readFileSync(file, "utf8")).toBe(original);
    }, 10_000);

    test("serializes removal with a concurrent append", async () => {
        const target = record("pitfall", "stale-key", "stale", 4, "observed", "2026-01-01");
        writeFileSync(file, `${target}\n`);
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
    });
});
