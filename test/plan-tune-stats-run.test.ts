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
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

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
let repo = UNINITIALIZED_DIR;
let slug = "";

/** 完整终端结果。**只看 stdout 证明不了契约**：一段把诊断写进 stderr、或者
 *  非零退出把整个会话拦下来的实现，单看 stdout 与正常情况分不出来。 */
function runFull(env: Record<string, string> = {}): {status: number; stdout: string; stderr: string} {
    const p = Bun.spawnSync(["bash", "-c", extractStatsBash()], {
        cwd: repo,
        env: {...process.env, HOME: home, PARAX_ROOT: ROOT,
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

    test("只有空白的行不算坏行 —— 它是分隔符，不是记录", () => {
        // `.filter(Boolean)` 不 trim,一行空格是真值,会被当成坏行计进去:
        // 报出的 malformed 数比实际多,而且一个只有空白的文件会被判成"损坏"。
        // 只放纯空格挡不住"改成只 trim 空格"那种改法:制表符和回车同样是空白,
        // 散文自己写的意图是 blank-only lines are separators,三种都在其内。
        writeLog(["坏行一", "   ", "\t", "\r", "坏行二"]);
        // 用完整 token 比,不用子串:`malformed:20` 也含 `malformed:2`,
        // 计数被放大十倍照样能过。
        expect(runFull().stdout, "空白行被算成坏行了").toMatch(/\bmalformed:2\b/);
    });

    test("正常统计那条路也必须干净收尾", () => {
        // 上面多数用例只看 stdout。那样的话,在打完统计后加一句 console.error
        // 并把退出码置 1,所有断言照样绿 —— 而每一次正常统计都在报错退出。
        writeLog([rec({followed_recommendation: true})]);
        const r = runFull();
        expect(r.stdout).toContain("1x  q1");
        expect(r.status, "正常统计却非零退出").toBe(0);
        expect(r.stderr, "正常统计却往 stderr 写东西").toBe("");
    });

    test("JSON 能解析不等于是一条记录", () => {
        // `{}` / `42` / `[]` 都能 parse。当成记录会打出一行 undefined,
        // 更糟的是它让 valid>0,把同一份文件里真正的坏行整个藏起来。
        for (const junk of ["{}", "42", "[]", "true", '"str"', "null"]) {
            writeLog([junk, "不是 JSON"]);
            const out = runFull().stdout;
            expect(out, `${junk} 被当成了一条记录`).not.toContain("undefined");
            expect(out, `${junk} 让损坏诊断失效`).toMatch(/^CORRUPT_LOG\b/);
        }
    });

    test("部分坏掉时必须出声,不能只给能读的那些", () => {
        // 一条好的 + 三条坏的:原来只打 1x q1,用户以为这就是全部。
        writeLog([rec({question_id: "q1"}), "bad-1", "bad-2", "bad-3"]);
        const out = runFull().stdout;
        expect(out, "三条读不出来却一声不吭").toMatch(/^PARTIAL_LOG\b/);
        expect(out).toContain("malformed:3");
        expect(out).toContain("valid:1");
        expect(out, "能读的那条还是要统计出来").toContain("1x  q1");
        // 与全坏严格区分:两者说法不同,不能复用同一个词。
        expect(out).not.toContain("CORRUPT_LOG");
    });

    test("只有空白的文件:不报损坏,也不假装有数据", () => {
        // 空白行是分隔符不是记录。若把它算成坏行,一个只有空白的文件会被判成"损坏",
        // 让人去查一个其实没坏的文件。
        writeLog(["   ", "\t", ""]);
        const r = runFull();
        expect(r.stdout, "空白被当成坏行了").not.toContain("CORRUPT_LOG");
        expect(r.stdout, "凭空造出了统计").toBe("");
        expect(r.status).toBe(0);
    });

    test("问题 ID 叫 constructor 时不许凭空消失", () => {
        // question_id 只要求 kebab-case(bin/parax-question-log.ts:81),`constructor`
        // 完全合法。用普通对象做累加器时 `byId.constructor` 天生是真值,那一行永远
        // 建不出来 —— 记录静默消失,输出为空,看起来像"没有数据"。
        writeLog([rec({question_id: "constructor", followed_recommendation: true})]);
        const out = runFull().stdout;
        expect(out, "constructor 那条记录不见了").toContain("1x  constructor");
        expect(out, "有有效记录却报了损坏").not.toContain("CORRUPT_LOG");
    });

    test("valid 计数不许撒谎:有有效记录就不能报 valid:0", () => {
        // 上一条的连带伤害:constructor 记录被吞掉后 rows 为空,于是"一条都没解析出来"
        // 的诊断照样触发,还打出 valid:0 —— 明明有一条是好的。
        writeLog([rec({question_id: "constructor"}), "不是 JSON"]);
        const out = runFull().stdout;
        expect(out, "有有效记录却报 CORRUPT_LOG").not.toContain("CORRUPT_LOG");
        expect(out).toContain("1x  constructor");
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
            env: {...process.env, HOME: home, PARAX_ROOT: ROOT, PARAX_STATE_ROOT: ""},
            stdout: "pipe",
        });
        expect(new TextDecoder().decode(p.stdout)).toContain("1x  q1");
    });

    test("那段散文里确实写了覆盖优先", () => {
        expect(extractStatsBash()).toContain('${PARAX_STATE_ROOT:-$HOME/.parax}');
    });

    test("路径里有单引号也照常工作", () => {
        // 路径原本直接拼进一对单引号里:`readFileSync('$_LOG', ...)`。目录名带 `'`
        // (用户名 O'Brien 之类)会把那对引号提前闭合,整段 bun -e 语法错 ——
        // 统计和损坏诊断**都不输出**,而且看起来跟"还没有数据"一模一样。
        const weird = mkdtempSync(join(tmpdir(), "parax-tune-quote-"));
        const root = join(weird, "O'Brien", ".parax");
        try {
            writeLog([rec({followed_recommendation: true})], root);
            const p = Bun.spawnSync(["bash", "-c", extractStatsBash()], {
                cwd: repo,
                env: {...process.env, HOME: home, PARAX_ROOT: ROOT,
                    PARAX_STATE_ROOT: root},
                stdout: "pipe", stderr: "pipe",
            });
            const dec = new TextDecoder();
            expect(dec.decode(p.stdout).trim(), "带单引号的路径下什么都没输出")
                .toContain("1x  q1");
            expect(dec.decode(p.stderr), "整段语法错了").not.toMatch(/SyntaxError|error:/i);
        } finally {
            rmSync(weird, {recursive: true, force: true});
        }
    });
});

