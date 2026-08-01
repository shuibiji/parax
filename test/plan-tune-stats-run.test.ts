/**
 * @fileoverview plan-tune 的提问统计那段 —— bash 里套 JS，从产物现抽真跑。
 *
 * 它把 `question-log.jsonl` 按问题聚合，给你看"哪些问题问得最多、你听了几次、
 * 推翻了几次、有几次是自动决定的"。你据此决定把哪些问题设成"别再问我"。
 *
 * 三处只有真跑才验得了：
 *
 *  - **`try {} catch {}` 静默吞坏行**：一条坏行不该让整份统计消失；但**全部都是
 *    坏行时必须出声**，否则和"有文件、没记录"长得一模一样，排障方向会全错。
 *    上游 gstack 同一段（`plan-tune/SKILL.md:1048-1072`）也是全坏静默，
 *    所以这里**不能拿它当期望行为**——照抄的是它"坏 JSONL 真喂生产读者"的手法。
 *  - **三态计数**：`followed_recommendation` 是 true / false / 缺失三态，
 *    缺失的那些两边都不该计。塌成布尔会让"没答过"混进"推翻了"。
 *  - **状态根覆盖**：路径是 `${PARAX_STATE_ROOT:-$HOME/.parax}`。丢掉那个覆盖，
 *    隔离环境里的测试会去读操作者的真日志（旧账里因此写坏过真配置）。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 从产物现抽那段。抽不到就抛。 */
function extractStatsBash(): string {
    const lines = readFileSync(join(ROOT, "skills/plan-tune/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((l, i) =>
        l.startsWith("SLUG=$(bun") && lines.slice(i, i + 3).join("\n").includes("question-log"));
    if (start < 0) {
        throw new Error("plan-tune/SKILL.md 里抽不到提问统计那段");
    }
    const end = lines.findIndex((l, i) => i > start && l.trim() === "```");
    if (end < 0) {
        throw new Error("提问统计那段没有结束围栏");
    }
    return lines.slice(start, end).join("\n");
}

let home = "";
let repo = "";
let slug = "";

/** 完整终端结果。**只看 stdout 证明不了契约**：一段把诊断写进 stderr、或者
 *  非零退出把整个会话拦下来的实现，单看 stdout 与正常情况分不出来。 */
function runFull(env: Record<string, string> = {}): {status: number; stdout: string; stderr: string} {
    const p = Bun.spawnSync(["bash", "-c", extractStatsBash()], {
        cwd: repo,
        env: {...process.env, HOME: home, CLAUDE_PLUGIN_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"), ...env},
        stdout: "pipe", stderr: "pipe",
    });
    const dec = new TextDecoder();
    return {
        status: p.exitCode,
        stdout: dec.decode(p.stdout).trim(),
        stderr: dec.decode(p.stderr).trim(),
    };
}

/** 只要 stdout —— 多数用例只关心用户看到什么。 */
function run(env: Record<string, string> = {}): string {
    return runFull(env).stdout;
}

/** 写日志。行内容直接给字符串，方便塞坏行。 */
function writeLog(lines: string[], root = join(home, ".parax")): void {
    const dir = join(root, "projects", slug);
    mkdirSync(dir, {recursive: true});
    writeFileSync(join(dir, "question-log.jsonl"), `${lines.join("\n")}\n`);
}

const rec = (over: Record<string, unknown> = {}): string => JSON.stringify({
    question_id: "q1", skill: "plan", question_summary: "要不要 A", ...over,
});

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-tune-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-tune-repo-"));
    Bun.spawnSync(["git", "init", "-q"], {cwd: repo});
    Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "x"], {
        cwd: repo,
        env: {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
    });
    // 让那段自己算 slug，测试用同一个值造文件。
    const p = Bun.spawnSync(["bash", "-c",
        `SLUG=$(bun ${ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo unknown); echo $SLUG`],
    {cwd: repo, stdout: "pipe"});
    slug = new TextDecoder().decode(p.stdout).trim();
});

afterEach(() => {
    for (const d of [home, repo]) {
        rmSync(d, {recursive: true, force: true});
    }
});

describe("没有日志时说清楚", () => {
    test("日志文件不存在 → NO_LOG，不是空输出", () => {
        // 空输出会被读成"有日志但一条都没有",两者的下一步不同。
        expect(run()).toBe("NO_LOG");
    });
});

