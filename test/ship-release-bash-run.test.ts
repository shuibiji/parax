/**
 * @fileoverview 执行 Ship 发布脚本并验证版本和推送合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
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
            'echo "___NEW=$NEW_VERSION"',
            'echo "___JSON=$QUEUE_JSON"',
        ].join("\n");
    }

    test("exit 0 returns the next version", () => {
        const {out} = shell(withFakeNextVersion(0, '{"version":"1.0.1"}'));
        expect(out).toContain("___NEW=1.0.1");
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
    });

    test("preserves the allocator error and its diagnostic", () => {
        const {out, err, code} = shell(withFakeNextVersion(3, "", "cannot read base version"));
        expect(code).toBe(3);
        expect(err).toContain("cannot read base version");
        expect(out).not.toContain('"offline":true');
    });

    test("keeps the offline result from a successful allocation", () => {
        const reply = '{"version":"1.0.1","offline":true,"warnings":["provider list failed"]}';
        const {out, err, code} = shell(withFakeNextVersion(0, reply));
        expect(code).toBe(0);
        expect(out).toContain(`___JSON=${reply}`);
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

    test("already-bumped reruns recompute the desired slot from the unchanged base", () => {
        const text = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
        const stepStart = text.indexOf("## Step 12: Version bump");
        const stepEnd = text.indexOf("\n## ", stepStart + 1);
        expect(stepStart).toBeGreaterThan(-1);
        expect(stepEnd).toBeGreaterThan(stepStart);
        const step = text.slice(stepStart, stepEnd);
        const assignment = step.match(/^\s*VERSION_FOR_QUEUE=.*$/m)?.[0]?.trim();
        expect(assignment, "Step 12 has no queue-basis assignment").toBeDefined();
        const {out} = shell([
            "CURRENT_VERSION=1.0.0 BASE_VERSION=0.9.0",
            assignment!,
            'echo "___Q=$VERSION_FOR_QUEUE"',
        ].join("\n"));
        expect(out).toContain("___Q=0.9.0");
        expect(step).not.toContain('VERSION_FOR_QUEUE="$CURRENT_VERSION"');
    });

    test("removes its temporary error file", () => {
        const block = extractBlock("VERSION_FOR_QUEUE=");
        expect(block, "Queue error file is not removed").toContain('rm -f "$QUEUE_ERR"');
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
        expect(result.out).toContain(`"status":"${status}"`);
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
    expect(missing.out).toContain('"status":"MISSING"');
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
    const result = shell(`set -eu
LABEL=unit
TEST_COMMAND='printf x >> "$HOME/runs"; exit "$SUITE_EXIT"'
export SUITE_EXIT=7
rc=0
bun "$PARAX_ROOT/bin/parax-evidence.ts" run --label "$LABEL" -- "$TEST_COMMAND" || rc=$?
[ "$rc" -eq 7 ]
ledger="$PARAX_STATE_ROOT/parax.db"
mv "$ledger" "$HOME/older-row"
mkdir "$ledger"
rc=0
(${gate}) || rc=$?
[ "$rc" -eq 1 ]
UNSAVED_TEST_EXIT=0
bun "$PARAX_ROOT/bin/parax-evidence.ts" run --label "$LABEL" -- "$TEST_COMMAND" || UNSAVED_TEST_EXIT=$?
rc=0
(${gate}) || rc=$?
[ "$rc" -eq 7 ]
export SUITE_EXIT=0
UNSAVED_TEST_EXIT=0
bun "$PARAX_ROOT/bin/parax-evidence.ts" run --label "$LABEL" -- "$TEST_COMMAND" || UNSAVED_TEST_EXIT=$?
(${gate})
rmdir "$ledger"
(${gate})
mv "$HOME/older-row" "$ledger"
(${gate})`);
    expect(result.err).toContain("parax-evidence: warning: unable to open database file");
    expect(result.code).toBe(0);
    expect(result.out).toContain('"status":"MISSING"');
    expect(result.out).toContain('"exit":7');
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

    test("stops before a push decision when the remote lookup fails", () => {
        const result = shell(pushCheck("main"));
        expect(result.code).not.toBe(0);
        expect(result.out).not.toContain("PUSH_NEEDED");
    });

    test("reports ALREADY_PUSHED when local and remote match", () => {
        const bare = mkdtempSync(join(tmpdir(), "parax-ship-bare-"));
        git(["clone", "-q", "--bare", repo, bare]);
        git(["remote", "add", "origin", bare]);
        const {out} = shell(pushCheck("main"));
        expect(out, "Already-pushed branch requested another push").toContain("ALREADY_PUSHED");
        rmSync(bare, {recursive: true, force: true});
    });

    test("reports PUSH_NEEDED when local is ahead", () => {
        const bare = mkdtempSync(join(tmpdir(), "parax-ship-bare-"));
        git(["clone", "-q", "--bare", repo, bare]);
        git(["remote", "add", "origin", bare]);
        writeFileSync(join(repo, "g.txt"), "y\n");
        git(["add", "g.txt"]);
        git(["commit", "-q", "-m", "more"]);
        const {out} = shell(pushCheck("main"));
        expect(out, "Ahead branch was classified as already pushed").toContain("PUSH_NEEDED");
        rmSync(bare, {recursive: true, force: true});
    });

    test("reports PUSH_NEEDED for a successfully queried empty remote", () => {
        const bare = join(home, "empty.git");
        git(["init", "-q", "--bare", bare]);
        git(["remote", "add", "origin", bare]);
        const result = shell(pushCheck("main"));
        expect(result.code).toBe(0);
        expect(result.out).toContain("REMOTE: none");
        expect(result.out).toContain("PUSH_NEEDED");
    });
});
