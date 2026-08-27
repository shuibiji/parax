/**
 * @fileoverview 验证 Review 差异读取保留分支范围并显式报告命令失败
 *
 * Tier: gate · Cost: free · Method: extract and execute production Bash in an isolated repo.
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "review", "SKILL.md.tmpl");
const GENERATED = join(ROOT, "skills", "review", "SKILL.md");
const REAL_GIT = spawnSync("sh", ["-c", "command -v git"], {encoding: "utf8"}).stdout.trim();
const dirs: string[] = [];

/**
 * 提取 Review 的生产差异读取脚本
 * @param text Skill 正文
 * @returns Bash 脚本
 */
function reviewDiffBlock(text: string): string {
    const step = text.indexOf("## Step 1 — Assemble what to review");
    const label = text.indexOf("- **The change**", step);
    const match = /```bash\n([\s\S]*?)\n\s*```/.exec(text.slice(label));
    expect(step, "review Step 1 missing").toBeGreaterThanOrEqual(0);
    expect(label, "review change target missing").toBeGreaterThan(step);
    expect(match, "review diff Bash missing").not.toBeNull();
    return match![1]!.replaceAll("<base>", "main");
}

/**
 * 创建带分支差异和工作树文件的仓库夹具
 * @returns 夹具路径
 */
function fixture(): {root: string; home: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-review-diff-read-"));
    dirs.push(root);
    const home = join(root, "home");
    mkdirSync(home);
    /**
     * 执行夹具 Git 命令
     * @param args Git 参数
     */
    const git = (...args: string[]) => {
        const result = spawnSync(REAL_GIT, args, {cwd: root, encoding: "utf8", timeout: 10_000});
        expect(result.status, result.stderr).toBe(0);
    };
    git("init", "-b", "main");
    git("config", "user.name", "review fixture");
    git("config", "user.email", "review@fixture.test");
    writeFileSync(join(root, "source.ts"), "export const base = true;\n");
    git("add", "source.ts");
    git("commit", "-m", "seed");
    git("checkout", "-b", "feature");
    writeFileSync(join(root, "source.ts"), "export const branch = true;\n");
    git("add", "source.ts");
    git("commit", "-m", "branch change");
    writeFileSync(join(root, "worktree.ts"), "export const worktree = true;\n");
    return {root, home};
}

/**
 * 创建按指定阶段失败的 Git 命令桩
 * @param fx 夹具路径
 * @param mode 失败阶段
 * @returns 环境变量和调用记录路径
 */
function fakeGit(
    fx: {root: string; home: string},
    mode: "merge-base-fail" | "diff-fail",
): {env: Record<string, string>; trace: string} {
    expect(REAL_GIT.length, "real git path missing").toBeGreaterThan(0);
    expect(existsSync(REAL_GIT), `real git missing at ${REAL_GIT}`).toBe(true);
    const bin = join(fx.root, `fake-git-${mode}`);
    const trace = join(fx.root, `${mode}.trace`);
    mkdirSync(bin);
    writeFileSync(join(bin, "git"), `#!/bin/sh
printf '%s\\n' "$*" >> "$PARAX_GIT_TRACE"
if [ "$PARAX_GIT_MODE" = merge-base-fail ] && [ "$1" = merge-base ]; then exit 41; fi
if [ "$PARAX_GIT_MODE" = diff-fail ] && [ "$1" = diff ]; then exit 42; fi
exec "$PARAX_REAL_GIT" "$@"
`, {mode: 0o755});
    return {
        env: {
            PATH: `${bin}:${process.env.PATH ?? ""}`,
            PARAX_GIT_TRACE: trace,
            PARAX_GIT_MODE: mode,
            PARAX_REAL_GIT: REAL_GIT,
        },
        trace,
    };
}

/**
 * 在夹具仓库执行差异读取脚本
 * @param fx 夹具路径
 * @param block Bash 脚本
 * @param extraEnv 附加环境变量
 * @returns 子进程结果
 */
function runBlock(
    fx: {root: string; home: string},
    block: string,
    extraEnv: Record<string, string>,
): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", block], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: fx.home, ...extraEnv},
    });
    return {status: result.status, stdout: result.stdout, stderr: result.stderr};
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("review effective diff read failures", () => {
    test("template and generated skill use the same production diff block", () => {
        expect(reviewDiffBlock(readFileSync(GENERATED, "utf8")))
            .toBe(reviewDiffBlock(readFileSync(TEMPLATE, "utf8")));
    });

    test("an unresolved merge-base never falls back to the worktree against HEAD", () => {
        const fx = fixture();
        const failure = fakeGit(fx, "merge-base-fail");
        const result = runBlock(fx, reviewDiffBlock(readFileSync(TEMPLATE, "utf8")), failure.env);
        const trace = readFileSync(failure.trace, "utf8");

        expect(trace).toContain("merge-base origin/main HEAD");
        expect(trace).toContain("merge-base main HEAD");
        expect(trace).not.toContain("diff HEAD -p");
        expect(result.stdout).toContain("REVIEW_DIFF_UNRESOLVABLE");
        expect(result.stdout).not.toContain("reviewing worktree changes against HEAD only");
    });

    test("a failed production diff read is explicit rather than an empty review", () => {
        const fx = fixture();
        const failure = fakeGit(fx, "diff-fail");
        const result = runBlock(fx, reviewDiffBlock(readFileSync(TEMPLATE, "utf8")), failure.env);
        const trace = readFileSync(failure.trace, "utf8");

        expect(trace).toMatch(/diff [0-9a-f]{40} -p/);
        expect(result.stdout).toContain("REVIEW_DIFF_UNRESOLVABLE");
    });

    test("the unreadable-target outcome cannot become nothing-to-review or APPROVE", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const step = template.slice(template.indexOf("## Step 1 — Assemble what to review"));
        expect(step).toContain("Do NOT substitute `git diff HEAD`");
        expect(step).toContain("do not treat it as an empty diff or nothing to review");
        expect(step).toContain("must not APPROVE");
        expect(step).toContain("review-integrity");
    });
});
