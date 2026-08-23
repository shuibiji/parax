/**
 * @fileoverview autoplan 汇总任务清单那段 bash —— 从产物现抽，喂真数据真跑。
 *
 * 那 53 行（`skills/autoplan/SKILL.md` 的 Implementation Tasks 汇总块）把各评审阶段
 * 落下的 `tasks-*.jsonl` 合成一段 markdown，然后决定要不要覆写 plan.md 的
 * `## Implementation Tasks`。它的每一层都是"防止一条坏数据毁掉整段"：
 *
 *  - `jq -Rc 'fromjson? // empty'` —— 挑出能解析的行。**注意**：实测 `?` 在这个管道形状下
 *    不承重 —— 去掉它，好记录照样输出（只是 jq 退出码变 5），而它套在 `$(...)` 里，
 *    调用方不看退出码。生成器注释说它 "salvages the valid lines of a damaged file"，
 *    把作用说大了。真正救回好记录的是 jq 逐行处理 + `2>/dev/null`，不是那个 `?`。
 *  - `map(select(type=="object"))` —— 丢掉散落的 JSON 标量
 *  - `files_of` —— 容忍写错类型的 files 字段
 *  - 只取本分支的记录 —— 任务文件在**项目级**，别的分支的清单绝不许混进来
 *  - 只取最近 5 个提交窗口内的 —— 丢掉过期独立运行留下的
 *  - 每个 phase 只取最新 run_id —— 重跑覆盖旧的，旧文件变惰性而不被删
 *  - 字段缺失 → 输出 MALFORMED 说明并**拒绝覆写**
 *  - 覆写守卫：只有首行是 `- [ ]` 才覆写；任何降级说明都保留原有内容
 *
 * 最后那条是整块的兜底：`## Implementation Tasks` 是 plan-eng-review Step 5.3 写的，
 * 是最可信的内容。autoplan 在这里没有更好的信息，所以**任何异常都往"保住数据"倒**。
 *
 * 比字符串永远验不出这些 —— 那 53 行的 jq 语法完全正确，错的是数据流。
 * 所以这一份从产物现抽（抽不到就抛），喂真的 git 仓库与真的 jsonl 文件跑。
 *
 * 观测方式：块本身只设 `$AGG` / `$OVERWRITE` 不打印，测试在抽出的块尾部追加两行
 * echo。追加的是观测、不是改行为 —— 断言全部针对块自己算出来的值。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const PLAN_BASE = "selected-plan.md";

/** 从产物里现抽那一段。抽不到就抛 —— 不许静默跳过。 */
function extractAggregationBash(): string {
    const lines = readFileSync(join(ROOT, "skills/autoplan/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((l) => l.startsWith("BRANCH_KEY=$(bun"));
    if (start < 0) {
        throw new Error("autoplan/SKILL.md 里抽不到任务汇总 bash 块（BRANCH_KEY= 那行不见了）");
    }
    const end = lines.findIndex((l, i) => i > start && l.trim() === "```");
    if (end < 0) {
        throw new Error("任务汇总 bash 块没有结束围栏");
    }
    return lines.slice(start, end).join("\n");
}

const OBSERVE = '\necho "___OVERWRITE=$OVERWRITE"\necho "___AGG<<<"\nprintf %s "$AGG"\necho\necho "___>>>"\n';

let home = "";
let repo = UNINITIALIZED_DIR;
let slug = "";
let branchKey = "";
let head = "";

function sh(args: string[], cwd: string): string {
    const p = Bun.spawnSync(args, {
        cwd,
        env: {...process.env, HOME: home, PARAX_ROOT: ROOT,
            GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
        stdout: "pipe",
        stderr: "pipe",
    });
    return new TextDecoder().decode(p.stdout).trim();
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-agg-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-agg-repo-"));
    sh(["git", "init", "-q"], repo);
    for (let i = 1; i <= 7; i++) {
        sh(["git", "commit", "-q", "--allow-empty", "-m", `c${i}`], repo);
    }
    head = sh(["git", "rev-parse", "HEAD"], repo);
    slug = sh(["bun", join(ROOT, "bin/parax-slug.ts")], repo);
    branchKey = sh(["bun", join(ROOT, "bin/parax-slug.ts"), "branch",
        sh(["git", "branch", "--show-current"], repo)], repo);
    mkdirSync(join(home, ".parax", "projects", slug), {recursive: true});
    writeFileSync(join(home, PLAN_BASE), "# Selected plan\n");
});

afterEach(() => {
    for (const d of [home, repo]) {
        rmSync(d, {recursive: true, force: true});
    }
});

/** 写一份任务文件。行内容直接给字符串，方便塞坏行。 */
function writeTasks(name: string, lines: string[]): void {
    writeFileSync(join(home, ".parax", "projects", slug, `tasks-${name}.jsonl`), `${lines.join("\n")}\n`);
}

/** A task record from one completed review run. */
function rec(over: Record<string, unknown> = {}): string {
    return JSON.stringify({
        kind: "task", branch: branchKey, commit: head, plan: PLAN_BASE, phase: "eng", run_id: 1,
        source_id: "T1", component: "api", title: "do it", priority: "P1",
        files: ["a.ts"], verify: "bun test", source_finding: "F1",
        ...over,
    });
}

/** Add one phase-complete record for every phase/run represented by the tasks. */
function completed(...records: string[]): string[] {
    const groups = new Map<string, {record: Record<string, unknown>; taskCount: number}>();
    for (const line of records) {
        const record = JSON.parse(line) as Record<string, unknown>;
        const key = JSON.stringify([
            record.plan, record.branch, record.commit, record.phase, record.run_id,
        ]);
        const group = groups.get(key) ?? {record, taskCount: 0};
        group.taskCount++;
        groups.set(key, group);
    }
    const metadata = [...groups.values()].map(({record, taskCount}) => JSON.stringify({
        kind: "phase-complete",
        branch: record.branch,
        commit: record.commit,
        plan: record.plan,
        phase: record.phase,
        run_id: record.run_id,
        task_count: taskCount,
    }));
    return [...metadata, ...records];
}

/** 跑那段 bash，返回它自己算出的 AGG 与 OVERWRITE。 */
function runBlock(opts: {hideJq?: boolean} = {}): {agg: string; overwrite: string} {
    const env: Record<string, string> = {
        ...process.env as Record<string, string>,
        HOME: home,
        PARAX_ROOT: ROOT,
        PLAN_FILE: join(home, PLAN_BASE),
    };
    if (opts.hideJq === true) {
        // 造一个只含这块真正需要的命令的目录,**不含 jq**,然后把 PATH 换成只有它。
        // 从 PATH 里过滤含 "jq" 的目录不管用 —— jq 通常就躺在 /usr/bin 里。
        const shim = mkdtempSync(join(tmpdir(), "parax-agg-nojq-"));
        for (const cmd of ["bun", "git", "tr", "sed", "find", "sort", "head", "cat", "printf", "env", "dirname", "basename", "uname"]) {
            const which = Bun.spawnSync(["bash", "-c", `command -v ${cmd} || true`], {stdout: "pipe"});
            const real = new TextDecoder().decode(which.stdout).trim();
            if (real !== "") {
                Bun.spawnSync(["ln", "-sf", real, join(shim, cmd)]);
            }
        }
        env["PATH"] = shim;
    }
    // bash 用绝对路径调 —— 屏蔽 jq 时 PATH 只剩 shim,靠 PATH 找 bash 会直接失败,
    // 块压根跑不起来,于是"输出里没有 jq 提示"变成假失败(我第一版就这么错的)。
    // PATH 只管块自己 `command -v jq` 那一步的查找。
    const bashPath = new TextDecoder()
        .decode(Bun.spawnSync(["bash", "-c", "command -v bash"], {stdout: "pipe"}).stdout)
        .trim() || "/bin/bash";
    const p = Bun.spawnSync([bashPath, "-c", extractAggregationBash() + OBSERVE], {
        cwd: repo, env, stdout: "pipe", stderr: "pipe",
    });
    const out = new TextDecoder().decode(p.stdout);
    const ow = /___OVERWRITE=(\d*)/.exec(out)?.[1] ?? "";
    const agg = /___AGG<<<\n([\s\S]*?)\n___>>>/.exec(out)?.[1] ?? "";
    return {agg, overwrite: ow};
}

describe("正常路径：本分支、窗口内、字段齐全", () => {
    test("输出任务行,并允许覆写", () => {
        writeTasks("eng", completed(rec()));
        const {agg, overwrite} = runBlock();
        expect(agg).toContain("- [ ] **T1 (P1)** — api — do it");
        expect(agg).toContain("Files: a.ts");
        expect(agg).toContain("Verify: bun test");
        expect(overwrite).toBe("1");
    });

    test("按优先级排序:P1 在 P2 之前", () => {
        writeTasks("eng", completed(
            rec({source_id: "T2", priority: "P2", title: "later"}),
            rec({source_id: "T1", priority: "P1", title: "first"}),
        ));
        const {agg} = runBlock();
        expect(agg.indexOf("first")).toBeLessThan(agg.indexOf("later"));
    });
});

describe("一条坏数据不许毁掉整段", () => {
    test("非 JSON 的行被丢掉,好记录照样出来", () => {
        writeTasks("eng", ["这行不是 JSON", ...completed(rec()), "{ 半个对象"]);
        const {agg, overwrite} = runBlock();
        expect(agg, "坏行把整段带没了").toContain("- [ ] **T1 (P1)**");
        expect(overwrite).toBe("1");
    });

    test("散落的 JSON 标量被丢掉", () => {
        writeTasks("eng", ['"just a string"', "42", "null", ...completed(rec())]);
        expect(runBlock().agg).toContain("- [ ] **T1 (P1)**");
    });

    test("一条都读不出来时,不许说成「没有任务」", () => {
        // `fromjson? // empty` 逐行丢坏行是对的,但**全丢光**时结果与"这个分支
        // 压根没发过任务"一模一样。两者的下一步相反:
        //   真没发过 → 正常,去跑评审
        //   文件坏了 → 去看那个文件,数据可能已经丢了
        // 现在两种都说 "_No tasks emitted..._",用户被指到错的方向。
        writeTasks("eng", ["坏行一", "{ 半个", "也不是 JSON"]);
        const {agg, overwrite} = runBlock();
        expect(agg, "全坏与「没发过任务」说的是同一句话").toMatch(/CORRUPT/i);
        expect(agg, "没说清坏了几条").toMatch(/\b3\b/);
        // 仍然不许覆写:读不出来的时候更要保住 plan 里原有的内容。
        expect(overwrite, "读不出来还去覆写").toBe("0");
    });

    test("files 写成字符串而非数组也能出来", () => {
        writeTasks("eng", completed(rec({files: "single.ts"})));
        expect(runBlock().agg).toContain("Files: single.ts");
    });

    test("标题里带换行不会撑破 markdown 列表", () => {
        writeTasks("eng", completed(rec({title: "line1\nline2"})));
        const {agg} = runBlock();
        expect(agg).toContain("line1 line2");
        expect(agg.split("\n").filter((l) => l.startsWith("- [ ]")).length).toBe(1);
    });
});

describe("范围筛选：别的分支、过期提交都不许混进来", () => {
    test("别的分支的记录被滤掉（任务文件在项目级,不是分支级）", () => {
        writeTasks("eng", completed(rec({branch: "some-other-branch", title: "foreign task"})));
        const {agg, overwrite} = runBlock();
        expect(agg, "别的分支的任务混进来了").not.toContain("foreign task");
        expect(agg).toContain("_No tasks emitted");
        expect(overwrite, "没有真任务时不许覆写").toBe("0");
    });

    test("提交窗口之外的记录被滤掉（只看最近 5 个提交）", () => {
        const old = sh(["git", "rev-parse", "HEAD~6"], repo);
        writeTasks("eng", completed(rec({commit: old, title: "stale task"})));
        const {agg, overwrite} = runBlock();
        expect(agg, "过期运行留下的任务混进来了").not.toContain("stale task");
        expect(overwrite).toBe("0");
    });

    test("窗口内的边界提交（HEAD~4）算在内", () => {
        const edge = sh(["git", "rev-parse", "HEAD~4"], repo);
        writeTasks("eng", completed(rec({commit: edge, title: "edge task"})));
        expect(runBlock().agg).toContain("edge task");
    });
});

describe("重跑覆盖旧的：每个阶段只取最新 run_id", () => {
    test("同一阶段两次运行,只留 run_id 大的那次", () => {
        writeTasks("eng", [
            ...completed(rec({run_id: 1, source_id: "OLD", title: "old task"})),
            ...completed(rec({run_id: 2, source_id: "NEW", title: "new task"})),
        ]);
        const {agg} = runBlock();
        expect(agg).toContain("new task");
        expect(agg, "旧运行的任务没被顶掉").not.toContain("old task");
    });

    test("不同阶段各自取自己的最新,互不影响", () => {
        writeTasks("eng", [
            ...completed(rec({phase: "eng", run_id: 3, source_id: "ENG3", title: "latest engineering task"})),
            ...completed(rec({phase: "eng", run_id: 1, source_id: "ENG1", title: "old engineering task"})),
        ]);
        writeTasks("premise", completed(
            rec({phase: "premise", run_id: 1, source_id: "PREMISE1", title: "premise task"}),
        ));
        const {agg} = runBlock();
        expect(agg).toContain("latest engineering task");
        expect(agg).toContain("premise task");
        expect(agg).not.toContain("old engineering task");
    });
});

describe("字段缺失：报 MALFORMED 并拒绝覆写", () => {
    for (const field of ["source_id", "component", "title", "priority"]) {
        test(`缺 ${field} → 拒绝覆写`, () => {
            writeTasks("eng", completed(rec({[field]: ""})));
            const {agg, overwrite} = runBlock();
            expect(agg, `缺 ${field} 没被认出来`).toContain("MALFORMED");
            expect(agg).toContain("refusing to overwrite");
            expect(overwrite, `缺 ${field} 时竟然允许覆写`).toBe("0");
        });
    }

    test("字段是纯空白也算缺", () => {
        writeTasks("eng", completed(rec({title: "   \t "})));
        expect(runBlock().agg).toContain("MALFORMED");
    });

    test("一条坏记录就拒绝整段覆写,不是只丢那一条", () => {
        // 宁可保住 plan-eng-review 写的原文,也不写一段缺项的清单。
        writeTasks("eng", completed(
            rec({source_id: "GOOD", title: "good task"}),
            rec({source_id: "", title: "malformed task"}),
        ));
        const {agg, overwrite} = runBlock();
        expect(agg).toContain("MALFORMED");
        expect(overwrite).toBe("0");
    });
});

describe("覆写守卫：任何降级说明都保住原有内容", () => {
    test("没有任务文件 → 说明 + 不覆写", () => {
        const {agg, overwrite} = runBlock();
        expect(agg).toContain("_No tasks emitted from any review phase._");
        expect(overwrite).toBe("0");
    });

    test("任务文件存在但一条都不匹配 → 说明 + 不覆写", () => {
        writeTasks("eng", completed(rec({branch: "nope"})));
        expect(runBlock().overwrite).toBe("0");
    });

    test("凡是 `_..._` 形态的说明,一律不覆写", () => {
        // 守卫判据是"首行必须是 - [ ]"。任何说明文本都落到 OVERWRITE=0,
        // 包括将来新增的降级说明 —— 这是往"保住数据"倒的兜底。
        writeTasks("eng", ["全是坏行", "也不是 JSON"]);
        const {agg, overwrite} = runBlock();
        expect(agg.startsWith("_") || agg.includes("_No tasks")).toBe(true);
        expect(overwrite).toBe("0");
    });
});

describe("SLUG 必须在块内重算（散文注释明说不许简化掉）", () => {
    test("块里自己算 SLUG,不靠开场白传进来", () => {
        const blk = extractAggregationBash();
        expect(blk).toMatch(/SLUG=\$\(bun \$\{PARAX_ROOT\}\/bin\/parax-slug\.ts/);
        expect(blk).toMatch(/shell state does not persist across Bash calls/);
    });

    test("BRANCH_KEY 也是块内自己算", () => {
        expect(extractAggregationBash()).toMatch(/BRANCH_KEY=\$\(bun .*parax-slug\.ts branch/);
    });

describe("jq 不在时降级,不崩也不覆写", () => {
    test("给出安装提示,并拒绝覆写", () => {
        // 整块的合成全靠 jq。它不在时若不显式降级,AGG 会是空串,
        // 而空串落到覆写守卫的 * 分支 —— 数据保住了,但用户不知道为什么没更新。
        writeTasks("eng", completed(rec()));
        const {agg, overwrite} = runBlock({hideJq: true});
        expect(agg, "jq 缺失没给出提示").toContain("jq not installed");
        expect(agg).toContain("Skipping");
        expect(overwrite, "jq 缺失时竟然允许覆写").toBe("0");
    });
});
});
