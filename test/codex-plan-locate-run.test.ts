/**
 * @fileoverview codex 定位计划那段 bash —— 从产物现抽，造真 git 状态真跑。
 *
 * `/codex` **可以单独跑**：不是每次 codex 评审背后都有计划。所以这段的三条出口
 * 里有两条是**正当模式**，不是失败：
 *
 *  - detached HEAD → `NO_PLAN` → 静默跳过那一节
 *  - 本分支没有计划 → `NO_PLAN` → 同上（单独模式的常态）
 *  - 有计划 → 打印路径；一行就是它，2+ 行**不许自动选最新**，要问用户
 *
 * 最后那条是这段的关键防线：`ls -t` 把最新的排在第一行，而"最新"不等于"对的那份"。
 *
 * ## 一处实测确认的缺口（本文件写出来时发现，未修）
 *
 * glob 是 `*-${branch_safe}-plan-*.md`，而计划文件名是
 * `{USER}-{BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md`（`plan/sections/plan-writing.md:86,294`）。
 * 分支名后缀嵌套时会互吃：站在 `b` 上，glob 捞到 `a-b` 分支的计划，
 * 而且 `ls -t` 按时间排——`a-b` 那份若更新就排第一行。
 *
 * `plan` 技能对此有硬守卫（`plan/SKILL.md:628-638`：枚举所有分支算键，撞了就
 * `KEY_COLLISION` 退出），**读计划的 8 处一处都没有**。其中两处更严重：
 * `ship/sections/plan-completion.md:27` 与 `implement/SKILL.md:790` 用 `| head -1`
 * **自动取最新**，会静默选中别分支的计划。
 *
 * 前缀是用户名、长度不定，所以**没法靠收紧 glob 解决**（我第一版以为能靠锚定日期前缀
 * 修掉，那是把文件名格式记错了——日期在末尾）。正确修法是移植 plan 那套枚举守卫。
 *
 * 本文件只钉住现有防线（不许自动选最新），并把碰撞记为已确认事实。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 从产物现抽那段。抽不到就抛。 */
function extractLocateBash(): string {
    const lines = readFileSync(join(ROOT, "skills/codex/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((l) => l.startsWith("setopt +o nomatch") && l.includes("zsh compat"));
    if (start < 0) {
        throw new Error("codex/SKILL.md 里抽不到定位计划那段（setopt 那行不见了）");
    }
    const end = lines.findIndex((l, i) => i > start && l.trim() === "```");
    if (end < 0) {
        throw new Error("定位计划那段没有结束围栏");
    }
    return lines.slice(start, end).join("\n");
}

let home = "";
let repo = "";
let slug = "";

function git(args: string[]): string {
    const p = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        env: {...process.env, HOME: home, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
        stdout: "pipe",
        stderr: "pipe",
    });
    return new TextDecoder().decode(p.stdout).trim();
}

/** 跑那段，返回它打印的每一行（NO_PLAN 或计划路径）。 */
function runBlock(): string[] {
    const p = Bun.spawnSync(["bash", "-c", extractLocateBash()], {
        cwd: repo,
        env: {...process.env, HOME: home, CLAUDE_PLUGIN_ROOT: ROOT},
        stdout: "pipe",
        stderr: "pipe",
    });
    return new TextDecoder().decode(p.stdout).trim().split("\n").filter((l) => l !== "");
}

/** 让那段自己报它算出的 SLUG —— 造计划文件要用同一个值。 */
function probeSlug(): string {
    const p = Bun.spawnSync(["bash", "-c", `${extractLocateBash()}\necho "__SLUG=$SLUG"`], {
        cwd: repo,
        env: {...process.env, HOME: home, CLAUDE_PLUGIN_ROOT: ROOT},
        stdout: "pipe",
    });
    const out = new TextDecoder().decode(p.stdout);
    return /__SLUG=(.*)/.exec(out)?.[1]?.trim() ?? "";
}

/** 真实命名：{USER}-{BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md */
function writePlan(branchKey: string, stamp: string, user = "wujq"): string {
    const dir = join(home, ".parax", "projects", slug);
    mkdirSync(dir, {recursive: true});
    const name = `${user}-${branchKey}-plan-${stamp}.md`;
    writeFileSync(join(dir, name), "# plan\n");
    return name;
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-codexplan-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-codexplan-repo-"));
    git(["init", "-q", "-b", "main"]);
    git(["commit", "-q", "--allow-empty", "-m", "seed"]);
    slug = probeSlug();
});

afterEach(() => {
    for (const d of [home, repo]) {
        rmSync(d, {recursive: true, force: true});
    }
});

