/**
 * @fileoverview 定位计划的消歧逻辑：纯函数用合成输入，命令行起子进程真跑。
 *
 * 缺陷的实证在 `test/codex-plan-locate-run.test.ts` 的最后一组：
 * `*-${branch_safe}-plan-*.md` 会把兄弟分支的计划一起捞进来，站在 `b` 上捞到
 * `wujq-a-b-plan-….md`，`ls -t | head -1` 再把它取走 —— 静默拿到别人的计划。
 * 上游同一处实现同病且无守卫（8 处全 `head -1`）。
 *
 * 这份验的是那道读端守卫本身。分两层，照类型选方法：
 *  - `explainingKeys` / `locate` 是纯逻辑 → 合成输入，不碰盘
 *  - 命令行 → 起子进程、造真 git 仓库，验它认得出真实分支
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {explainingKeys, locate, repoBranchKeys} from "../bin/parax-plan-locate.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

describe("哪些分支键能解释这个文件名（纯逻辑）", () => {
    test("正常形态：用户名 + 分支键 + plan + 时间戳", () => {
        expect(explainingKeys("wujq-b-plan-20260130-100000.md", ["b"])).toEqual(["b"]);
    });

    test("嵌套键：a-b 的文件同时被 b 解释 —— 这就是那个缺陷", () => {
        // wujq-a-b-plan-… 既可读作 {用户 wujq}{分支 a-b}，也可读作 {用户 wujq-a}{分支 b}。
        const keys = explainingKeys("wujq-a-b-plan-20260130-110000.md", ["b", "a-b"]);
        expect(keys).toContain("b");
        expect(keys).toContain("a-b");
        expect(keys.length, "两解就是两解,不许悄悄挑一个").toBe(2);
    });

    test("不相干的键解释不了", () => {
        expect(explainingKeys("wujq-b-plan-20260130.md", ["main", "feature-x"])).toEqual([]);
    });

    test("没有用户名前缀的历史形态也认", () => {
        expect(explainingKeys("b-plan-20260130.md", ["b"])).toEqual(["b"]);
    });

    test("键是另一个键的前缀但不是后缀 → 不算解释", () => {
        // `b-c` 与 `b`：文件 wujq-b-c-plan-… 只能被 b-c 解释,
        // 因为 b 要求出现 `-b-plan-`,而这里是 `-b-c-plan-`。
        expect(explainingKeys("wujq-b-c-plan-1.md", ["b", "b-c"])).toEqual(["b-c"]);
    });
});

describe("分堆：确定是我的 / 需要人来定", () => {
    let dir = "";
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "parax-locate-"));
    });
    afterEach(() => {
        rmSync(dir, {recursive: true, force: true});
    });

    const plan = (name: string): void => writeFileSync(join(dir, name), "# plan\n");

    test("只有本分支能解释 → mine", () => {
        plan("wujq-b-plan-20260130-100000.md");
        const r = locate({dir, branchKey: "b", branchKeys: ["b", "main"]});
        expect(r.mine.map((p) => basename(p))).toEqual(["wujq-b-plan-20260130-100000.md"]);
        expect(r.ambiguous).toEqual([]);
    });

    test("兄弟分支也能解释 → ambiguous,且带上竞争者", () => {
        plan("wujq-a-b-plan-20260130-110000.md");
        const r = locate({dir, branchKey: "b", branchKeys: ["b", "a-b"]});
        expect(r.mine, "两解的文件被当成确定的了").toEqual([]);
        expect(r.ambiguous.map((p) => basename(p))).toEqual(["wujq-a-b-plan-20260130-110000.md"]);
        expect(r.competingKeys[0], "没说清跟谁撞 —— 调用方没法问出有用的问题").toEqual(["a-b"]);
    });

    test("两份混在一起：各归各堆", () => {
        plan("wujq-b-plan-20260130-100000.md");
        plan("wujq-a-b-plan-20260130-110000.md");
        const r = locate({dir, branchKey: "b", branchKeys: ["b", "a-b"]});
        expect(r.mine.map((p) => basename(p))).toEqual(["wujq-b-plan-20260130-100000.md"]);
        expect(r.ambiguous.map((p) => basename(p))).toEqual(["wujq-a-b-plan-20260130-110000.md"]);
    });

    test("别的分支的计划本分支解释不了 → 一堆都不进", () => {
        plan("wujq-other-plan-20260130.md");
        const r = locate({dir, branchKey: "b", branchKeys: ["b", "other"]});
        expect(r.mine).toEqual([]);
        expect(r.ambiguous).toEqual([]);
    });

    test("用例文件不算计划", () => {
        plan("b-plan-case.md");
        const r = locate({dir, branchKey: "b", branchKeys: ["b"]});
        expect(r.mine).toEqual([]);
        expect(r.ambiguous).toEqual([]);
    });

    test("当前分支键不在分支列表里时也要认自己的计划", () => {
        // 拿不到分支列表(非 git 仓库/git 不可用)时,repoBranchKeys 返回空数组。
        // 那时不能把本分支的计划判成"没人能解释"。
        plan("wujq-b-plan-20260130.md");
        const r = locate({dir, branchKey: "b", branchKeys: []});
        expect(r.mine.length, "拿不到分支列表就把自己的计划弄丢了").toBe(1);
    });

    test("多份时按新到旧", () => {
        plan("wujq-b-plan-20260101-000000.md");
        const older = join(dir, "wujq-b-plan-20260101-000000.md");
        plan("wujq-b-plan-20260130-000000.md");
        // 显式压时间戳,不靠写入顺序。
        const {utimesSync} = require("node:fs") as typeof import("node:fs");
        utimesSync(older, new Date(2020, 0, 1), new Date(2020, 0, 1));
        const r = locate({dir, branchKey: "b", branchKeys: ["b"]});
        expect(basename(r.mine[0]!)).toBe("wujq-b-plan-20260130-000000.md");
    });
});

describe("命令行真跑：认得出仓库里的真实分支", () => {
    let repo = UNINITIALIZED_DIR;
    let dir = "";

    function git(args: string[]): string {
        const p = Bun.spawnSync(["git", ...args], {
            cwd: repo,
            env: {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
                GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
            stdout: "pipe", stderr: "pipe",
        });
        return new TextDecoder().decode(p.stdout).trim();
    }

    function run(extra: string[] = []): string {
        const p = Bun.spawnSync(["bun", join(ROOT, "bin/parax-plan-locate.ts"), "--dir", dir, ...extra], {
            cwd: repo, stdout: "pipe", stderr: "pipe",
        });
        return new TextDecoder().decode(p.stdout).trim();
    }

    beforeEach(() => {
        repo = mkdtempSync(join(tmpdir(), "parax-locate-repo-"));
        dir = mkdtempSync(join(tmpdir(), "parax-locate-dir-"));
        git(["init", "-q", "-b", "b"]);
        git(["commit", "-q", "--allow-empty", "-m", "seed"]);
        git(["branch", "a-b"]);
    });

    afterEach(() => {
        for (const d of [repo, dir]) {
            rmSync(d, {recursive: true, force: true});
        }
    });

    test("一份都没有 → NO_PLAN（独立模式的常态，不是错误）", () => {
        expect(run()).toBe("NO_PLAN");
    });

    test("退出码恒为 0 —— 没有计划不是失败", () => {
        const p = Bun.spawnSync(["bun", join(ROOT, "bin/parax-plan-locate.ts"), "--dir", dir], {
            cwd: repo, stdout: "pipe", stderr: "pipe",
        });
        expect(p.exitCode).toBe(0);
    });

    test("站在 b 上：自己的进 PLAN，a-b 那份进 AMBIGUOUS 并注明竞争者", () => {
        writeFileSync(join(dir, "wujq-b-plan-20260130-100000.md"), "x");
        writeFileSync(join(dir, "wujq-a-b-plan-20260130-110000.md"), "x");
        const out = run();
        expect(out).toContain("PLAN: ");
        expect(out).toMatch(/PLAN: .*wujq-b-plan-20260130-100000\.md/);
        expect(out).toMatch(/AMBIGUOUS: .*wujq-a-b-plan.*also explainable by: a-b/);
    });

    test("detached HEAD → NO_PLAN", () => {
        writeFileSync(join(dir, "wujq-b-plan-20260130.md"), "x");
        git(["checkout", "-q", git(["rev-parse", "HEAD"])]);
        expect(git(["branch", "--show-current"]), "没进 detached").toBe("");
        expect(run()).toBe("NO_PLAN");
    });

    test("--branch 可以覆盖当前分支（供散文按已知分支名查）", () => {
        writeFileSync(join(dir, "wujq-a-b-plan-20260130.md"), "x");
        expect(run(["--branch", "a-b"])).toContain("wujq-a-b-plan-20260130.md");
    });

    test("--json 输出机器可读的三堆", () => {
        writeFileSync(join(dir, "wujq-b-plan-1.md"), "x");
        const parsed = JSON.parse(run(["--json"])) as {mine: string[]; ambiguous: string[]; branchKeys: string[]};
        expect(parsed.mine.length).toBe(1);
        expect(parsed.branchKeys).toContain("b");
        expect(parsed.branchKeys, "没把兄弟分支纳入消歧").toContain("a-b");
    });

    test("分支名里的斜杠按同一套规则清洗（feature/X → feature-x）", () => {
        // 散文各处拿 parax-slug.ts branch 清洗,这里必须同规则,否则找不到自己的计划。
        git(["checkout", "-q", "-b", "feature/Auth"]);
        writeFileSync(join(dir, "wujq-feature-auth-plan-20260130.md"), "x");
        expect(run()).toContain("wujq-feature-auth-plan-20260130.md");
    });

    test("repoBranchKeys 在非 git 目录下退成空数组,不抛", () => {
        expect(repoBranchKeys(dir)).toEqual([]);
    });
});

describe("两处静默选错的调用点已接上共享定位命令", () => {
    const read = (rel: string): string =>
        require("node:fs").readFileSync(join(ROOT, rel), "utf8") as string;
    const SHIP_LOCATOR = "bun ${PARAX_ROOT}/bin/parax-plan-locate.ts";
    const STEP_1 = "## Step 1: Pre-flight";
    const STANDALONE_BRANCH = "- `SHIP_MODE=standalone`";
    const AUDIT_DISPATCH = "**Dispatch the pipeline audit as a subagent**";

    function shipOrderingError(parent: string, completion: string): string | null {
        const commandAnchor = `\n${SHIP_LOCATOR}\n`;
        const commandAt = parent.indexOf(commandAnchor);
        const step1At = parent.indexOf(STEP_1);
        if (commandAt < 0) { return "主 ship 没有真执行 locator"; }
        if (parent.indexOf(commandAnchor, commandAt + commandAnchor.length) >= 0) {
            return "主 ship 重复执行 locator";
        }
        if (step1At < 0) { return "找不到 Step 1，顺序判据作废"; }
        if (commandAt >= step1At) {
            return "locator 跑在 Step 1 之后，review 台账仍没法按计划过滤";
        }
        if (completion.includes(commandAnchor)) { return "Step 8 又执行了一遍 locator"; }

        const standaloneAt = completion.indexOf(STANDALONE_BRANCH);
        const dispatchAt = completion.indexOf(AUDIT_DISPATCH);
        if (standaloneAt < 0) { return "Step 8 没有独立模式分支"; }
        if (dispatchAt < 0) { return "Step 8 没有 pipeline Agent 派发"; }
        if (standaloneAt >= dispatchAt) {
            return "独立模式分支跑在 Agent 派发之后";
        }
        return null;
    }

    test("ship 在 Step 1 前定位一次，完成度审计只消费冻结结果", () => {
        // Step 1 已按计划 basename 查 review 台账；若到 Step 8 才定位，入口 clearance
        // 就没有可信的作用域。若 Step 8 又定位一次，两步还可能选到不同计划。
        const parent = read("skills/ship/SKILL.md");
        const completion = read("skills/ship/sections/plan-completion.md");
        expect(shipOrderingError(parent, completion)).toBeNull();
        expect(completion).toContain("Use the frozen plan from the parent workflow");
        expect(completion, "还留着裸 glob").not.toMatch(/ls -t.*-plan-\*\.md.*head -1/);
    });

    test("守卫会咬：locator 挪到 Step 1 后必须失败", () => {
        const parent = read("skills/ship/SKILL.md");
        const completion = read("skills/ship/sections/plan-completion.md");
        expect(shipOrderingError(parent, completion), "变异前接线本来就坏，反向验证作废")
            .toBeNull();
        const commandAnchor = `\n${SHIP_LOCATOR}\n`;
        expect(parent.split(commandAnchor).length - 1, "变异锚点不是唯一命中，反向验证作废")
            .toBe(1);
        const withoutLocator = parent.replace(commandAnchor, "\n");
        const mutated = withoutLocator.replace(STEP_1, `${STEP_1}${commandAnchor}`);
        expect(mutated, "变异没落到被测文本，反向验证作废").not.toBe(parent);
        expect(shipOrderingError(mutated, completion)).toContain("Step 1 之后");
    });

    test("守卫会咬：独立模式分支挪到 Agent 后必须失败", () => {
        const parent = read("skills/ship/SKILL.md");
        const completion = read("skills/ship/sections/plan-completion.md");
        expect(shipOrderingError(parent, completion), "变异前接线本来就坏，反向验证作废")
            .toBeNull();
        const standaloneAt = completion.indexOf(STANDALONE_BRANCH);
        const pipelineAt = completion.indexOf("- `SHIP_MODE=pipeline`", standaloneAt);
        expect(standaloneAt, "找不到独立模式分支，变异作废").toBeGreaterThan(-1);
        expect(pipelineAt, "找不到 pipeline 分支，变异作废").toBeGreaterThan(standaloneAt);
        const standaloneBlock = completion.slice(standaloneAt, pipelineAt);
        const withoutStandalone = completion.slice(0, standaloneAt) + completion.slice(pipelineAt);
        const insertAt = withoutStandalone.indexOf("**Parent processing:**");
        expect(insertAt, "找不到 Agent 输出后的插入点，变异作废").toBeGreaterThan(-1);
        const mutated = withoutStandalone.slice(0, insertAt) + standaloneBlock
            + withoutStandalone.slice(insertAt);
        expect(mutated, "变异没落到被测文本，反向验证作废").not.toBe(completion);
        expect(shipOrderingError(parent, mutated)).toContain("Agent 派发之后");
    });

    test("ship 对 AMBIGUOUS 有明确处置,不许静默审计", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toContain("AMBIGUOUS:");
        expect(text).toMatch(/do not use that candidate/i);
        expect(text, "全歧义时没有停下来的出口").toMatch(/If every candidate is ambiguous, STOP/);
    });

    test("implement 的陈旧检查不再自己 glob", () => {
        const text = read("skills/implement/SKILL.md");
        expect(text).toContain("bin/parax-plan-locate.ts");
        expect(text, "PLAN_BASE 还在用裸 glob").not.toMatch(/PLAN_BASE=\$\(basename "\$\(ls -t/);
    });

    test("implement 的陈旧检查只认无歧义的那些", () => {
        // 陈旧检查挂到错的计划上,比不做陈旧检查更糟 —— 歧义已由 Step 0.2 报给用户了。
        const text = read("skills/implement/SKILL.md");
        expect(text).toMatch(/grep '\^PLAN: '/);
        expect(text).toMatch(/AMBIGUOUS lines are excluded here on purpose/);
    });
});

describe("八处定位点全部走共享命令，不许再有裸 glob", () => {
    const read = (rel: string): string =>
        require("node:fs").readFileSync(join(ROOT, rel), "utf8") as string;

    /** 会去找计划文件的全部产物。plan 自己那处例外,见下一组。 */
    const SITES = [
        "skills/autoplan/SKILL.md",
        "skills/plan-review/SKILL.md",
        "skills/plan-eng-review/SKILL.md",
        "skills/plan-case/SKILL.md",
        "skills/implement/SKILL.md",
        "skills/codex/SKILL.md",
        "skills/ship/SKILL.md",
    ] as const;

    for (const rel of SITES) {
        test(`${rel} 调共享命令`, () => {
            expect(read(rel), "没接上共享定位命令").toContain("bin/parax-plan-locate.ts");
        });

        test(`${rel} 没留裸 glob`, () => {
            // 留一处就等于留一条绕过消歧的路,兄弟分支的计划会从那里漏进来。
            expect(
                read(rel),
                "还留着 ls -t …*-<key>-plan-*.md 这种裸写法",
            ).not.toMatch(/ls -t[^\n]*-\$\{branch_safe\}-plan-\*\.md/);
        });
    }

    test("plan 自己那处保留裸 glob —— 它前面有碰撞硬停", () => {
        // plan 是**建档端**:它在 glob 之前先枚举分支硬停(KEY_COLLISION),
        // 所以能走到那行就说明键已唯一。读端没有那道,才需要共享命令。
        const text = read("skills/plan/SKILL.md");
        expect(text).toMatch(/KEY_COLLISION/);
        const guardAt = text.indexOf("KEY_COLLISION");
        const globAt = text.indexOf("-plan-*.md", guardAt);
        expect(globAt, "碰撞守卫后面没有那个 glob 了 —— 结构变了,更新本条").toBeGreaterThan(guardAt);
    });

    test("七处的多份处置口径一致：取最新，且都点明歧义不能用", () => {
        for (const rel of SITES) {
            const text = read(rel);
            expect(text, `${rel} 没说明 AMBIGUOUS 怎么办`).toContain("AMBIGUOUS");
        }
    });
});

