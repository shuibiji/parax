/**
 * @fileoverview 评审的噪音下限：两段散文合起来决定「一条发现要不要露给用户」。
 *
 *  - `genReviewSuppressions()` —— 分类闸：这几类写法压根不算发现
 *  - `genConfidenceCalibration()` —— 数值闸：引不出原文就把信心压进附录档
 *
 * 两个方向的代价同样不对称，方向却和「测试失败三段论」相反：
 *
 *  - 压得太松 → 无害写法被报成问题，干净的 diff 被判打回，浪费用户注意力
 *  - **压得太狠 → 真 bug 被静默吞掉**，没有任何报错 ← 严重得多
 *
 * ## 最要紧的一条：闸压到的分数，必须落在「压制」那一档里
 *
 * 数值闸是两个**分开写**的东西咬合起来才成立的：
 *
 *  1. 档位表说哪几档「压进附录、不进主报告」
 *  2. 闸说「引不出原文就把信心强制压到 N」
 *
 * N 必须落在第 1 步说的压制档里。**这两处分别改都不会报错** —— 档位表一调，
 * 闸那个 N 就可能落到「正常显示」档，于是整个假阳性过滤器静默失效，
 * 而闸的文字还在那儿写着「用户看不到它」。
 *
 * 所以这里不比字面量，而是**把两处的数字都解析出来求交集**。
 *
 * ## 上游正是在这里错的
 *
 * gstack `scripts/resolvers/confidence.ts:29` 的档位表写 `| 3-4 | … | Suppress
 * from main report |`、`| 5-6 | … | Show with caveat |`，而 `:51` 的闸写
 * "Force its confidence to **4-5** (suppressed from the main report) … the user
 * does NOT see it"。**5 落在「带注解正常显示」档，用户是看得见的** —— 被压到 5 的
 * 未核实发现照样进主报告，正是 #1539 那个闸要杀的东西。
 *
 * 上游测试 `test/regression-1539-review-self-verify.test.ts:49` 断的是
 * `/Force its confidence to 4-5/` —— 字面量断言把这个 bug 一起钉死了。
 * parax 压到 `4`，在 `3-4` 档内，是对的；这份用解析式断言守住它，
 * 顺带保证我们不会哪天「对齐上游」把这个错抄回来。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genConfidenceCalibration} from "../scripts/resolvers/gen-confidence-calibration.ts";
import {genReviewSuppressions} from "../scripts/resolvers/gen-review-suppressions.ts";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

const suppressions = genReviewSuppressions();
const calibration = genConfidenceCalibration();

/** 档位表一行：分数区间 + 显示规则。FP 表那种非数字开头的行不会被收进来。 */
interface Band {
    lo: number;
    hi: number;
    /** 显示规则 = 表格最后一列：给了这个分会怎样。 */
    rule: string;
    /** 判分依据 = 中间列：什么时候给这个分。两列表时为空串。 */
    meaning: string;
}

/**
 * 解析档位表。表是三列：分数 | 判分依据 | 显示规则。
 *
 * `rule` 只取**最后一列**。此前是两列，正则把「分数之后到行尾」整段当规则；
 * 加上判分依据那一列后若照旧，`rule` 会把两列并在一起 ——
 * 于是「存在一个压制档」那条判据会在**依据列**碰巧出现该措辞时误判为通过。
 */
function parseBands(text: string): Band[] {
    return [...text.matchAll(/^\|\s*(\d+)-(\d+)\s*\|(.+)\|\s*$/gm)].map((m) => {
        const cols = m[3]!.split("|").map((c) => c.trim());
        return {
            lo: Number(m[1]),
            hi: Number(m[2]),
            /** 最后一列 = 显示规则；只有一列时它自己就是规则。 */
            rule: cols[cols.length - 1]!,
            /** 中间那些列 = 判分依据（两列表时为空）。 */
            meaning: cols.slice(0, -1).join(" ").trim(),
        };
    });
}

/** 闸里「强制压到 N」的分数，支持 `to 4` 和 `to 4-5` 两种写法。 */
function parseForcedScores(text: string): number[] {
    const out: number[] = [];
    for (const m of text.matchAll(/Force its confidence to (\d+)(?:\s*-\s*(\d+))?/g)) {
        const lo = Number(m[1]);
        const hi = m[2] === undefined ? lo : Number(m[2]);
        for (let n = lo; n <= hi; n += 1) {
            out.push(n);
        }
    }
    return out;
}

