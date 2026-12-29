/**
 * @fileoverview 执行 Ship 发布脚本并验证版本和推送合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 提取以指定命令开头的 Ship Bash 块
 * @param startsWith 命令前缀
 * @param replacements 文本替换项
 * @returns 可执行 Bash 正文
 */
function extractBlock(
    startsWith: string,
    replacements: Array<[string, string]> = [],
): string {
    const lines = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((line) => line.trim().startsWith(startsWith));
    if (start < 0) {
        throw new Error(`Ship Bash block starting with ${startsWith} is missing`);
    }
    const end = lines.findIndex((line, index) => index > start && line.trim() === "```");
    if (end < 0) {
        throw new Error(`Ship Bash block starting with ${startsWith} has no ending fence`);
    }
    let block = lines.slice(start, end).join("\n");
    for (const [from, to] of replacements) {
        block = block.replaceAll(from, to);
    }
    return block;
}

let repo = UNINITIALIZED_DIR;
let home = "";

/**
 * 运行隔离仓库中的 Git 命令
 * @param args Git 参数
 * @param cwd 工作目录
 * @returns 标准输出
 */
function git(args: string[], cwd = repo): string {
    const process = Bun.spawnSync(["git", ...args], {
        cwd,
        env: {
            ...globalThis.process.env,
            HOME: home,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(process.exitCode, process.stderr.toString()).toBe(0);
    return new TextDecoder().decode(process.stdout).trim();
}

/**
 * 在隔离仓库中运行 Bash
 * @param script Bash 正文
 * @returns 标准输出和退出码
 */
function shell(script: string): {out: string; err: string; code: number} {
    const process = Bun.spawnSync(["bash", "-c", script], {
        cwd: repo,
        env: {
            ...globalThis.process.env,
            HOME: home,
            TMPDIR: join(home, "tmp"),
            PARAX_STATE_ROOT: join(home, ".parax"),
            PARAX_ROOT: ROOT,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        out: new TextDecoder().decode(process.stdout).trim(),
        err: new TextDecoder().decode(process.stderr).trim(),
        code: process.exitCode ?? -1,
    };
}

beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "parax-ship-repo-"));
    home = mkdtempSync(join(tmpdir(), "parax-ship-home-"));
    mkdirSync(join(home, "tmp"));
    git(["init", "-q", "-b", "main"]);
    writeFileSync(join(repo, "f.txt"), "x\n");
    git(["add", "f.txt"]);
    git(["commit", "-q", "-m", "seed"]);
});

afterEach(() => {
    for (const directory of [repo, home]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("version queue exit classification", () => {
    /**
     * 替换版本查询命令以控制退出结果
     * @param exitCode 假命令退出码
     * @param stdout 假命令标准输出
     * @param stderr 假命令标准错误
     * @param state 本轮排号使用的版本和级别
     * @returns 可执行脚本
     */
    function withFakeNextVersion(exitCode: number, stdout: string, stderr = "",
        state = "STATE=FRESH CURRENT_VERSION=1.0.0 BASE_VERSION=1.0.0 BUMP_LEVEL=patch"): string {
        const block = extractBlock("VERSION_FOR_QUEUE=");
        const fake =
            `_fake() { printf '%s\\n' "$@" > "$HOME/queue-args"; printf '%s' '${stdout}'; printf '%s' '${stderr}' >&2; return ${exitCode}; }`;
        return [
            state,
            fake,
            block.replace('bun "${PARAX_ROOT}/bin/parax-next-version.ts"', "_fake").replace("<base>", "main"),
            '_rc=$?',
            'echo "___NEW=$NEW_VERSION"',
            'echo "___JSON=$QUEUE_JSON"',
            'exit "$_rc"',
        ].join("\n");
    }

    test("exit 0 returns the next version", () => {
        const {out, code} = shell(withFakeNextVersion(0, '{"version":"1.0.1"}'));
        expect(code).toBe(0);
        expect(out.split("\n")).toContain("___NEW=1.0.1");
        expect(readdirSync(join(home, "tmp"))).toEqual([]);
    });

    test("excludes the selected request from allocation", () => {
        const {code} = shell(`CURRENT_REQUEST_NUMBER=23\n${withFakeNextVersion(0, '{"version":"1.0.1"}')}`);
        expect(code).toBe(0);
        expect(readFileSync(join(home, "queue-args"), "utf8")).toContain("--exclude-pr\n23\n");
    });

    test("exit 2 reports a bug with stderr instead of offline state", () => {
        const {out, err, code} = shell(withFakeNextVersion(2, "", "unknown flag --bogus"));
        expect(code).toBe(2);
        expect(out, "Argument failure was not classified as BUG").toContain("BUG");
        expect(err, "Argument failure stderr is missing").toContain("unknown flag --bogus");
        expect(out, "Argument failure was classified as offline")
            .not.toContain('"offline":true');
        expect(readdirSync(join(home, "tmp"))).toEqual([]);
    });

    test("preserves the allocator error and its diagnostic", () => {
        const {out, err, code} = shell(withFakeNextVersion(3, "", "cannot read base version"));
        expect(code).toBe(3);
        expect(err).toContain("cannot read base version");
        expect(out).not.toContain('"offline":true');
        expect(out).not.toContain("BUG");
        expect(readdirSync(join(home, "tmp"))).toEqual([]);
    });

    test("keeps the offline result from a successful allocation", () => {
        const reply = '{"version":"1.0.1","offline":true,"warnings":["provider list failed"]}';
        const {out, err, code} = shell(withFakeNextVersion(0, reply));
        expect(code).toBe(0);
        expect(out.split("\n")).toContain(`___JSON=${reply}`);
        expect(err).toContain("provider list failed");
    });

    test.each([
        ["2.0.0", "", "major"],
        ["1.3.0", "", "minor"],
        ["1.2.4", "", "patch"],
        ["1.3.0", "patch", "patch"],
    ])("already bumped to %s with saved level '%s' passes %s to the allocator", (version, saved, expected) => {
        const state = `STATE=ALREADY_BUMPED CURRENT_VERSION=${version} BASE_VERSION=1.2.3 BUMP_LEVEL=${saved}`;
        const result = shell(withFakeNextVersion(0, '{"version":"1.3.0"}', "", state));
        expect(result.code, result.err).toBe(0);
        expect(readFileSync(join(home, "queue-args"), "utf8")).toContain(`--bump\n${expected}\n--current-version\n1.2.3\n`);
    });
});

test("reruns missing and stale evidence once and reuses fresh success", () => {
    const gate = extractBlock("CHECK_ARGS=(--label");
    const invocation = `LABEL=unit\nTEST_COMMAND='printf x >> "$HOME/runs"'\n${gate}`;
    /**
     * 核对凭证状态和累计执行痕迹
     * @param status 预期凭证状态
     * @param runs 预期的执行痕迹
     */
    function check(status: string, runs: string) {
        const result = shell(invocation);
        expect(result.code, result.err).toBe(0);
        expect(JSON.parse(result.out).status).toBe(status);
        expect(readFileSync(join(home, "runs"), "utf8")).toBe(runs);
    }
    check("MISSING", "x");
    check("FRESH", "x");
    writeFileSync(join(repo, "f.txt"), "changed\n");
    check("STALE", "xx");
});

test("blocks a failed rerun and keeps its recorded failure without another run", () => {
    const gate = extractBlock("CHECK_ARGS=(--label");
    const invocation = `LABEL=unit\nTEST_COMMAND='printf x >> "$HOME/runs"; exit 7'\n${gate}`;
    const missing = shell(invocation);
    expect(missing.code).toBe(7);
    expect(JSON.parse(missing.out).status).toBe("MISSING");
    const failed = shell(invocation);
    expect(failed.code).toBe(1);
    expect(JSON.parse(failed.out)).toMatchObject({status: "STALE", exit: 7});
    expect(readFileSync(join(home, "runs"), "utf8")).toBe("x");
});

test("returns a check usage error before consulting a retained result", () => {
    const gate = extractBlock("CHECK_ARGS=(--label");
    const result = shell(`LABEL=''\nTEST_COMMAND='printf x >> "$HOME/runs"'\nUNSAVED_TEST_EXIT=0\n${gate}`);
    expect(result.code).toBe(2);
    expect(result.err).toContain("usage: parax-evidence");
    expect(existsSync(join(home, "runs"))).toBe(false);
});

test("retains an applicable live result when the ledger append fails", () => {
    const gate = extractBlock("CHECK_ARGS=(--label");
    const suite = `LABEL=unit
TEST_COMMAND='printf x >> "$HOME/runs"; exit "$SUITE_EXIT"'`;
    const run = 'bun "$PARAX_ROOT/bin/parax-evidence.ts" run --label "$LABEL" -- "$TEST_COMMAND"';
    const ledger = join(home, ".parax", "parax.db");
    const saved = join(home, "older-row");
    expect(shell(`${suite}\nexport SUITE_EXIT=7\n${run}`).code).toBe(7);
    renameSync(ledger, saved);
    mkdirSync(ledger);
    const unreadable = shell(`${suite}\n${gate}`);
    expect(unreadable.code).toBe(1);
    expect(unreadable.out).toBe("");
    for (const exit of [7, 0]) {
        const result = shell(`${suite}
export SUITE_EXIT=${exit}
UNSAVED_TEST_EXIT=0
${run} || UNSAVED_TEST_EXIT=$?
${gate}`);
        expect(result.code).toBe(exit);
        expect(result.err).toContain("parax-evidence: warning: unable to open database file");
        expect(result.out).toBe(`Using retained unsaved result: unit exit=${exit}`);
    }
    rmSync(ledger, {recursive: true});
    const retained = `${suite}\nUNSAVED_TEST_EXIT=0\n${gate}`;
    const missing = shell(retained);
    expect(missing.code).toBe(0);
    expect(JSON.parse(missing.out.split("\n")[0]!)).toMatchObject({status: "MISSING", exit: null});
    expect(missing.out).toEndWith("Using retained unsaved result: unit exit=0");
    renameSync(saved, ledger);
    const restored = shell(retained);
    expect(restored.code).toBe(0);
    expect(JSON.parse(restored.out.split("\n")[0]!)).toMatchObject({status: "STALE", exit: 7});
    expect(restored.out).toEndWith("Using retained unsaved result: unit exit=0");
    expect(readFileSync(join(home, "runs"), "utf8")).toBe("xxx");
});

describe("push idempotency", () => {
    /**
     * 构建指定分支的推送判定脚本
     * @param branch 分支名称
     * @returns 可执行脚本
     */
    function pushCheck(branch: string): string {
        return extractBlock("REF=$(git ls-remote --heads origin", [["<branch-name>", branch]]);
    }

    /**
     * 核对推送判定只出现一次且位于末行
     * @param out 推送检查输出
     * @param decision 预期判定
     */
    function expectDecision(out: string, decision: string): void {
        expect(out.match(/^(?:ALREADY_PUSHED|PUSH_NEEDED)$/gm)).toEqual([decision]);
        expect(out.split("\n").at(-1)).toBe(decision);
    }

    test("stops before a push decision when the remote lookup fails", () => {
        const result = shell(pushCheck("main"));
        expect(result.code).not.toBe(0);
        expect(result.out).toBe("");
        expect(result.err).toContain("fatal:");
    });

    test("reports ALREADY_PUSHED when local and remote match", () => {
        const bare = join(home, "remote.git");
        git(["clone", "-q", "--bare", repo, bare]);
        git(["remote", "add", "origin", bare]);
        const result = shell(pushCheck("main"));
        expect(result.code, result.err).toBe(0);
        expectDecision(result.out, "ALREADY_PUSHED");
    });

    test("reports PUSH_NEEDED when local is ahead", () => {
        const bare = join(home, "remote.git");
        git(["clone", "-q", "--bare", repo, bare]);
        git(["remote", "add", "origin", bare]);
        writeFileSync(join(repo, "g.txt"), "y\n");
        git(["add", "g.txt"]);
        git(["commit", "-q", "-m", "more"]);
        const result = shell(pushCheck("main"));
        expect(result.code, result.err).toBe(0);
        expectDecision(result.out, "PUSH_NEEDED");
    });

    test("reports PUSH_NEEDED for a successfully queried empty remote", () => {
        const bare = join(home, "empty.git");
        git(["init", "-q", "--bare", bare]);
        git(["remote", "add", "origin", bare]);
        const result = shell(pushCheck("main"));
        expect(result.code).toBe(0);
        expect(result.out).toContain("REMOTE: none");
        expectDecision(result.out, "PUSH_NEEDED");
    });
});
