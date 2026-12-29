/**
 * @fileoverview 验证评审产物中的 Git 改动规模计算脚本
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 提取评审产物的规模计算脚本
 * @returns 生成分段中的完整脚本
 */
function extractDiffScaleBash(): string {
    const section = readFileSync(join(ROOT, "skills/review/sections/quality-checks.md"), "utf8");
    const block = [...section.matchAll(/```bash\n([\s\S]*?)```/g)].find((match) => match[1]?.includes('echo "baseState:'));
    if (!block) {
        throw new Error("Missing checklist diff-scale block");
    }
    return block[1]!;
}

let repo = UNINITIALIZED_DIR;

/**
 * 运行隔离仓库中的 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(args: string[]): string {
    const p = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        env: {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(p.exitCode, p.stderr.toString()).toBe(0);
    return new TextDecoder().decode(p.stdout).trim();
}

/**
 * 运行规模计算脚本
 * @param base 基准分支
 * @param diffBase 调用方已取得的基准提交
 * @returns 计算状态和行数
 */
function runBlock(base = "main", diffBase?: string): {state: string; lines: number} {
    const {DIFF_BASE: _parentBase, ...env} = process.env;
    const p = Bun.spawnSync(["bash", "-c", extractDiffScaleBash()], {
        cwd: repo,
        env: {...env, PARAX_ROOT: ROOT, BASE_BRANCH: base, ...(diffBase === undefined ? {} : {DIFF_BASE: diffBase})},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(p.exitCode, p.stderr.toString()).toBe(0);
    const out = new TextDecoder().decode(p.stdout);
    const m = /baseState: (\S+) \| diffLines: (\d+)/.exec(out);
    if (!m) {
        throw new Error(`Diff-scale block omitted baseState output:\n${out.slice(0, 400)}`);
    }
    return {state: m[1]!, lines: Number(m[2]!)};
}

beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "parax-diffscale-"));
    git(["init", "-q", "-b", "main"]);
    writeFileSync(join(repo, "seed.txt"), "seed\n");
    git(["add", "seed.txt"]);
    git(["commit", "-q", "-m", "seed"]);
});

afterEach(() => {
    rmSync(repo, {recursive: true, force: true});
});

describe("diff scale states", () => {
    test("returns unresolvable when the base cannot be resolved", () => {
        const {state, lines} = runBlock("nonexistent-branch");
        expect(state).toBe("unresolvable");
        expect(lines, "unresolvable uses a placeholder zero rather than a measured count").toBe(0);
    });

    test("returns no-diff for an unchanged branch and worktree", () => {
        const {state, lines} = runBlock("main");
        expect(state).toBe("no-diff");
        expect(lines).toBe(0);
    });

    test("returns worktree-only for tracked worktree changes", () => {
        writeFileSync(join(repo, "seed.txt"), "changed\n");
        const {state, lines} = runBlock("main");
        expect(state).toBe("worktree-only");
        expect(lines).toBe(2);
    });

    test("counts untracked files in worktree-only scale", () => {
        writeFileSync(join(repo, "new.ts"), "one\ntwo\nthree\n");
        const {state, lines} = runBlock("main");
        expect(state).toBe("worktree-only");
        expect(lines).toBe(3);
    });

    test("returns resolved with the measured branch diff", () => {
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "a.txt"), Array.from({length: 12}, (_, i) => `line ${i}`).join("\n") + "\n");
        git(["add", "a.txt"]);
        git(["commit", "-q", "-m", "add 12 lines"]);
        const {state, lines} = runBlock("main");
        expect(state).toBe("resolved");
        expect(lines, "A twelve-line addition should count as twelve").toBe(12);
    });
});

describe("diff scale counts changed lines only", () => {
    test("excludes plus and minus file headers", () => {
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "b.txt"), "one\n");
        git(["add", "b.txt"]);
        git(["commit", "-q", "-m", "one line"]);
        expect(runBlock("main").lines).toBe(1);
    });

    test("counts deleted lines", () => {
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "seed.txt"), "");
        git(["add", "seed.txt"]);
        git(["commit", "-q", "-m", "empty it"]);
        expect(runBlock("main").lines).toBe(1);
    });

    test("sums changes across files", () => {
        git(["checkout", "-q", "-b", "feature"]);
        for (const f of ["x.txt", "y.txt", "z.txt"]) {
            writeFileSync(join(repo, f), "a\nb\n");
        }
        git(["add", "x.txt", "y.txt", "z.txt"]);
        git(["commit", "-q", "-m", "three files"]);
        expect(runBlock("main").lines).toBe(6);
    });
});

describe("diff scale command failure", () => {
    test("returns unresolvable when git diff fails instead of resolved with zero lines", () => {
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "c.txt"), "x\n");
        git(["add", "c.txt"]);
        git(["commit", "-q", "-m", "c"]);
        expect(runBlock("main").state, "The branch diff should resolve with the default base")
            .toBe("resolved");

        const {state, lines} = runBlock("main", "missing-commit");
        expect(
            state,
            "git diff failure was treated as resolved",
        ).toBe("unresolvable");
        expect(lines).toBe(0);
    });
});

describe("ship consumes the same generated block", () => {
    test("ship embeds the same scale calculation block", () => {
        const reviewBlk = extractDiffScaleBash();
        const shipText = readFileSync(join(ROOT, "skills/ship/sections/pre-merge-review.md"), "utf8");
        expect(shipText, "Ship differs from Review scale calculation").toContain(
            reviewBlk,
        );
    });
});