describe("给模型的处置说明也要在（bash 抽取看不到这一段）", () => {
    /**
     * 上面所有用例都只抽 fenced bash 真跑，**围栏之外那几行看不见**。
     * 于是把"遇到 CORRUPT_LOG 该怎么办"整段删掉，行为测试全绿 ——
     * 命令照样打出那个标记，而模型不知道它意味着什么，多半会说成"还没有数据"，
     * 正是这次要修的那个误导。所以另立一条守围栏外那段。
     */
    const prose = (): string => readFileSync(join(ROOT, "skills/plan-tune/SKILL.md"), "utf8");

    /**
     * 截出某个标记的处置说明。**按段落边界截，不按字数** —— 定长窗口是活的假失败
     * 陷阱：那段离窗口尾只剩一百多字，谁多写一句解释，判据就会报"没让它报坏行数"，
     * 而说明其实一个字没少。
     */
    function handling(marker: string): string {
        const p = prose();
        const from = p.indexOf(marker);
        expect(from, `找不到 ${marker} 那段`).toBeGreaterThan(-1);
        const end = p.indexOf("\n\n", from);
        return p.slice(from, end > from ? end : undefined);
    }

    test("两个标记各自都有处置说明", () => {
        expect(prose(), "缺 NO_LOG 的处置").toMatch(/If `NO_LOG`/);
        expect(prose(), "缺 CORRUPT_LOG 的处置 —— 模型不知道这标记什么意思").toMatch(/If `CORRUPT_LOG`/);
    });

    test("说明里点明它不是「还没有数据」", () => {
        // 这句是整条修复的要害:两种状态的下一步相反。
        expect(prose()).toMatch(/NOT the same as\s*having no questions yet/);
        expect(prose(), "没说清不许讲成 no data yet").toMatch(/Do not present\s*it as "no data yet"/);
    });

    test("三种状态各有自己的处置，且没有相反的指示混在里面", () => {
        // 只查"某几个词出现过"挡不住一段自相矛盾的说明:把"忽略它,就说还没有数据"
        // 和原来那几句并排放着,词都在,意思反了。所以另查**不许出现**反向指示。
        const p = prose();
        expect(p, "缺 PARTIAL_LOG 的处置").toMatch(/If `PARTIAL_LOG`/);
        expect(p, "缺「空输出=有文件没记录」的说明").toMatch(/Empty output with no marker/);
        // 反向指示:任何叫它忽略、或叫它讲成"还没有数据"的句子。
        expect(p, "散文里混进了相反的指示").not.toMatch(/ignore it and report no data/i);
        expect(p, "散文里出现了「已废弃/旧规则」这类自相矛盾的标注")
            .not.toMatch(/Obsolete rule|no longer applies/i);
    });

    test("PARTIAL_LOG 的处置说清了「下面的数只覆盖读得出来的那些」", () => {
        const p = prose();
        const block = handling("If `PARTIAL_LOG`");
        expect(block, "没让它先报再统计").toMatch(/BEFORE the statistics/);
        expect(block, "没说清数字不完整").toMatch(/only the readable records/);
    });

    test("说明里给出要报的东西：路径与坏行数", () => {
        const p = prose();
        const block = handling("If `CORRUPT_LOG`");
        expect(block, "没让它报路径").toContain("question-log.jsonl");
        expect(block, "没让它报坏行数").toMatch(/malformed count/);
    });
});
