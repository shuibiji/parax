/**
 * @fileoverview 验证 Implement 进度检测对三种基线结果的处理
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取 Implement Skill 产物
 * @returns Skill 正文
 */
const skill = (): string => readFileSync(join(ROOT, "skills/implement/SKILL.md"), "utf8");

/**
 * 提取每次进入时的进度检测章节
 * @returns 进度检测章节正文
 */
function section22(): string {
    const text = skill();
    const match = /^### 2\.2 Detect progress \(every entry — first run and resume\)$/m.exec(text);
    if (!match) {
        throw new Error("Section 2.2 no longer requires progress detection on every entry");
    }
    const from = match.index;
    const end = text.indexOf("\n### ", from + 5);
    const body = end < 0 ? text.slice(from) : text.slice(from, end);
    if (body.trim().length < 400) {
        throw new Error(`Section 2.2 is unexpectedly short (${body.length} characters)`);
    }
    return body;
}

/**
 * 从进度检测章节提取 DIFF_BASE 赋值命令
 * @returns DIFF_BASE 赋值命令
 */
function extractDiffBaseLine(): string {
    // Skill 内有多处同名赋值，只允许提取当前章节的命令
    const match = /`(DIFF_BASE=\$\(git merge-base [^`]*)`/.exec(section22());
    if (!match) {
        throw new Error("Section 2.2 does not contain a DIFF_BASE assignment");
    }
    return match[1]!;
}

let repo = UNINITIALIZED_DIR;
let remote = "";

/**
 * 在夹具仓库中运行 Git 命令
 * @param cwd 命令工作目录
 * @param args Git 参数
 */
const git = (cwd: string, ...args: string[]): void => {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        stdout: "pipe",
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
        throw new Error(
            `Fixture git ${args.join(" ")} failed (code=${String(result.exitCode)}): ` +
            new TextDecoder().decode(result.stderr).trim(),
        );
    }
};

/**
 * 在真实仓库中运行提取出的 DIFF_BASE 命令
 * @param base 待检测的基线分支
 * @returns 命令计算出的 DIFF_BASE
 */
function runDiffBase(base: string): string {
    const line = extractDiffBaseLine().replaceAll("<base>", base);
    // 单独输出赋值命令的退出码，避免后续 printf 掩盖失败
    const result = Bun.spawnSync(
        ["bash", "-c", `${line}\n_rc=$?\nprintf '%s\\n%s' "$_rc" "$DIFF_BASE"`],
        {
            cwd: repo,
            env: {...process.env, GIT_TERMINAL_PROMPT: "0"},
            stdout: "pipe",
            stderr: "pipe",
        },
    );
    if (result.exitCode !== 0) {
        throw new Error(
            `Extracted command failed (code=${String(result.exitCode)}): ` +
            new TextDecoder().decode(result.stderr).trim(),
        );
    }
    const [exitCode = "", ...rest] = new TextDecoder().decode(result.stdout).split("\n");
    if (exitCode !== "0") {
        throw new Error(`DIFF_BASE assignment returned a nonzero exit code (${exitCode})`);
    }
    return rest.join("\n");
}

/**
 * 读取夹具仓库的当前提交
 * @returns 当前提交 SHA
 */
function head(): string {
    const process = Bun.spawnSync(
        ["git", "rev-parse", "HEAD"],
        {cwd: repo, stdout: "pipe", stderr: "pipe"},
    );
    const output = new TextDecoder().decode(process.stdout).trim();
    if (process.exitCode !== 0 || output === "") {
        throw new Error(`Fixture HEAD is unavailable (code=${String(process.exitCode)})`);
    }
    return output;
}

describe.serial("progress detection distinguishes all three baseline results", () => {
    beforeEach(() => {
        remote = mkdtempSync(join(tmpdir(), "parax-impl-remote-"));
        repo = mkdtempSync(join(tmpdir(), "parax-impl-repo-"));
        git(remote, "init", "-q", "-b", "main");
        writeFileSync(join(remote, "base.txt"), "v1\n");
        git(remote, "add", ".");
        git(remote, "commit", "-qm", "base v1");
        git(repo, "clone", "-q", remote, ".");
    });

    afterEach(() => {
        for (const directory of [repo, remote]) {
            rmSync(directory, {recursive: true, force: true});
        }
    });

    test("shared-path fixtures are enclosed by a serial suite", () => {
        const source = readFileSync(import.meta.path, "utf8");
        expect(source).toContain('describe.serial("progress detection distinguishes');
    });

    test("an unresolvable baseline produces an empty string", () => {
        git(repo, "checkout", "-q", "-b", "feature");
        expect(
            runDiffBase("no-such-branch-anywhere"),
            "An unresolvable baseline did not fall back to an empty string",
        ).toBe("");
    });

    test("a local base is used when origin/base is unavailable", () => {
        git(repo, "checkout", "-q", "-b", "feature");
        git(repo, "update-ref", "-d", "refs/remotes/origin/main");
        const probe = Bun.spawnSync(
            ["git", "merge-base", "origin/main", "HEAD"],
            {cwd: repo, stdout: "ignore", stderr: "ignore"},
        );
        expect(probe.exitCode, "Fixture did not make origin/base unavailable").not.toBe(0);
        expect(runDiffBase("main"), "Local-base fallback was not used").toBe(head());
    });

    test("an unreachable remote URL does not invalidate a tracking reference", () => {
        git(repo, "checkout", "-q", "-b", "feature");
        git(repo, "remote", "set-url", "origin", "/no/such/remote/at/all");
        expect(runDiffBase("main"), "The tracking reference was ignored").toBe(head());
    });

    test("a base absent from remote and local references produces an empty string", () => {
        git(repo, "remote", "set-url", "origin", "/no/such/remote/at/all");
        git(repo, "checkout", "-q", "-b", "feature");
        expect(runDiffBase("nope"), "Missing references did not produce an empty string").toBe("");
    });

    test("a branch that has not diverged produces HEAD", () => {
        git(repo, "checkout", "-q", "-b", "feature");
        expect(runDiffBase("main"), "A non-diverged branch did not produce HEAD").toBe(head());
    });

    test("a diverged branch produces the fork point", () => {
        // 双方各前进一次，确保分叉点与基线顶端不同
        git(repo, "checkout", "-q", "-b", "feature");
        const forkPoint = head();
        writeFileSync(join(repo, "mine.txt"), "mine\n");
        git(repo, "add", ".");
        git(repo, "commit", "-qm", "my work");

        git(repo, "checkout", "-q", "main");
        writeFileSync(join(repo, "base.txt"), "v2\n");
        git(repo, "add", ".");
        git(repo, "commit", "-qm", "base v2");
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
        const baseTip = head();
        git(repo, "checkout", "-q", "feature");

        expect(baseTip, "Fixture did not separate the base tip from the fork point")
            .not.toBe(forkPoint);
        const output = runDiffBase("main");
        expect(output, "The calculated baseline is not the fork point").toBe(forkPoint);
        expect(output, "The calculated baseline is the base tip").not.toBe(baseTip);
        expect(output, "The calculated baseline is HEAD").not.toBe(head());
    });

    test("unrelated histories produce an unknown baseline", () => {
        git(repo, "checkout", "-q", "--orphan", "unrelated");
        writeFileSync(join(repo, "other.txt"), "other\n");
        git(repo, "add", ".");
        git(repo, "commit", "-qm", "unrelated root");
        const probe = Bun.spawnSync(
            ["git", "merge-base", "main", "HEAD"],
            {cwd: repo, stdout: "ignore", stderr: "ignore"},
        );
        expect(probe.exitCode, "Fixture histories unexpectedly share an ancestor").not.toBe(0);
        expect(runDiffBase("main"), "Unrelated histories did not produce an unknown baseline")
            .toBe("");
    });

    test("unknown and non-diverged results differ in the same repository", () => {
        git(repo, "checkout", "-q", "-b", "feature");
        const unknown = runDiffBase("no-such-branch-anywhere");
        const notDiverged = runDiffBase("main");
        expect(unknown).toBe("");
        expect(notDiverged).not.toBe("");
        expect(unknown, "Unknown and non-diverged states produced the same value")
            .not.toBe(notDiverged);
    });
});

describe("prose defines and separates all three results", () => {
    test("the first two results must not be conflated", () => {
        expect(section22(), "The non-conflation rule is missing")
            .toMatch(/do NOT conflate the first two/);
    });

    test("an empty result is unknown rather than evidence of no work", () => {
        const section = section22();
        expect(section, "An empty result is not defined as unknown")
            .toMatch(/\*\*UNKNOWN, not empty\*\*/);
        expect(section, "The no-work inference is not prohibited")
            .toMatch(/NOT evidence that nothing was built/);
    });

    test("an empty diff must not restart implementation", () => {
        expect(section22(), "The restart prohibition is missing")
            .toMatch(/Never restart a scenario just because the diff came\s+back\s+empty/);
    });

    test("an unresolvable baseline falls back to tests on disk", () => {
        const section = section22();
        expect(section, "The fallback evidence source is missing")
            .toMatch(/judging from the tests on disk only/);
        expect(section, "The degraded-baseline notice is missing")
            .toMatch(/diff base unresolvable/);
    });

    test("a non-diverged branch inspects uncommitted changes", () => {
        expect(section22(), "The non-diverged action is missing")
            .toMatch(/read `git diff HEAD` and the tests, and start from the first uncovered unit/);
    });
});

describe("all DIFF_BASE assignments use the same fallback chain", () => {
    test("every assignment includes local and empty-string fallbacks", () => {
        const all = [...skill().matchAll(/DIFF_BASE=\$\(git merge-base[^\n`]*/g)]
            .map((match) => match[0]);
        expect(all.length, `Found only ${all.length} DIFF_BASE assignments`)
            .toBeGreaterThanOrEqual(2);
        for (const line of all) {
            expect(line, `Local fallback is missing: ${line}`)
                .toMatch(/\|\|\s*git merge-base <base> HEAD/);
            expect(line, `Empty-string fallback is missing: ${line}`)
                .toMatch(/\|\|\s*echo ""/);
        }
    });
});

