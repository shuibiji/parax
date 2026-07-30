/**
 * @fileoverview 测试失败三段论：谁的锅，怎么办。
 *
 * 这段散文被 implement / review / ship 三处消费，**它决定测试挂了要不要拦你**。
 * 判错的两个方向代价不对称：
 *
 *  - 把"本来就坏的"判成"你改坏的" → 冤枉你，但你会去看，看完发现不是自己的
 *  - 把"你改坏的"判成"本来就坏的" → **放行，坏代码进主干** ← 严重得多
 *
 * 所以散文定了"拿不准一律算你的锅"。这份把那条规则和它依赖的三个前提钉住。
 *
 * ## 最要紧的一条：未知清单 ≠ 空清单
 *
 * 归属判断靠"这个分支改了哪些文件"。取那张清单时若退到 `git diff HEAD`，
 * 问的就变成"我有什么还没提交" —— 而 implement 是边做边提交的，工作区一干净
 * 就交出**空清单**。空清单会被读成"这分支没改过文件"，于是每条失败都判成
 * 本来就坏的，**把"拿不准算你的锅"整个反转**。
 *
 * 所以基准解析必须：远程 → 本地 → 都失败才 `BASE_UNRESOLVED`，且未知与空分开处置。
 * 这是纯散文规则，只能按散文验；但**反转的后果太重，值得逐条钉死**。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genTestFailureTriage} from "../scripts/resolvers/gen-test-failure-triage.ts";

const ROOT = join(import.meta.dir, "..");
const out = genTestFailureTriage();

describe("三步都在，且顺序是先分类再处置", () => {
    test("T1 分类 → T2 你的锅 → T3 本来就坏的", () => {
        const t1 = out.indexOf("T1 — Classify each failure");
        const t2 = out.indexOf("T2 — Handle in-branch failures");
        const t3 = out.indexOf("T3 — Handle pre-existing failures");
        for (const [n, i] of [["T1", t1], ["T2", t2], ["T3", t3]] as const) {
            expect(i, `找不到 ${n}`).toBeGreaterThan(-1);
        }
        expect(t1).toBeLessThan(t2);
        expect(t2).toBeLessThan(t3);
    });
});

describe("拿不准一律算你的锅（不对称的那条）", () => {
    test("散文明写「只有确信时才判本来就坏的」", () => {
        // 反过来写(拿不准就放行)会让坏测试跟着代码进主干。
        expect(out).toMatch(/Only classify as pre-existing when you are confident/);
    });

    test("说明了为什么偏向严的那侧", () => {
        expect(out, "没讲清代价不对称,后人会觉得这条太啰嗦而放宽").toMatch(/a broken test ship/);
    });
});

describe("未知清单 ≠ 空清单（反转整条判断的那个坑）", () => {
    test("基准解析是两级降级：远程 → 本地", () => {
        expect(out).toMatch(/merge-base origin\/<base> HEAD/);
        expect(out, "少了本地那级,没有 origin 的仓库会直接判无法解析").toMatch(/merge-base <base> HEAD/);
    });

    test("两级都失败才叫 BASE_UNRESOLVED", () => {
        expect(out).toContain("BASE_UNRESOLVED");
    });

    test("未知清单下：每条失败都当成你的锅，且要说出来", () => {
        // 这是整段最关键的一句。写成"未知就跳过"会让整轮分类静默失效。
        expect(out).toMatch(/unknown list clears nothing/);
        expect(out).toMatch(/classify every failure as in-branch/);
    });

    test("散文里写明了不许退到 git diff HEAD，并给了理由", () => {
        // 这条是本项目自己踩出来的:implement 边做边提交,工作区干净时
        // git diff HEAD 交出空清单 —— 空清单会把"拿不准算你的锅"整个反转。
        const src = readFileSync(join(ROOT, "scripts/resolvers/gen-test-failure-triage.ts"), "utf8");
        // 判据别跨行:注释里那句被 `\n * ` 断开,\s* 匹配不到中间的星号。
        expect(src, "那条坑的说明没了 —— 后人很可能又加一层 HEAD 兜底").toContain(
            "不能再退一层去比",
        );
        expect(src, "没说清 git diff HEAD 问的是别的问题").toContain("我有什么还没提交");
        expect(src).toMatch(/"未知"和"空"必须分开/);
    });
});

describe("两类失败的处置不同", () => {
    test("你的锅 → 硬停，不许继续", () => {
        const t2 = out.slice(out.indexOf("T2 — Handle in-branch failures"),
            out.indexOf("T3 — Handle pre-existing failures"));
        expect(t2).toContain("**STOP.**");
        expect(t2).toMatch(/do not proceed/);
    });

    test("本来就坏的 → 问用户，给三条出路", () => {
        const t3 = out.slice(out.indexOf("T3 — Handle pre-existing failures"));
        expect(t3).toMatch(/pre-existing test failures — not from your changes/);
        // 三条出路缺一条,用户就会被逼选一个他不想要的。
        expect(t3, "少了「现在修」").toMatch(/fix/i);
        expect(t3, "少了「记 TODO」").toMatch(/TODO/);
        expect(t3, "少了「跳过继续」").toMatch(/non-blocking|continue/i);
    });

    test("本来就坏的不拦发布（否则别人的旧账变成你的门槛）", () => {
        expect(out).toMatch(/treat the pre-existing failure as non-blocking/);
    });
});

describe("三个消费方拿到的是同一份", () => {
    /**
     * **ship 那份在它的分段文件里，不在主 SKILL.md。**
     * 我第一版按 `skills/<s>/SKILL.md` 去找，ship 那处判成"缺失"——
     * 那是在错的地方找。生成器文件头列的消费方是 implement / review / ship，
     * ship 通过 `sections/tests.md` 拿到它。
     */
    const SITES = [
        ["implement", "skills/implement/SKILL.md"],
        ["review", "skills/review/SKILL.md"],
        ["ship", "skills/ship/sections/tests.md"],
    ] as const;

    test("三处产物里都有这三步", () => {
        // 一处漂了就会出现"同一批失败,implement 拦、ship 放"这种事。
        for (const [name, rel] of SITES) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            for (const anchor of ["T1 — Classify each failure", "T2 — Handle in-branch failures",
                "T3 — Handle pre-existing failures"]) {
                expect(text, `${name} 缺「${anchor}」`).toContain(anchor);
            }
        }
    });

    test("三处逐字相同（一处写、三处用）", () => {
        const got = SITES.map(([, rel]) => {
            const t = readFileSync(join(ROOT, rel), "utf8");
            const from = t.indexOf("T1 — Classify each failure");
            const to = t.indexOf("T3 — Handle pre-existing failures");
            return t.slice(from, to);
        });
        expect(got[1], "review 与 implement 的三段论不一致").toBe(got[0]!);
        expect(got[2], "ship 与 implement 的三段论不一致").toBe(got[0]!);
    });

    test("生成器文件头列的消费方与实际接线对得上", () => {
        // 名单错了会让后人去错的文件里找、或以为某个技能没接上。
        const src = readFileSync(join(ROOT, "scripts/resolvers/gen-test-failure-triage.ts"), "utf8");
        for (const [name] of SITES) {
            expect(src, `生成器的消费方名单里没有 ${name}`).toMatch(new RegExp(`- ${name}\\b`));
        }
    });
});
