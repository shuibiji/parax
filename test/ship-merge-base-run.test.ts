/**
 * @fileoverview 执行 Ship 基线合并脚本并验证失败、成功和冲突分支
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 提取 Ship 第三步的基线合并脚本
 * @returns 可执行 Bash 正文
 */
function extractMergeBash(): string {
    const text = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
    const from = text.indexOf("## Step 3: Merge the base branch");
    if (from < 0) {
        throw new Error("Ship Step 3 is missing");
    }
    const match = /```bash\n([\s\S]*?)```/.exec(text.slice(from));
    if (!match) {
        throw new Error("Ship Step 3 has no Bash block");
    }
    return match[1]!;
}

let repo = UNINITIALIZED_DIR;
let remote = "";

/**
 * 在隔离仓库中执行基线合并脚本
 * @param base 基线分支
 * @returns 命令结果
 */
function runMerge(base: string): {status: number; stdout: string; stderr: string} {
    const child = Bun.spawnSync([
        "bash",
        "-c",
        extractMergeBash().replaceAll("<base>", base),
    ], {
        cwd: repo,
        env: {...process.env, GIT_TERMINAL_PROMPT: "0"},
        stdout: "pipe",
        stderr: "pipe",
    });
    const decoder = new TextDecoder();
    return {
        status: child.exitCode,
        stdout: decoder.decode(child.stdout).trim(),
        stderr: decoder.decode(child.stderr).trim(),
    };
}

/**
 * 运行 Git 命令并在失败时抛错
 * @param cwd 工作目录
 * @param args Git 参数
 */
const git = (cwd: string, ...args: string[]): void => {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        stdout: "ignore",
        stderr: "pipe",
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        },
    });
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
    }
};

/**
 * 读取当前仓库提交日志
 * @returns 非空提交行
 */
const log = (): string[] => new TextDecoder()
    .decode(Bun.spawnSync(["git", "log", "--oneline"], {cwd: repo, stdout: "pipe"}).stdout)
    .trim()
    .split("\n")
    .filter(Boolean);

beforeEach(() => {
    remote = mkdtempSync(join(tmpdir(), "parax-ship-remote-"));
    repo = mkdtempSync(join(tmpdir(), "parax-ship-repo-"));
    git(remote, "init", "-q", "-b", "main");
    writeFileSync(join(remote, "base.txt"), "v1\n");
    git(remote, "add", ".");
    git(remote, "commit", "-qm", "base v1");
    git(repo, "clone", "-q", remote, ".");
    git(repo, "config", "user.name", "parax test");
    git(repo, "config", "user.email", "test@parax.invalid");
    git(repo, "checkout", "-q", "-b", "feature");
    writeFileSync(join(repo, "mine.txt"), "mine\n");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "my work");
});