describe("一条坏行不许毁掉整份统计", () => {
    test("混一条非 JSON，好记录照样统计出来", () => {
        writeLog([rec({followed_recommendation: true}), "这不是 JSON", rec({followed_recommendation: false})]);
        const out = run();
        expect(out).toContain("2x  q1");
        expect(out).toContain("followed:1 overridden:1");
        // 还有好记录时不许报"日志坏了" —— 那条诊断的触发条件是**一条都读不出来**。
        // 放宽成"有坏行就报"会让正常统计顶上一行吓人的警告。
        expect(out, "有有效记录时不该打 CORRUPT_LOG").not.toContain("CORRUPT_LOG");
    });

    test("半个对象也跳过", () => {
        writeLog([rec({followed_recommendation: true}), '{"question_id":']);
        expect(run()).toContain("1x  q1");
    });

    test("空行不计入", () => {
        writeLog([rec({followed_recommendation: true}), "", "  "]);
        expect(run()).toContain("1x  q1");
    });

    test("全部都是坏行 → 明说日志坏了，不许和「没有记录」长得一样", () => {
        // 三种状态对用户的下一步完全不同:
        //   没有日志文件      → 正常,还没攒下数据 → NO_LOG
        //   有文件、有记录    → 正常统计
        //   有文件、一条读不出 → **日志坏了**,该去看那个文件
        // 第三种从前输出空白,与"有文件但一条记录都没有"分不出来,于是排障方向全错。
        writeLog(["坏行一", "坏行二"]);
        const r = runFull();
        expect(r.stdout, "全坏时没有任何说明 —— 与「没有记录」分不开").toMatch(/^CORRUPT_LOG\b/);
        expect(r.stdout, "没说清坏了几条").toContain("malformed:2");
        expect(r.stdout, "没说清有效记录为零").toContain("valid:0");
        // 与缺文件那条严格区分:两者的下一步不同,不能复用同一个词。
        expect(r.stdout).not.toBe("NO_LOG");
        // 统计读不出来不该拦下整个会话,也不该把诊断写进 stderr(调用方只读 stdout)。
        expect(r.status, "统计失败把会话拦下了").toBe(0);
        expect(r.stderr, "诊断跑到 stderr 去了,调用方看不见").toBe("");
    });
});

describe("三态计数：听了 / 推翻了 / 没答过", () => {
    test("followed_recommendation 缺失时两边都不计", () => {
        // 塌成布尔（把缺失当 false）会让"没答过"混进"推翻了"，
        // 于是这个问题看起来很讨人嫌，而其实你根本没表态过。
        writeLog([rec(), rec(), rec({followed_recommendation: true})]);
        const out = run();
        expect(out).toContain("3x  q1");
        expect(out, "缺失被算进了 followed 或 overridden").toContain("followed:1 overridden:0");
    });

    test("自动决定的单独计，且只在有值时才显示", () => {
        writeLog([rec({source: "auto-decided"}), rec({followed_recommendation: true})]);
        const out = run();
        expect(out).toContain("auto-decided:1");
    });

    test("没有自动决定时不打那一段（少一列噪音）", () => {
        writeLog([rec({followed_recommendation: true})]);
        expect(run()).not.toContain("auto-decided");
    });

    test("按出现次数从多到少排", () => {
        writeLog([
            rec({question_id: "few"}),
            rec({question_id: "many"}), rec({question_id: "many"}), rec({question_id: "many"}),
        ]);
        const out = run();
        expect(out.indexOf("many")).toBeLessThan(out.indexOf("few"));
    });

    test("每条两行：统计行 + 问题摘要", () => {
        // 只有 id 没有摘要的话,你看不出那个问题到底在问什么。
        writeLog([rec({followed_recommendation: true})]);
        const lines = run().split("\n");
        expect(lines.length).toBe(2);
        expect(lines[0]).toContain("q1");
        expect(lines[1]!.trim()).toBe("要不要 A");
    });

    test("最多列 20 条", () => {
        writeLog(Array.from({length: 25}, (_, i) => rec({question_id: `q${i}`})));
        expect(run().split("\n").length, "没有截断,25 个问题会刷屏").toBe(40);
    });
});

describe("状态根覆盖：不许去读操作者的真日志", () => {
    test("PARAX_STATE_ROOT 生效", () => {
        const alt = mkdtempSync(join(tmpdir(), "parax-tune-alt-"));
        writeLog([rec({followed_recommendation: true})], alt);
        expect(run({PARAX_STATE_ROOT: alt}), "没认 PARAX_STATE_ROOT").toContain("1x  q1");
        rmSync(alt, {recursive: true, force: true});
    });

    test("没设覆盖时退到 HOME/.parax", () => {
        writeLog([rec({followed_recommendation: true})]);
        const p = Bun.spawnSync(["bash", "-c", extractStatsBash()], {
            cwd: repo,
            env: {...process.env, HOME: home, CLAUDE_PLUGIN_ROOT: ROOT, PARAX_STATE_ROOT: ""},
            stdout: "pipe",
        });
        expect(new TextDecoder().decode(p.stdout)).toContain("1x  q1");
    });

    test("那段散文里确实写了覆盖优先", () => {
        expect(extractStatsBash()).toContain('${PARAX_STATE_ROOT:-$HOME/.parax}');
    });
});
