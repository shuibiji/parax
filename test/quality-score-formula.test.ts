/**
 * @fileoverview 质量分公式：唯一一个带真常数的打分机制，此前零覆盖。
 *
 * 每轮 `/review` 给这次评审打一个分，写进账本，之后显示成 `quality 7.5/10`。
 * 公式在 `scripts/resolvers/gen-review-parallel-checklists.ts:301`：
 *
 *     quality_score = max(0, 10 - (critical_count * 2 + informational_count * 0.5))
 *
 * 写这份之前，把 `* 2` 改成 `* 99`、把 `max(0` 改成 `max(1`、
 * 甚至**整条公式删掉**，全量 1286 条测试**一条都不红** —— 没人守着它。
 *
 * ## 断言方式：把常数解析出来真算，不比字面量
 *
 * 比字面量的话，公式改个写法（比如 `10 - critical*2 - info*0.5`，等价）就会假红，
 * 而权重被悄悄对调（严重扣 0.5、提示扣 2）却比得过 —— 那才是真错：
 * 一个安全漏洞比一条拼写建议扣得还少，这个分就完全反了。
 * 所以这里解析出四个常数，再拿它算几组输入。
 *
 * ## 顺带修掉的一处矛盾
 *
 * `skills/review/SKILL.md.tmpl:450` 原本写 `PR quality score (1-10)`，
 * 但公式下限是 **0**（5 条严重就是 `10 - 5*2 = 0`）。
 *
 * 判据不是我拍的：公式写的是 `max(0, …)` 而不是 `max(1, …)` —— 作者本来就知道能到 0；
 * 且上游 gstack 自己的设计文档 `docs/designs/SELF_LEARNING_V0.md:116` 写的就是
 * `PR quality score (0-10)`。所以 `(1-10)` 是本项目自己写错的，改成 `(0-10)`。
 *
 * 目前无人校验这个字段（`bin/parax-review-log.ts` 里一次都没出现），所以旧文本
 * 还没造成运行时故障；但**一旦有人照 "1-10" 加校验，0 分那条会被拒**，
 * 而 0 分正是最烂的那次评审、最该留下的记录。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

const reviewProse = genReviewParallelChecklists("review");
const shipProse = genReviewParallelChecklists("ship");

interface Formula {
    /** 下限，`max(<floor>, …)`。 */
    floor: number;
    /** 满分基数。 */
    base: number;
    /** 每条 CRITICAL 扣多少。 */
    criticalWeight: number;
    /** 每条 INFORMATIONAL 扣多少。 */
    infoWeight: number;
}

const FORMULA_RE =
    /quality_score = max\((\d+(?:\.\d+)?), (\d+(?:\.\d+)?) - \(critical_count \* (\d+(?:\.\d+)?) \+ informational_count \* (\d+(?:\.\d+)?)\)\)/;

function parseFormula(text: string): Formula | undefined {
    const m = FORMULA_RE.exec(text);
    return m === null ? undefined : {
        floor: Number(m[1]),
        base: Number(m[2]),
        criticalWeight: Number(m[3]),
        infoWeight: Number(m[4]),
    };
}

/** 按解析出的常数真算一遍。 */
function score(f: Formula, critical: number, info: number): number {
    return Math.max(f.floor, f.base - (critical * f.criticalWeight + info * f.infoWeight));
}

describe("公式的四个常数", () => {
    test("解析得出公式（解析不出的话下面全是空转）", () => {
        expect(parseFormula(reviewProse), "公式不见了或形状变了").toBeDefined();
    });

    test("满分 10、严重扣 2、提示扣 0.5、下限 0", () => {
        const f = parseFormula(reviewProse)!;
        expect(f.base, "满分基数变了").toBe(10);
        expect(f.criticalWeight, "每条严重扣的分变了").toBe(2);
        expect(f.infoWeight, "每条提示扣的分变了").toBe(0.5);
        expect(f.floor, "下限变了").toBe(0);
    });

    test("严重必须比提示扣得多（对调了这个分就完全反了）", () => {
        // 权重对调的话,一个安全漏洞比一条拼写建议扣得还少 —— 比字面量的断言
        // 抓不到这种"改了写法但等价"与"悄悄对调"的区别,所以这条单独立。
        const f = parseFormula(reviewProse)!;
        expect(f.criticalWeight).toBeGreaterThan(f.infoWeight);
    });

    test("散文里的口头说明与公式常数一致", () => {
        // 公式和它下面那句人话说的不是一回事的话,模型照哪个算都有据可依。
        const f = parseFormula(reviewProse)!;
        expect(reviewProse).toContain(`Each CRITICAL subtracts ${f.criticalWeight}`);
        expect(reviewProse).toContain(`each INFORMATIONAL subtracts ${f.infoWeight}`);
        expect(reviewProse).toContain(`Cap at ${f.base}`);
    });
});