afterEach(() => {
    for (const directory of [repo, remote]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("fetch failure classification", () => {
    test("prints FETCH_FAILED when the remote is unreachable", () => {
        git(repo, "remote", "set-url", "origin", "/no/such/remote/at/all");
        const result = runMerge("main");
        expect(`${result.stdout}\n${result.stderr}`, "Fetch failure has no distinct marker")
            .toContain("FETCH_FAILED");
    });

    test("does not change history when the remote is unreachable", () => {
        const before = log().length;
        git(repo, "remote", "set-url", "origin", "/no/such/remote/at/all");
        runMerge("main");
        expect(log().length, "Fetch failure changed commit history").toBe(before);
    });

    test("prints FETCH_FAILED when the remote branch is missing", () => {
        const result = runMerge("no-such-branch");
        expect(`${result.stdout}\n${result.stderr}`).toContain("FETCH_FAILED");
    });
});

describe("base merge behavior", () => {
    test("merges a new base commit", () => {
        writeFileSync(join(remote, "base.txt"), "v2\n");
        git(remote, "add", ".");
        git(remote, "commit", "-qm", "base v2");
        const before = log().length;
        const result = runMerge("main");
        expect(result.stdout, "Successful merge printed a fetch failure")
            .not.toContain("FETCH_FAILED");
        expect(log().length, "New base commit was not merged").toBeGreaterThan(before);
        expect(
            readFileSync(join(repo, "base.txt"), "utf8").trim(),
            "Merged content is stale",
        ).toBe("v2");
    });

    test("passes quietly when already up to date", () => {
        const result = runMerge("main");
        expect(result.stdout).not.toContain("FETCH_FAILED");
        expect(result.status, "Up-to-date merge exited nonzero").toBe(0);
    });

    test("leaves merge conflicts visible in the working tree", () => {
        writeFileSync(join(remote, "base.txt"), "theirs\n");
        git(remote, "add", ".");
        git(remote, "commit", "-qm", "base theirs");
        writeFileSync(join(repo, "base.txt"), "mine\n");
        git(repo, "add", ".");
        git(repo, "commit", "-qm", "mine conflicting");
        const result = runMerge("main");
        expect(result.stdout, "Merge conflict was reported as a fetch failure")
            .not.toContain("FETCH_FAILED");
        const status = new TextDecoder().decode(
            Bun.spawnSync(["git", "status", "--porcelain"], {cwd: repo, stdout: "pipe"}).stdout,
        );
        expect(status, "Merge conflict is not visible").toMatch(/^(UU|AA)/m);
    });
});

describe("Ship Step 3 result instructions", () => {
    /**
     * 提取 Ship 第三步正文
     * @returns 第三步正文
     */
    const step3 = (): string => {
        const text = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
        const from = text.indexOf("## Step 3: Merge the base branch");
        return text.slice(from, text.indexOf("\n---", from));
    };

    test("stops on fetch failure and explains why tests cannot continue", () => {
        const text = step3();
        expect(text, "FETCH_FAILED handling is missing").toMatch(/If `FETCH_FAILED`/);
        expect(text, "FETCH_FAILED does not stop Ship").toMatch(/\*\*STOP\.\*\*/);
        expect(text, "Fetch failure rationale is missing")
            .toMatch(/would run against code\s*that never saw the base/);
    });

    test("retains merge conflict and up-to-date branches", () => {
        expect(step3()).toMatch(/If there are merge conflicts/);
        expect(step3()).toMatch(/If already up to date/);
    });

    test("explains why the script does not use short-circuit chaining", () => {
        expect(step3()).toMatch(/short-circuits/);
    });
});

describe("FETCH_FAILED stop-list consistency", () => {
    /**
     * 读取生成后的 Ship 正文
     * @returns Ship 正文
     */
    const shipDocument = (): string =>
        readFileSync(join(ROOT, "skills", "ship", "SKILL.md"), "utf8");

    /**
     * 提取排他停止条件清单
     * @returns 停止条件正文
     */
    function stopList(): string {
        const document = shipDocument();
        const from = document.indexOf("**Only stop for:**");
        expect(from, "Only stop for list is missing").toBeGreaterThan(-1);
        const to = document.indexOf("**Never stop for:**", from);
        expect(to, "Stop list ending anchor is missing").toBeGreaterThan(from);
        return document.slice(from, to);
    }

    test("extracts a substantive exclusive stop list", () => {
        expect(stopList().length).toBeGreaterThan(200);
    });

    test("includes FETCH_FAILED in the exclusive stop list", () => {
        expect(stopList(), "Exclusive stop list omits FETCH_FAILED")
            .toContain("FETCH_FAILED");
    });

    test("explains why tests are invalid without the base merge", () => {
        expect(stopList(), "Stop list lacks the base-merge rationale")
            .toMatch(/never saw the base/);
    });

    test("retains the FETCH_FAILED stop instruction in Step 3", () => {
        const document = shipDocument();
        expect(document, "FETCH_FAILED STOP instruction is missing")
            .toMatch(/If `FETCH_FAILED`:\*\* \*\*STOP\.\*\*/);
        expect(document, "Test continuation prohibition is missing")
            .toMatch(/Do NOT continue to the tests/);
    });
});
