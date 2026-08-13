/**
 * @fileoverview plan 建档时的分支键碰撞守卫 —— 从产物现抽，造真分支真跑。
 *
 * 这是全项目**唯一**一道碰撞硬停（`skills/plan/SKILL.md` 的 Collision guard），
 * 上游一处都没有。它保护的是同一件事：`*-${key}-plan-*.md` 分不出
 * `{user}-{a-b}` 和 `{user-a}-{b}`，所以两个分支的键一旦相等或后缀嵌套，
 * 建出来的计划就会互相被认领。
 *
 * 它的位置很关键：**先硬停、再 glob**。所以它后面那行裸 glob 是安全的 ——
 * 能走到那行，就说明键已经唯一。读端的 8 处没有这道，所以才需要
 * `bin/parax-plan-locate.ts`（见 `test/plan-locate.test.ts`）。
 *
 * 只有真跑才验得了：判据是三条 shell 参数展开
 * （`$k` = `$branch_safe`、`${k%-$branch_safe}` != `$k`、`${branch_safe%-$k}` != `$branch_safe`），
 * 比字符串只能证明"这三行还在"，证明不了它们**判得对**。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/** 从产物现抽，并把 `<slug>` 占位符换成临时目录。抽不到就抛。 */
function extractGuardBash(slugDir: string): string {
    const lines = readFileSync(join(ROOT, "skills/plan/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((l) => l.startsWith("setopt +o nomatch") && l.includes("unmatched glob"));
    if (start < 0) {
        throw new Error("plan/SKILL.md 里抽不到碰撞守卫那段（setopt 那行不见了）");
    }
    const end = lines.findIndex((l, i) => i > start && l.trim() === "```");
    if (end < 0) {
        throw new Error("碰撞守卫那段没有结束围栏");
    }
    return lines.slice(start, end).join("\n")
        .replace("~/.parax/projects/<slug>", slugDir);
}

let repo = UNINITIALIZED_DIR;
let planDir = "";

function git(args: string[]): string {
    const p = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        env: {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
        stdout: "pipe", stderr: "pipe",
    });
    return new TextDecoder().decode(p.stdout).trim();
}

/** 跑那段，返回输出与退出码。 */
function runGuard(): {out: string; code: number} {
    const p = Bun.spawnSync(["bash", "-c", extractGuardBash(planDir)], {
        cwd: repo,
        env: {...process.env, PARAX_ROOT: ROOT},
        stdout: "pipe", stderr: "pipe",
    });
    return {out: new TextDecoder().decode(p.stdout).trim(), code: p.exitCode ?? -1};
}

beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "parax-collide-repo-"));
    planDir = mkdtempSync(join(tmpdir(), "parax-collide-plans-"));
    git(["init", "-q", "-b", "main"]);
    git(["commit", "-q", "--allow-empty", "-m", "seed"]);
});

afterEach(() => {
    for (const d of [repo, planDir]) {
        rmSync(d, {recursive: true, force: true});
    }
});

describe("不碰撞时放行", () => {
    test("只有一个分支 → 不报碰撞", () => {
        const {out, code} = runGuard();
        expect(out).not.toContain("KEY_COLLISION");
        expect(code, "没碰撞却退出非 0").toBe(0);
    });

    test("多个分支但键各不相干 → 放行", () => {
        git(["branch", "feature-auth"]);
        git(["branch", "hotfix"]);
        expect(runGuard().out).not.toContain("KEY_COLLISION");
    });

    test("键是前缀但不是后缀 → 不算碰撞", () => {
        // 站在 b 上、另有 b-c：文件 wujq-b-c-plan-… 只能被 b-c 解释
        // （b 要求出现 `-b-plan-`），所以这不是碰撞，不该拦。
        git(["checkout", "-q", "-b", "b"]);
        git(["branch", "b-c"]);
        const {out, code} = runGuard();
        expect(out, "把非碰撞判成了碰撞 —— 会平白拦住正常建档").not.toContain("KEY_COLLISION");
        expect(code).toBe(0);
    });
});