describe("数值闸：档位表本身要能覆盖 1-10，不重叠、不留洞", () => {
    test("解析得出档位（解析不出的话下面几条全是空转）", () => {
        expect(parseBands(calibration).length, "档位表没解析出来 —— 表格形状变了").toBeGreaterThan(0);
    });

    test("1-10 每个分数恰好落在一档里", () => {
        // 留个洞(比如 3-4 被改成只剩 3)，那个分数就没有显示规则可循；
        // 重叠(3-5 和 5-6)则同一分数两种规则，谁赢看模型心情。
        const bands = parseBands(calibration);
        for (let n = 1; n <= 10; n += 1) {
            const hit = bands.filter((b) => n >= b.lo && n <= b.hi);
            expect(hit.length, `分数 ${n} 命中 ${hit.length} 档，应恰好 1 档`).toBe(1);
        }
    });

    test("每档的区间是升序的（lo <= hi）", () => {
        for (const b of parseBands(calibration)) {
            expect(b.lo, `档位 ${b.lo}-${b.hi} 写反了`).toBeLessThanOrEqual(b.hi);
        }
    });

    test("确实存在一个「压进附录、不进主报告」的档", () => {
        expect(parseBands(calibration).some((b) => /Suppress from main report/i.test(b.rule)),
            "没有任何一档说压制 —— 闸把分数压到哪儿都没用").toBe(true);
    });

    test("★ 每一档都写了判分依据，不只是后果", () => {
        // 只有显示规则的话，模型知道「给了这个分会怎样」，却不知道「什么时候给这个分」。
        // 上游 gstack confidence.ts:22 是两列，parax 一度只留了后果那列，
        // 下三档（压制真正发生的地方）的依据全丢了 —— 分不清 3-4 与 5-6，
        // 要么把真发现压进附录，要么把噪音放进主报告。
        for (const b of parseBands(calibration)) {
            expect(b.meaning.length, `档位 ${b.lo}-${b.hi} 只有显示规则，没写什么时候该给这个分`)
                .toBeGreaterThan(8);
        }
    });
});

describe("★ 闸压到的分数必须落在压制档里（上游在这里错了）", () => {
    test("解析得出闸压到的分数", () => {
        expect(parseForcedScores(calibration).length,
            "找不到「Force its confidence to N」—— 闸的落点没写").toBeGreaterThan(0);
    });

    test("每个被压到的分数，其显示规则都是压制", () => {
        // 这条不比字面量,比的是两处数字的咬合。上游 gstack 压到 4-5、
        // 而它的 5-6 档是"带注解正常显示" —— 被压到 5 的发现照样进主报告,
        // 闸的说明文字却写着"用户看不到它"。这条断言正好抓的是那种错。
        const bands = parseBands(calibration);
        for (const n of parseForcedScores(calibration)) {
            const band = bands.find((b) => n >= b.lo && n <= b.hi);
            expect(band, `闸把信心压到 ${n}，但档位表里没有这个分数`).toBeDefined();
            expect(band!.rule, `闸把信心压到 ${n}，可 ${band!.lo}-${band!.hi} 档的规则是「${band!.rule}」`
                + " —— 未核实的发现照样露给用户，整个假阳性过滤器静默失效")
                .toMatch(/Suppress from main report/i);
        }
    });

    test("闸的说明文字与落点一致：说了压进附录", () => {
        expect(calibration).toMatch(/suppressed from main report, goes to appendix only/i);
    });
});