describe("主链消费方的定位命令真在可执行块里", () => {
    const COMMAND = "bun ${PARAX_ROOT}/bin/parax-plan-locate.ts";
    const CONSUMERS = [
        "skills/autoplan/SKILL.md",
        "skills/plan-case/SKILL.md",
        "skills/implement/SKILL.md",
        "skills/review/SKILL.md",
        "skills/ship/SKILL.md",
    ] as const;

    function wiringError(rel: string, text: string): string | null {
        const markerAt = text.indexOf("Locate the plan");
        if (markerAt < 0) { return `${rel}: 找不到 Locate the plan 标记`; }
        const fenceAt = text.indexOf("```bash", markerAt);
        if (fenceAt < 0) { return `${rel}: Locate the plan 后面没有 bash 块`; }
        const fenceEnd = text.indexOf("\n```", fenceAt + "```bash".length);
        if (fenceEnd < 0) { return `${rel}: Locate the plan 的 bash 块没有闭合`; }
        const lines = text.slice(fenceAt + "```bash".length, fenceEnd)
            .split("\n").map((line) => line.trim());
        return lines.includes(COMMAND)
            ? null
            : `${rel}: Locate the plan 的 bash 块没有逐字执行 ${COMMAND}`;
    }

    for (const rel of CONSUMERS) {
        test(`${rel} 在定位段的 bash 块执行生产 locator`, () => {
            const text = require("node:fs").readFileSync(join(ROOT, rel), "utf8") as string;
            expect(wiringError(rel, text)).toBeNull();
        });
    }

    test("守卫会咬：命令只留在散文、从 bash 块删掉也必须失败", () => {
        const rel = CONSUMERS[0];
        const text = require("node:fs").readFileSync(join(ROOT, rel), "utf8") as string;
        expect(wiringError(rel, text), "变异前接线本来就坏，反向验证作废").toBeNull();
        const anchor = `\n${COMMAND}\n`;
        expect(text.split(anchor).length - 1, "变异锚点不是唯一命中，反向验证作废").toBe(1);
        const mutated = text.replace(anchor, `\n# ${COMMAND}\n`);
        expect(mutated, "变异没落到被测文本，反向验证作废").not.toBe(text);
        expect(wiringError(rel, mutated)).toContain("没有逐字执行");
    });
});