describe("真碰撞时硬停", () => {
    test("后缀嵌套（b 与 a-b）→ KEY_COLLISION 且退出非 0", () => {
        git(["checkout", "-q", "-b", "b"]);
        git(["branch", "a-b"]);
        const {out, code} = runGuard();
        expect(out, "b 与 a-b 的键会互吃,却没拦住").toContain("KEY_COLLISION");
        expect(out).toContain("a-b");
        expect(code, "报了碰撞却仍以 0 退出 —— 调用方看不出该停").not.toBe(0);
    });

    test("站在 a-b 上也拦（两个方向都要判）", () => {
        // 守卫有两条对称的后缀判断，只写一条会漏掉一个方向。
        git(["checkout", "-q", "-b", "a-b"]);
        git(["branch", "b"]);
        expect(runGuard().out).toContain("KEY_COLLISION");
    });

    test("清洗后同键（feature/x 与 feature-x）→ 拦住", () => {
        // parax-slug.ts branch 把非字母数字都换成连字符，两者清洗后完全相同。
        git(["checkout", "-q", "-b", "feature/x"]);
        git(["branch", "feature-x"]);
        const {out} = runGuard();
        expect(out, "斜杠与连字符清洗后同键,没拦住").toContain("KEY_COLLISION");
    });

    test("大小写不同也同键（Feature 与 feature）", () => {
        git(["checkout", "-q", "-b", "Feature"]);
        git(["branch", "feature-other"]);
        // Feature → feature；feature-other → feature-other。后缀不嵌套 → 不碰撞。
        expect(runGuard().out).not.toContain("KEY_COLLISION");
        git(["branch", "feature"]);
        // 现在 Feature 与 feature 清洗后同键 → 必须拦。
        expect(runGuard().out).toContain("KEY_COLLISION");
    });

    test("碰撞信息里列出撞上的分支，不是只说「撞了」", () => {
        // 只说撞了,用户不知道去改哪个分支名。
        git(["checkout", "-q", "-b", "b"]);
        git(["branch", "a-b"]);
        git(["branch", "x-b"]);
        const {out} = runGuard();
        expect(out).toContain("a-b");
        expect(out).toContain("x-b");
    });
});

describe("先硬停、再 glob —— 顺序不能反", () => {
    test("守卫排在 glob 之前", () => {
        // 反过来的话,碰撞时已经把别分支的计划取走了,再停也晚了。
        const blk = extractGuardBash("/tmp/x");
        const guardAt = blk.indexOf("KEY_COLLISION");
        const globAt = blk.indexOf("-plan-*.md");
        expect(guardAt, "找不到碰撞守卫").toBeGreaterThan(-1);
        expect(globAt, "找不到 glob").toBeGreaterThan(-1);
        expect(guardAt, "glob 排到了守卫前面").toBeLessThan(globAt);
    });

    test("碰撞时根本不会走到 glob 那行（exit 1 截断）", () => {
        git(["checkout", "-q", "-b", "b"]);
        git(["branch", "a-b"]);
        // 造一份计划：若 glob 仍被执行，输出里会出现它的路径。
        Bun.spawnSync(["touch", join(planDir, "wujq-b-plan-20260130-100000.md")]);
        const {out} = runGuard();
        expect(out).toContain("KEY_COLLISION");
        expect(out, "碰撞后仍然把计划路径打了出来 —— exit 1 没截住").not.toContain("-plan-20260130");
    });

    test("不碰撞时 glob 正常取到最新那份", () => {
        Bun.spawnSync(["touch", join(planDir, "wujq-main-plan-20260101-000000.md")]);
        Bun.spawnSync(["touch", join(planDir, "wujq-main-plan-20260130-000000.md")]);
        const {out} = runGuard();
        expect(out).toContain("wujq-main-plan-20260130-000000.md");
    });
});

describe("散文给了可执行的出路", () => {
    test("KEY_COLLISION 后告诉用户怎么改", () => {
        // 只打一个错误码,用户不知道下一步做什么。
        const text = readFileSync(join(ROOT, "skills/plan/SKILL.md"), "utf8");
        expect(text).toMatch(/rename one \(`git branch -m <old> <new>`\)/);
        expect(text).toMatch(/so each requirement keys apart, then re-run/);
    });
});
