/**
 * @fileoverview 执行 Ship 发布脚本并验证版本、推送和一次性提示合同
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
    return new TextDecoder().decode(process.stdout).trim();
}

/**
 * 在隔离仓库中运行 Bash
 * @param script Bash 正文
 * @returns 标准输出和退出码
 */
function shell(script: string): {out: string; code: number} {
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
        code: process.exitCode ?? -1,
    };
}

beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "parax-ship-repo-"));
    home = mkdtempSync(join(tmpdir(), "parax-ship-home-"));
    git(["init", "-q", "-b", "main"]);
    writeFileSync(join(repo, "f.txt"), "x\n");
    git(["add", "."]);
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
     * @returns 可执行脚本
     */
    function withFakeNextVersion(exitCode: number, stdout: string, stderr = ""): string {
        const block = extractBlock("VERSION_FOR_QUEUE=");
        const fake =
            `_fake() { printf '%s' '${stdout}'; printf '%s' '${stderr}' >&2; return ${exitCode}; }`;
        return [
            "STATE=CLEAN CURRENT_VERSION=1.0.0 BASE_VERSION=0.9.0 BUMP_LEVEL=patch",
            fake,
            block.replace(
                /bun \$\{PARAX_ROOT\}\/bin\/parax-next-version\.ts[^\n]*2>"\$QUEUE_ERR"/,
                '_fake 2>"$QUEUE_ERR"',
            ),
            'echo "___NEW=$NEW_VERSION"',
            'echo "___JSON=$QUEUE_JSON"',
        ].join("\n");
    }

    test("exit 0 returns the next version", () => {
        const {out} = shell(withFakeNextVersion(0, '{"version":"1.0.1"}'));
        expect(out).toContain("___NEW=1.0.1");
    });

    test("exit 2 reports a bug with stderr instead of offline state", () => {
        const {out} = shell(withFakeNextVersion(2, "", "unknown flag --bogus"));
        expect(out, "Argument failure was not classified as BUG").toContain("BUG");
        expect(out, "Argument failure stderr is missing").toContain("unknown flag --bogus");
        expect(out, "Argument failure was classified as offline")
            .not.toContain('"offline":true');
    });

    test("exit 1 degrades to offline without reporting a bug", () => {
        const {out} = shell(withFakeNextVersion(1, ""));
        expect(out).toContain('___JSON={"offline":true}');
        expect(out, "Network failure was classified as BUG").not.toContain("BUG");
    });

    test("offline state leaves the next version empty", () => {
        const {out} = shell(withFakeNextVersion(1, ""));
        expect(out).toContain("___NEW=");
        expect(out).not.toMatch(/___NEW=\d/);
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

describe("push idempotency", () => {
    /**
     * 构建指定分支的推送判定脚本
     * @param branch 分支名称
     * @returns 可执行脚本
     */
    function pushCheck(branch: string): string {
        return extractBlock("git fetch origin <branch-name>", [["<branch-name>", branch]]);
    }

    test("reports PUSH_NEEDED without a remote", () => {
        expect(shell(pushCheck("main")).out).toContain("PUSH_NEEDED");
    });

    test("reports ALREADY_PUSHED when local and remote match", () => {
        const bare = mkdtempSync(join(tmpdir(), "parax-ship-bare-"));
        git(["init", "-q", "--bare"], bare);
        git(["remote", "add", "origin", bare]);
        git(["push", "-q", "-u", "origin", "main"]);
        const {out} = shell(pushCheck("main"));
        expect(out, "Already-pushed branch requested another push").toContain("ALREADY_PUSHED");
        rmSync(bare, {recursive: true, force: true});
    });

    test("reports PUSH_NEEDED when local is ahead", () => {
        const bare = mkdtempSync(join(tmpdir(), "parax-ship-bare-"));
        git(["init", "-q", "--bare"], bare);
        git(["remote", "add", "origin", bare]);
        git(["push", "-q", "-u", "origin", "main"]);
        writeFileSync(join(repo, "g.txt"), "y\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", "more"]);
        const {out} = shell(pushCheck("main"));
        expect(out, "Ahead branch was classified as already pushed").toContain("PUSH_NEEDED");
        rmSync(bare, {recursive: true, force: true});
    });

    test("prints both local and remote SHAs", () => {
        const {out} = shell(pushCheck("main"));
        expect(out).toMatch(/LOCAL: [0-9a-f]{7,}/);
        expect(out).toMatch(/REMOTE: (none|[0-9a-f]{7,})/);
    });
});

describe("one-time plan-tune prompt", () => {
    /**
     * 提取一次性提示脚本
     * @returns 可执行脚本
     */
    function nudge(): string {
        return extractBlock('_NUDGE_MARKER="$HOME/.parax/.plan-tune-nudge-shown"');
    }

    test("prints the first prompt and writes its marker", () => {
        Bun.spawnSync(["mkdir", "-p", join(home, ".parax")]);
        const {out} = shell(nudge());
        expect(out).toContain("Run /plan-tune to opt in");
        expect(
            existsSync(join(home, ".parax", ".plan-tune-nudge-shown")),
            "Plan-tune prompt marker is missing",
        ).toBe(true);
    });

    test("does not repeat after the marker exists", () => {
        Bun.spawnSync(["mkdir", "-p", join(home, ".parax")]);
        shell(nudge());
        const {out} = shell(nudge());
        expect(out, "Plan-tune prompt repeated").toBe("");
    });

    test("does not prompt when question tuning is enabled", () => {
        Bun.spawnSync(["mkdir", "-p", join(home, ".parax")]);
        writeFileSync(join(home, ".parax", "config.json"), '{"question_tuning":"true"}\n');
        const {out} = shell(nudge());
        expect(out).toBe("");
    });
});

describe("version prose implementation claims", () => {
    test("delegates deterministic version logic to the tested CLI", () => {
        const text = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
        expect(text)
            .toMatch(/deterministic version-state logic is the tested \*\*`parax-version-bump`\*\* CLI/);
        expect(text).toContain("bin/parax-version-bump.ts");
    });

    test("keeps tests for both version commands", () => {
        const tests = [...new Bun.Glob("test/*.test.ts").scanSync({cwd: ROOT})]
            .map((file) => readFileSync(join(ROOT, file), "utf8"))
            .join("\n");
        expect(tests, "parax-version-bump has no test").toContain("parax-version-bump");
        expect(tests, "parax-next-version has no test").toContain("parax-next-version");
    });
});
