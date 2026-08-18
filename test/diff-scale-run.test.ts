/**
 * @fileoverview 算改动规模那段 bash —— 从产物现抽，造真 git 状态真跑。
 *
 * `review` 与 `ship` 都靠这段算出 `baseState` 与 `diffLines`，再决定检查范围：
 *
 *  - `unresolvable` → 基线解析失败，按大改动处理
 *  - `no-diff` → 分支和工作树都没有改动，不派检查
 *  - `worktree-only` → 没有分支提交，但有未提交改动，照常评审
 *  - `resolved` → 有分支提交，评审从基线到当前工作树的完整差异
 *
 * 这一份从生成产物抽出命令，在真实临时 Git 仓库里验证四种状态。
 *
 * 还有一条只有真跑才验得了的：注释说"先把 diff 落到变量再数行，直接管进 `wc -l`
 * 会吞掉 git diff 的失败、报 0 行 —— 于是'命令失败'被当成'改动很小'"。
 * 那是数据流，不是措辞。
 *
 * `<base>` 是占位符（运行时由代理代入真分支名），所以抽出来后要自己替换。
 * 隔离：每个用例造自己的临时 git 仓库，不碰任何真仓库。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 从产物现抽那段，并把 `<base>` 占位符换成给定分支名。
 * 抽不到就抛 —— 结构变了要当场知道，不许静默跳过。
 */
function extractDiffScaleBash(base: string): string {
    const lines = readFileSync(join(ROOT, "skills/review/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((l) => l.startsWith("DIFF_BASE=$(git merge-base origin/<base>"));
    if (start < 0) {
        throw new Error("review/SKILL.md 里抽不到算改动规模那段（DIFF_BASE= 那行不见了）");
    }
    const end = lines.findIndex((l, i) => i > start && l.startsWith('echo "baseState:'));
    if (end < 0) {
        throw new Error("算改动规模那段没有收尾的 echo");
    }
    return lines.slice(start, end + 1).join("\n").replaceAll("<base>", base);
}

let repo = UNINITIALIZED_DIR;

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

/** 跑那段，返回它自己算出的两个值。 */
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
        throw new Error(`那段没输出 baseState 行。实际输出:\n${out.slice(0, 400)}`);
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

describe("四态各自算得出来", () => {
    test("基线解析不出来 → unresolvable（那个 0 是假的）", () => {
        // 仓库里没有 nonexistent 这个分支,也没有 origin。
        const {state, lines} = runBlock("nonexistent-branch");
        expect(state).toBe("unresolvable");
        expect(lines, "unresolvable 时 diffLines 是占位的 0,不是真行数").toBe(0);
    });

    test("分支和工作树都没有改动 → no-diff", () => {
        const {state, lines} = runBlock("main");
        expect(state).toBe("no-diff");
        expect(lines).toBe(0);
    });

    test("只有已跟踪的工作树改动 → worktree-only", () => {
        writeFileSync(join(repo, "seed.txt"), "changed\n");
        const {state, lines} = runBlock("main");
        expect(state).toBe("worktree-only");
        expect(lines).toBeGreaterThan(0);
    });

    test("只有未跟踪文件 → worktree-only，且新文件行数计入规模", () => {
        writeFileSync(join(repo, "new.ts"), "one\ntwo\nthree\n");
        const {state, lines} = runBlock("main");
        expect(state).toBe("worktree-only");
        expect(lines).toBe(3);
    });

    test("有分支改动 → resolved,且行数是真数出来的", () => {
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "a.txt"), Array.from({length: 12}, (_, i) => `line ${i}`).join("\n") + "\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", "add 12 lines"]);
        const {state, lines} = runBlock("main");
        expect(state).toBe("resolved");
        expect(lines, "12 行新增应当数出 12").toBe(12);
    });
});

describe("unresolvable 与 no-diff 必须分得开", () => {
    test("两态的 diffLines 都是 0，但只有 no-diff 可以跳过检查", () => {
        const unresolvable = runBlock("nonexistent-branch");
        const noDiff = runBlock("main");
        expect(unresolvable.lines).toBe(noDiff.lines);
        expect(unresolvable.state).not.toBe(noDiff.state);
        expect(unresolvable.state).toBe("unresolvable");
        expect(noDiff.state).toBe("no-diff");
    });
});