describe("拿常数真算几组", () => {
    const f = (): Formula => parseFormula(reviewProse)!;

    test("零发现 = 满分", () => {
        expect(score(f(), 0, 0)).toBe(10);
    });

    test("一条严重 = 8；两条提示 = 9", () => {
        expect(score(f(), 1, 0)).toBe(8);
        expect(score(f(), 0, 2)).toBe(9);
    });

    test("混合：1 严重 + 2 提示 = 7", () => {
        expect(score(f(), 1, 2)).toBe(7);
    });

    test("扣穿了停在下限，不出负数", () => {
        // 没有 max() 的话 20 条严重会算出 -30,写进账本就是个荒唐值。
        expect(score(f(), 5, 0)).toBe(0);
        expect(score(f(), 20, 0)).toBe(0);
    });

    test("永远不超过满分", () => {
        for (let c = 0; c <= 6; c += 1) {
            for (let i = 0; i <= 6; i += 1) {
                expect(score(f(), c, i)).toBeLessThanOrEqual(f().base);
            }
        }
    });
});

describe("★ 账本里声明的范围，必须与公式真能算出的范围一致", () => {
    /**
     * 这是本份的核心。范围声明与公式是**分开写**的两处，分别改都不会报错。
     *
     * 原本声明 `(1-10)`，而公式下限是 0 —— 5 条严重就算出 0，落在声明之外。
     * 现在没人校验这个字段（`bin/parax-review-log.ts` 全文没有 quality_score），
     * 所以还没出故障；**但谁照着声明加了校验，0 分那条就会被拒**，
     * 而那正是最烂的一次评审、最该留下的记录。
     */
    test("声明的范围解析得出来", () => {
        const m = /`quality_score` is the PR quality score \((\d+)-(\d+)\)/.exec(read("skills/review/SKILL.md"));
        expect(m, "账本字段说明里的范围声明不见了").not.toBeNull();
    });

    test("声明的下限 = 公式下限，声明的上限 = 公式满分", () => {
        const f = parseFormula(reviewProse)!;
        const m = /`quality_score` is the PR quality score \((\d+)-(\d+)\)/.exec(read("skills/review/SKILL.md"))!;
        expect(Number(m[1]), `声明下限 ${m[1]}，但 ${5} 条严重就能算出 ${score(f, 5, 0)}`).toBe(f.floor);
        expect(Number(m[2]), "声明上限与公式满分不一致").toBe(f.base);
    });

    test("公式能算出的每个值都落在声明范围内", () => {
        // 上一条比端点,这条穷举一遍 —— 端点对了中间也可能因为改了权重而越界。
        const f = parseFormula(reviewProse)!;
        const m = /`quality_score` is the PR quality score \((\d+)-(\d+)\)/.exec(read("skills/review/SKILL.md"))!;
        const [lo, hi] = [Number(m[1]), Number(m[2])];
        for (let c = 0; c <= 10; c += 1) {
            for (let i = 0; i <= 10; i += 1) {
                const s = score(f, c, i);
                expect(s, `${c} 严重 + ${i} 提示 = ${s}，超出声明的 ${lo}-${hi}`).toBeGreaterThanOrEqual(lo);
                expect(s).toBeLessThanOrEqual(hi);
            }
        }
    });
});

describe("计分口径：只算这一轮清单的发现", () => {
    test("明写了别的来源不进这个分", () => {
        // 少了这条,批判性通读/补漏扫描/范围漂移/完成度审计/对抗评审的发现会被
        // 一起算进来 —— 同一批问题在几处重复扣分,分数失真且无法跨轮比较。
        expect(reviewProse).toMatch(/from THIS checklist round's merged findings ONLY/);
        for (const src of ["critical pass", "gap sweep", "scope-drift", "completion-audit", "adversarial"]) {
            expect(reviewProse, `没点名「${src}」是独立来源`).toContain(src);
        }
        expect(reviewProse).toMatch(/they feed Fix-First and the verdict gate, never\s*this score/);
    });

    test("压根没跑清单那轮 → 10.0，而不是 0", () => {
        // 写成 0 的话,"没问题"和"问题最多"会拿到同一个分。
        expect(reviewProse).toMatch(/\*\*No checklist round ran\*\*/);
        expect(reviewProse).toMatch(/→ `quality_score = 10\.0`/);
    });

    test("算完要落账", () => {
        expect(reviewProse).toMatch(/Record this in the review ledger record's `quality_score` field/);
    });
});

describe("两个消费方拿到的公式相同，且都真写进账本", () => {
    test("review 与 ship 的公式常数逐个相同", () => {
        const a = parseFormula(reviewProse)!;
        const b = parseFormula(shipProse);
        expect(b, "ship 那份里没有公式").toBeDefined();
        expect(b, "两处公式的常数不一致 —— 同一份代码两条流程会打出不同的分").toEqual(a);
    });

    test("两处产物都带这条公式", () => {
        for (const rel of ["skills/review/SKILL.md", "skills/ship/sections/pre-merge-review.md"]) {
            expect(read(rel), `${rel} 里没有质量分公式`).toMatch(FORMULA_RE);
        }
    });

    test("两处的落账语句里都带 quality_score 字段", () => {
        // 算了不写等于没算 —— 后面的报告读的是账本。
        for (const rel of ["skills/review/SKILL.md", "skills/ship/sections/pre-merge-review.md"]) {
            expect(read(rel), `${rel} 的落账 JSON 里没有 quality_score`).toMatch(/"quality_score":/);
        }
    });

    test("读端确实会把它显示出来（算了有人看）", () => {
        expect(read("scripts/resolvers/gen-plan-file-review-report.ts"))
            .toMatch(/quality \{quality_score\}\/10/);
    });
});