describe("单独跑 codex 是正当模式，不是失败", () => {
    test("本分支没有计划 → NO_PLAN（单独模式的常态）", () => {
        // /codex 可以脱离流水线单独调用。这条路必须干净地报 NO_PLAN，
        // 让散文那句"静默跳过这一节"生效，而不是报错或输出空串。
        expect(runBlock()).toEqual(["NO_PLAN"]);
    });

    test("detached HEAD → NO_PLAN，不是空输出也不是崩", () => {
        const sha = git(["rev-parse", "HEAD"]);
        git(["checkout", "-q", sha]);
        expect(git(["branch", "--show-current"]), "没进 detached 状态").toBe("");
        expect(runBlock()).toEqual(["NO_PLAN"]);
    });

    test("散文写明了 NO_PLAN 要静默跳过、不是每次都该有计划", () => {
        const text = readFileSync(join(ROOT, "skills/codex/SKILL.md"), "utf8");
        expect(text).toMatch(/skip this section\s*silently/);
        expect(text).toMatch(/not every codex run has a plan behind it/);
    });
});

describe("有计划时打印路径", () => {
    test("一份计划 → 就打印它", () => {
        const name = writePlan("main", "20260130-100000");
        const out = runBlock();
        expect(out.length).toBe(1);
        expect(basename(out[0]!)).toBe(name);
    });

    test("两份 → 两行都打出来，让上层去问，不在这里挑", () => {
        writePlan("main", "20260130-100000");
        const newer = writePlan("main", "20260130-110000");
        const out = runBlock();
        expect(out.length, "只打了一行 —— 那就等于替用户挑了").toBe(2);
        // ls -t 把最新的排前面。这不代表它是对的那份 —— 所以散文禁止自动选。
        expect(basename(out[0]!)).toBe(newer);
    });

    test("散文明确禁止自动选最新的", () => {
        // 这是这段唯一的防线：ls -t 的第一行是"最新"，不是"对的"。
        const text = readFileSync(join(ROOT, "skills/codex/SKILL.md"), "utf8");
        expect(text).toMatch(/2\+ lines → do NOT auto-pick the newest/);
        expect(text).toMatch(/AskUserQuestion which plan this codex run\s*belongs to/);
    });

    test("这次运行已经认过某份计划时，用同一份、不再问", () => {
        // 连续追问不该每次都问一遍计划归属。
        const text = readFileSync(join(ROOT, "skills/codex/SKILL.md"), "utf8");
        expect(text).toMatch(/already\s*worked against a specific plan.*use that same file — skip\s*the question/s);
    });
});

describe("块内自算，不靠上一个块传值", () => {
    test("SLUG 在块内算过", () => {
        expect(extractLocateBash()).toMatch(/SLUG=\$\(bun \$\{CLAUDE_PLUGIN_ROOT\}\/bin\/parax-slug\.ts/);
    });

    test("分支名也是块内自取", () => {
        expect(extractLocateBash()).toMatch(/branch=\$\(git branch --show-current\)/);
    });

    test("带 zsh 的 nomatch 兜底（glob 空时不许中止整块）", () => {
        // zsh 下未匹配的 glob 默认会让命令失败。没这行，没有计划时整块直接挂掉，
        // 而不是走到 NO_PLAN。
        expect(extractLocateBash()).toMatch(/setopt \+o nomatch/);
    });
});

describe("已确认的碰撞：后缀嵌套的分支会互吃（本段无守卫）", () => {
    test("站在 b 上，glob 捞到了 a-b 分支的计划", () => {
        // 这条断言记录的是**当前行为**，不是期望行为。
        // 计划文件名前缀是用户名、长度不定，所以收紧 glob 解决不了；
        // 正确修法是移植 plan/SKILL.md:628-638 那套枚举分支的碰撞守卫。
        // 这里钉住它，是为了修好之后这条会红 —— 提醒把它改成"不该捞到"。
        git(["checkout", "-q", "-b", "b"]);
        const mine = writePlan("b", "20260130-100000");
        const sibling = writePlan("a-b", "20260130-110000");
        const names = runBlock().map((p) => basename(p));
        expect(names, "自己的那份没捞到").toContain(mine);
        expect(
            names,
            "碰撞已被修好 —— 请把这条断言改成 not.toContain，并更新文件头的说明",
        ).toContain(sibling);
        // 更糟的是 ls -t 把别分支那份排在第一行（它更新）。
        expect(names[0]).toBe(sibling);
    });

    test("plan 建档时有碰撞守卫，读计划的这一处没有", () => {
        const planText = readFileSync(join(ROOT, "skills/plan/SKILL.md"), "utf8");
        // 两个串在 plan/SKILL.md:628-638 之间隔着约 10 行,窗口写小了会假红。
        expect(planText, "plan 的碰撞守卫说明不见了").toMatch(/Collision guard: when two branches produce the same key/);
        expect(planText, "plan 的碰撞硬停不见了").toMatch(/KEY_COLLISION/);
        expect(extractLocateBash(), "codex 这段已经加了守卫 —— 更新本组说明").not.toContain("KEY_COLLISION");
    });
});