describe("行数只数真改动行，不数 diff 头", () => {
    test("+++/--- 文件头不计入", () => {
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "b.txt"), "one\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", "one line"]);
        // 一行新增。若把 `+++ b/b.txt` 也数进去就会是 2。
        expect(runBlock("main").lines).toBe(1);
    });

    test("删除行也算改动", () => {
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "seed.txt"), "");
        git(["add", "."]);
        git(["commit", "-q", "-m", "empty it"]);
        expect(runBlock("main").lines).toBeGreaterThan(0);
    });

    test("跨多个文件累加", () => {
        git(["checkout", "-q", "-b", "feature"]);
        for (const f of ["x.txt", "y.txt", "z.txt"]) {
            writeFileSync(join(repo, f), "a\nb\n");
        }
        git(["add", "."]);
        git(["commit", "-q", "-m", "three files"]);
        expect(runBlock("main").lines).toBe(6);
    });
});

describe("50 行与 200 行两道阈值都要能落在正确一侧", () => {
    /** 造一个恰好 n 行新增的分支。 */
    function branchWithLines(n: number): number {
        git(["checkout", "-q", "-b", `f${n}`]);
        writeFileSync(join(repo, "big.txt"), Array.from({length: n}, (_, i) => `l${i}`).join("\n") + "\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", `${n} lines`]);
        return runBlock("main").lines;
    }

    test("49 行落在小改动那侧（清单会跳过）", () => {
        expect(branchWithLines(49)).toBeLessThan(50);
    });

    test("51 行落在派清单那侧", () => {
        expect(branchWithLines(51)).toBeGreaterThanOrEqual(50);
    });

    test("199 行不触发结构化评审，201 行触发", () => {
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

describe("先落变量再数行（注释说的那条数据流）", () => {
    test("散文里就是先赋值、再单独数,不是直接管进 wc -l", () => {
        // 直接 `git diff … | wc -l` 会把 git diff 的失败吞掉、报 0 行 ——
        // 于是"命令失败"被当成"改动很小",整轮清单审查被跳过。
        const blk = extractDiffScaleBash("main");
        expect(blk).toMatch(/_diff=\$\(git diff "\$DIFF_BASE"\)/);
        expect(blk).toMatch(/if \[ \$\? -ne 0 \]; then/);
        expect(blk, "把 diff 直接管进 wc -l 了").not.toMatch(/git diff[^\n]*\|\s*wc -l/);
    });

    test("git diff 失败时落到 unresolvable,不是 resolved+0 行", () => {
        // 要验的是 `if [ $? -ne 0 ]` 那道,所以必须造出「merge-base 成功、git diff 失败」
        // 的状态。第一版删了 .git/objects —— 那让整个仓库都认不出来,merge-base 也失败,
        // 于是走的是前面 `-z "$DIFF_BASE"` 那条,这道 $? 检查一次都没被碰到。
        // 测试照绿而什么都没证明(与 -1 < 任何正数 同一类病)。
        // 换成 diff.external 指向不存在的命令:merge-base 照常算,git diff 退出码 128。
        git(["checkout", "-q", "-b", "feature"]);
        writeFileSync(join(repo, "c.txt"), "x\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", "c"]);
        expect(runBlock("main").state, "先确认正常状态是 resolved").toBe("resolved");

        git(["config", "diff.external", "/nonexistent/differ"]);
        // 确认这一步真的只弄坏了 git diff:merge-base 仍要算得出来。
        expect(git(["merge-base", "main", "HEAD"]).length, "merge-base 也坏了,那就走错分支了").toBeGreaterThan(0);

        const {state, lines} = runBlock("main");
        expect(
            state,
            "git diff 失败被当成了 resolved —— 那会让 0 行读成'改动很小'并跳过整轮检查",
        ).toBe("unresolvable");
        expect(lines).toBe(0);
    });
});

describe("ship 用的是同一段（一处写、两处用）", () => {
    test("ship 的产物里有逐字相同的那段", () => {
        const reviewBlk = extractDiffScaleBash("<base>");
        const shipText = readFileSync(join(ROOT, "skills/ship/sections/pre-merge-review.md"), "utf8");
        // 两处不同的话,review 判 resolved 而 ship 判 unresolvable 这种事会悄悄发生。
        expect(shipText, "ship 那份与 review 的不一致").toContain(
            reviewBlk.split("\n").slice(0, 6).join("\n"),
        );
    });
});
