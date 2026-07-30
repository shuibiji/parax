/**
 * @fileoverview plan-tune 的提问统计那段 —— bash 里套 JS，从产物现抽真跑。
 *
 * 它把 `question-log.jsonl` 按问题聚合，给你看"哪些问题问得最多、你听了几次、
 * 推翻了几次、有几次是自动决定的"。你据此决定把哪些问题设成"别再问我"。
 *
 * 三处只有真跑才验得了：
 *
 *  - **`try {} catch {}` 静默吞坏行**：一条坏行不该让整份统计消失。但反过来，
 *    **全部都是坏行时输出为空且不吭声** —— 那和"没有记录"看起来一模一样。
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

function run(env: Record<string, string> = {}): string {
    const p = Bun.spawnSync(["bash", "-c", extractStatsBash()], {
        cwd: repo,
        env: {...process.env, HOME: home, CLAUDE_PLUGIN_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"), ...env},
        stdout: "pipe", stderr: "pipe",
    });
    return new TextDecoder().decode(p.stdout).trim();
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
    });

    test("半个对象也跳过", () => {
        writeLog([rec({followed_recommendation: true}), '{"question_id":']);
        expect(run()).toContain("1x  q1");
    });

    test("空行不计入", () => {
        writeLog([rec({followed_recommendation: true}), "", "  "]);
        expect(run()).toContain("1x  q1");
    });

    test("全部都是坏行 → 输出为空，与「没有日志」区分不开", () => {
        // 这条记录的是**当前行为**，不是期望行为。catch {} 把每一条都吞了，
        // 于是"日志全坏"和"日志里没有记录"都表现为空输出，而两者该做的事不同
        // （前者要看日志文件，后者是正常的"还没积累数据"）。
        // 修好之后这条会红 —— 提醒把断言改成"应当有一句说明"。
        writeLog(["坏行一", "坏行二"]);
        expect(
            run(),
            "已经能区分「日志全坏」与「没有记录」了 —— 请更新这条断言与文件头说明",
        ).toBe("");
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
