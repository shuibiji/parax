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
 * 提取并填充评审产物的规模计算脚本
 * @param base 基准分支
 * @returns 可执行脚本
 */
function extractDiffScaleBash(base: string): string {
    const lines = readFileSync(join(ROOT, "skills/review/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((l) => l.startsWith("DIFF_BASE=$(git merge-base origin/<base>"));
    if (start < 0) {
        throw new Error("Cannot extract DIFF_BASE block from review/SKILL.md");
    }
    const end = lines.findIndex((l, i) => i > start && l.startsWith('echo "baseState:'));
    if (end < 0) {
        throw new Error("Diff-scale block has no ending echo");
    }
    return lines.slice(start, end + 1).join("\n").replaceAll("<base>", base);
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
    return new TextDecoder().decode(p.stdout).trim();
}

/**
 * 运行规模计算脚本
 * @param base 基准分支
 * @returns 计算状态和行数
 */
function runBlock(base = "main"): {state: string; lines: number} {
    const p = Bun.spawnSync(["bash", "-c", extractDiffScaleBash(base)], {
        cwd: repo,
        env: {...process.env, PARAX_ROOT: ROOT},
        stdout: "pipe",
        stderr: "pipe",
    });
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
    git(["add", "."]);
    git(["commit", "-q", "-m", "seed"]);
});

afterEach(() => {
    rmSync(repo, {recursive: true, force: true});
});

describe("diff scale states", () => {
    test("returns unresolvable when the base cannot be resolved", () => {
        // 仓库里没有 nonexistent 这个分支,也没有 origin。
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
        expect(lines).toBeGreaterThan(0);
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
        git(["add", "."]);
        git(["commit", "-q", "-m", "add 12 lines"]);
        const {state, lines} = runBlock("main");
        expect(state).toBe("resolved");
        expect(lines, "A twelve-line addition should count as twelve").toBe(12);
    });
});

describe("unresolvable remains distinct from no-diff", () => {
    test("both report zero lines but only no-diff may skip checks", () => {
        const unresolvable = runBlock("nonexistent-branch");
        const noDiff = runBlock("main");
        expect(unresolvable.lines).toBe(noDiff.lines);
        expect(unresolvable.state).not.toBe(noDiff.state);
        expect(unresolvable.state).toBe("unresolvable");
        expect(noDiff.state).toBe("no-diff");
    });
});

describe("diff scale counts changed lines only", () => {
    test("excludes plus and minus file headers", () => {
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "b.txt"), "one\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", "one line"]);
        // 一行新增。若把 `+++ b/b.txt` 也数进去就会是 2。
        expect(runBlock("main").lines).toBe(1);
    });

    test("counts deleted lines", () => {
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "seed.txt"), "");
        git(["add", "."]);
        git(["commit", "-q", "-m", "empty it"]);
        expect(runBlock("main").lines).toBeGreaterThan(0);
    });

    test("sums changes across files", () => {
        git(["checkout", "-q", "-b", "feature"]);
        for (const f of ["x.txt", "y.txt", "z.txt"]) {
            writeFileSync(join(repo, f), "a\nb\n");
        }
        git(["add", "."]);
        git(["commit", "-q", "-m", "three files"]);
        expect(runBlock("main").lines).toBe(6);
    });
});

describe("fifty and two-hundred line thresholds", () => {
    /**
     * 创建恰好新增指定行数的分支
     * @param count 新增行数
     * @returns 计算得到的改动行数
     */
    function branchWithLines(count: number): number {
        git(["checkout", "-q", "-b", `f${count}`]);
        writeFileSync(join(repo, "big.txt"), Array.from({length: count}, (_, index) => `l${index}`).join("\n") + "\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", `${count} lines`]);
        return runBlock("main").lines;
    }

    test("places forty-nine lines below the small-diff threshold", () => {
        expect(branchWithLines(49)).toBeLessThan(50);
    });

    test("places fifty-one lines on the checklist side", () => {
        expect(branchWithLines(51)).toBeGreaterThanOrEqual(50);
    });

    test("keeps 199 below and 201 above structured review", () => {
        expect(branchWithLines(199)).toBeLessThan(200);
        rmSync(repo, {recursive: true, force: true});
        repo = mkdtempSync(join(tmpdir(), "parax-diffscale-"));
        git(["init", "-q", "-b", "main"]);
        writeFileSync(join(repo, "seed.txt"), "seed\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", "seed"]);
        expect(branchWithLines(201)).toBeGreaterThanOrEqual(200);
    });
});

describe("diff is captured before line counting", () => {
    test("assigns the diff before counting instead of piping directly to wc", () => {
        // 直接 `git diff … | wc -l` 会把 git diff 的失败吞掉、报 0 行 ——
        // 于是"命令失败"被当成"改动很小",整轮清单审查被跳过。
        const block = extractDiffScaleBash("main");
        expect(block).toMatch(/_diff=\$\(git diff "\$DIFF_BASE"\)/);
        expect(block).toMatch(/if \[ \$\? -ne 0 \]; then/);
        expect(block, "Diff is piped directly into wc -l")
            .not.toMatch(/git diff[^\n]*\|\s*wc -l/);
    });

    test("returns unresolvable when git diff fails instead of resolved with zero lines", () => {
        // 要验的是 `if [ $? -ne 0 ]` 那道,所以必须造出「merge-base 成功、git diff 失败」
        // 的状态。第一版删了 .git/objects —— 那让整个仓库都认不出来,merge-base 也失败,
        // 于是走的是前面 `-z "$DIFF_BASE"` 那条,这道 $? 检查一次都没被碰到。
        // 测试照绿而什么都没证明(与 -1 < 任何正数 同一类病)。
        // 换成 diff.external 指向不存在的命令:merge-base 照常算,git diff 退出码 128。
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "c.txt"), "x\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", "c"]);
        expect(runBlock("main").state, "Normal state must be resolved before mutation")
            .toBe("resolved");

        git(["config", "diff.external", "/nonexistent/differ"]);
        // 确认这一步真的只弄坏了 git diff:merge-base 仍要算得出来。
        expect(git(["merge-base", "main", "HEAD"]).length, "merge-base also failed")
            .toBeGreaterThan(0);

        const {state, lines} = runBlock("main");
        expect(
            state,
            "git diff failure was treated as resolved",
        ).toBe("unresolvable");
        expect(lines).toBe(0);
    });
});

describe("ship consumes the same generated block", () => {
    test("ship embeds the same scale calculation block", () => {
        const reviewBlk = extractDiffScaleBash("<base>");
        const shipText = readFileSync(join(ROOT, "skills/ship/sections/pre-merge-review.md"), "utf8");
        // 两处不同的话,review 判 resolved 而 ship 判 unresolvable 这种事会悄悄发生。
        expect(shipText, "Ship differs from Review scale calculation").toContain(
            reviewBlk.split("\n").slice(0, 6).join("\n"),
        );
    });
});