describe("the coverage table records every progress decision", () => {
    test("every scenario has a row", () => {
        expect(section22(), "The complete-row requirement is missing")
            .toMatch(/Every scenario or logical unit MUST have a row\. Omit nothing/);
    });

    test("each row records its evidence", () => {
        const section = section22();
        expect(section, "The test-location column is missing").toMatch(/Test file:line/);
        expect(section, "The evidence column is missing").toMatch(/Evidence/);
        expect(section, "The confidence column is missing").toMatch(/Confidence/);
    });

    test("uncertain coverage is treated as uncovered", () => {
        const section = section22();
        expect(section, "The safe default for uncertainty is missing")
            .toMatch(/treat the scenario as uncovered unless the user\s*confirms otherwise/);
        expect(section, "The partial-evidence trigger is missing")
            .toMatch(/When evidence is\s*partial or confidence is low/);
    });

    test("coverage rows are identified as model judgments", () => {
        expect(section22(), "The model-judgment disclaimer is missing")
            .toMatch(/LLM coverage judgments, not mechanical proof/);
    });

    test("all three outcomes are reported to the user", () => {
        const section = section22();
        expect(section, "The reporting requirement is missing")
            .toMatch(/Present the finding to the user — never silently skip/);
        expect(section, "The complete outcome is missing")
            .toMatch(/already\s*implemented; nothing to build/);
        expect(section, "The partial outcome lacks confirmation")
            .toMatch(/resume from the first\s*unfinished one\?/);
    });
});