describe("数值闸的三步都在", () => {
    test("第一步：必须引出触发这条发现的原始行", () => {
        expect(calibration).toMatch(/Quote the specific source line/);
        expect(calibration, "代码评审要 file:line + 原文").toMatch(/file:line \+ verbatim code/);
    });

    test("计划评审也能引 —— 闸不是只给代码用的", () => {
        // 只写 file:line 的话,plan-review / plan-eng-review 这两个消费方无从执行,
        // 闸对它们就等于不存在。
        expect(calibration).toMatch(/plan\.md section \+ verbatim/);
        expect(calibration).toMatch(/plan\.md:Premises L3/);
    });

    test("第二步：引不出来就算未核实", () => {
        expect(calibration).toMatch(/cannot quote the motivating line\(s\), the finding is unverified/);
    });

    test("第三步：不许靠瞎填高分绕过", () => {
        // 少了这句,模型完全可以"我很有信心"地给 8 分,闸就白设了。
        expect(calibration).toMatch(/Do not work around this by inventing speculative confidence 7\+/);
    });

    test("框架元构造那条：读生成符号的源，不是 grep 名字", () => {
        expect(calibration).toMatch(/I read the source that\s*creates this symbol/);
        expect(calibration, "没说清「grep 不到」不算证据").toMatch(/not "I grep'd for the name and didn't find it/);
    });

    test("已知假阳性表里每类都说了闸凭什么抓得住", () => {
        // 只列类别不说机制,后人不知道这表跟闸是一回事,改闸时不会想到它。
        const rows = [...calibration.matchAll(/^\| "(.+?)" \| (.+?) \|$/gm)];
        expect(rows.length, "假阳性表没解析出来").toBeGreaterThanOrEqual(4);
        for (const r of rows) {
            expect(r[2], `假阳性类「${r[1]}」没说闸怎么抓`).toMatch(/[Rr]equires quoting/);
        }
    });
});

describe("分类闸：抑制条不能变成无条件禁言", () => {
    test("列了那几类假问题", () => {
        for (const item of [
            "Redundancy that is harmless and aids readability",
            "This assertion could be tighter",
            "Consistency-only changes",
            "Harmless no-ops",
        ]) {
            expect(suppressions, `少了「${item}」`).toContain(item);
        }
    });

    test("最常犯的一条在：diff 后面已经改掉的别报", () => {
        expect(suppressions).toMatch(/Anything the diff already addresses/);
        expect(suppressions, "没要求读完整个 diff").toMatch(/Read the FULL diff before writing a finding/);
    });

    test("每条都带成立条件 —— 少了条件就成了无条件禁言", () => {
        // 举例:"守卫永远不会触发"若没有"删掉它没有可观察差别"这个条件,
        // 一个**因为写错了**所以永不触发的守卫(真 bug)就会被这条压掉。
        for (const [item, cond] of [
            ["冗余", "harmless"],
            ["断言可以更严", "already covers the behaviour"],
            ["纯对齐邻近写法", "no behavioural difference"],
            ["不可达边界", "cannot occur"],
            ["无害空操作", "removing it changes nothing observable"],
        ] as const) {
            expect(suppressions, `「${item}」那条的成立条件不见了`).toContain(cond);
        }
    });

    test("留了逃生口：条件不成立时照报，并说清凭什么不一样", () => {
        // 这段没了,整张清单就从"带条件的抑制"退化成"这几类一律不许提"。
        // 头一句最要紧:它是**宣告这张清单本身是有条件的**那句 —— 只留下面的
        // "报它"而没有这句,读者不知道上面每条都挂着条件。
        expect(suppressions, "没有宣告这张清单是带条件的")
            .toMatch(/Each item above carries its own condition/);
        expect(suppressions).toMatch(/it is not a suppression: report it/);
        expect(suppressions).toMatch(/say what makes this\s*instance different/);
        expect(suppressions, "没举反例(冗余藏了真 bug / 边界其实可达)").toMatch(
            /the redundancy hides a real bug|the edge case IS\s*reachable/);
    });

    test("说明了为什么要抑制（发现会驱动裁决）", () => {
        // 不写清代价,后人会觉得这清单是在纵容问题而删掉它。
        expect(suppressions).toMatch(/findings drive the verdict/);
        expect(suppressions).toMatch(/turn a clean diff into a blocked one/);
    });
});

describe("接线：规则要排在「露给用户」那一步之前", () => {
    /**
     * 规矩晚于发现产出就等于没有。露给用户的那一步是 Fix-First
     * （review 的 2.5、ship 的 Fix-First 循环），不是内部记录候选那一步 ——
     * 闸自己写的是 "promoted to the report"，promote 不是 record。
     */
    const HEAD = "**Suppressions — these are NOT findings. Do not report them.**";

    test("review：抑制条 → 信心校准 → 2.5 Fix-First", () => {
        const t = read("skills/review/SKILL.md");
        const sup = t.indexOf(HEAD);
        const cal = t.indexOf("## Confidence Calibration");
        const emit = t.indexOf("### 2.5 Fix-First Review");
        for (const [n, i] of [["抑制条", sup], ["信心校准", cal], ["2.5 Fix-First", emit]] as const) {
            expect(i, `review/SKILL.md 里找不到${n}`).toBeGreaterThan(-1);
        }
        expect(sup, "抑制条排到了信心校准后面").toBeLessThan(cal);
        expect(cal, "信心校准排到了 2.5 后面 —— 发现已经露出去了才讲规矩").toBeLessThan(emit);
    });

    test("ship：抑制条 → 信心校准 → 进入 Fix-First", () => {
        const t = read("skills/ship/sections/pre-merge-review.md");
        const sup = t.indexOf(HEAD);
        const cal = t.indexOf("## Confidence Calibration");
        const emit = t.indexOf("before they enter Fix-First");
        for (const [n, i] of [["抑制条", sup], ["信心校准", cal], ["进入 Fix-First", emit]] as const) {
            expect(i, `pre-merge-review.md 里找不到${n}`).toBeGreaterThan(-1);
        }
        expect(sup).toBeLessThan(cal);
        expect(cal).toBeLessThan(emit);
    });

    test("抑制条只给出发现的那两处；implement 不带", () => {
        // implement 产出代码不产出发现,无从抑制 —— 带上只是白占 token,
        // 更糟的是会让写码侧误以为"这几类问题不用管"。
        expect(read("skills/review/SKILL.md")).toContain(HEAD);
        expect(read("skills/ship/sections/pre-merge-review.md")).toContain(HEAD);
        expect(read("skills/implement/SKILL.md"), "implement 不该带抑制条").not.toContain(HEAD);
    });
});

describe("一处写、多处用：各消费方拿到的逐字相同", () => {
    const SUPPRESSION_SITES = [
        "skills/review/SKILL.md",
        "skills/ship/sections/pre-merge-review.md",
    ];
    const CALIBRATION_SITES = [
        "skills/review/SKILL.md",
        "skills/ship/sections/pre-merge-review.md",
        "skills/plan-review/sections/review-sections.md",
        "skills/plan-eng-review/sections/review-sections.md",
    ];

    test("两处抑制条与生成器逐字相同", () => {
        for (const rel of SUPPRESSION_SITES) {
            expect(read(rel), `${rel} 的抑制条与生成器不一致`).toContain(suppressions);
        }
    });

    test("四处信心校准与生成器逐字相同", () => {
        // 一处漂了就会出现"同一条未核实发现,review 压住、plan-review 放出"。
        for (const rel of CALIBRATION_SITES) {
            expect(read(rel), `${rel} 的信心校准与生成器不一致`).toContain(calibration);
        }
    });

    test("两个生成器文件头列的消费方与实际接线对得上", () => {
        // 名单错了会让后人去错的文件里找,或以为某个 skill 没接上。
        const supSrc = read("scripts/resolvers/gen-review-suppressions.ts");
        for (const name of ["review", "ship"]) {
            expect(supSrc, `抑制条的消费方名单里没有 ${name}`).toMatch(new RegExp(`- ${name}\\b`));
        }
        expect(supSrc, "没说明 implement 为什么不带").toMatch(/implement.*不带|不带.*implement/s);

        const calSrc = read("scripts/resolvers/gen-confidence-calibration.ts");
        expect(calSrc).toMatch(/review \/ plan-review \/ plan-eng-review \/ ship/);
    });
});

/*
 * 与上游比对（2026-08-06）：gstack `review/checklist.md:170-180` 有 9 条抑制项，
 * parax 有 8 条。缺的第 9 条是**有意不要的**，不是抄漏。
 */
describe("★ 有意不抄上游第 9 条：不许让评审对「守卫被调松」闭嘴", () => {
    test("★ 抑制清单里没有「实测调出来的阈值别报」这一条", () => {
        // gstack 那条针对的是它 eval harness 的经验阈值。parax 的同类数字是
        // **守卫上限**（maxSizeRatio / 目录 token 7000 / 信心档位 / 覆盖棘轮），
        // 而本仓明写「禁止的是调高上限让它过」（helpers/parity-baseline.ts:35）。
        // 抄了那条，等于让评审对「有人偷偷把守卫调松」闭嘴 ——
        // 那正是这些上限存在的理由。
        const f = suppressions.replace(/\s+/g, " ");
        for (const bad of ["tuned empirically", "threshold changes", "max_actionable"]) {
            expect(f, `抑制清单里出现了「${bad}」—— 上游第 9 条被补进来了，那条不该要`)
                .not.toContain(bad);
        }
    });

    test("★ 但「给阈值加注释」那条要在 —— 那是另一回事", () => {
        // 别把两条搞混：「解释这个常数为什么选它」该压（注释会烂），
        // 「有人改了这个上限」不该压（那是要看的）。
        expect(suppressions.replace(/\s+/g, " "))
            .toContain("Add a comment explaining why this threshold/constant was chosen");
    });
});
