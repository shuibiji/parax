/**
 * @fileoverview 业务接线：台账里每一种记录，写端与读端必须对得上。
 *
 * 台账 `{branch}-reviews.jsonl` 是下游判断"这轮评审过没过"的**唯一依据**
 * （`gen-parax-review-log.ts:5-7`：写给人看的 REPORT 不参与任何机器判定）。
 * 命令行只校验 JSON 语法 —— 它自己的散文就这么写着："That check is syntax-only"。
 * 字段语义没有任何代码把关，全靠写端和读端的散文口径一致。
 *
 * 所以这里守两个方向：
 *  - **写了没人读** → 数据是死的。要么补读端，要么在下面的 AUDIT_ONLY 里显式声明
 *    "只留痕"，别让散文对模型许一个不存在的机制。
 *  - **读的 type 没人写** → 那道闸永远不触发，而它看起来是在工作的。
 *
 * 这一条抓到过真问题：`type:"ship"` 的记录散文原本说 "so later sessions can track
 * trends"，实查没有任何技能消费 `coverage_pct` / `plan_items_done` /
 * `verification_result`，仪表盘也只认 `"review"`。措辞已改准，类型入 AUDIT_ONLY。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 只留痕、当前无自动消费方的记录类型。
 * 往这里加一条 = 承认"写了没人读"，并且必须同时把散文里的理由改成留痕口径 ——
 * 下面有一条测试盯着这件事。
 */

function products(): string[] {
    return [
        ...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT}),
    ].sort();
}

const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

/** 写端：`echo '{"type":"X",…}' | … parax-review-log.ts write` 附近的 type 值。 */
function writtenTypes(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const rel of products()) {
        const text = read(rel);
        for (const m of text.matchAll(/"type"\s*:\s*"([a-z-]+)"/g)) {
            const near = text.slice(Math.max(0, m.index - 400), m.index + 500);
            if (!near.includes("parax-review-log.ts write")) continue;
            if (!out.has(m[1]!)) out.set(m[1]!, new Set());
            out.get(m[1]!)!.add(rel.split("/")[1]!);
        }
    }
    return out;
}

/**
 * 台账每种记录的读端登记。**显式登记，不靠正则推断** —— 推断在短名字上会误伤：
 * "review" 这个词产物里到处都有，随便一处离 "audit-trail-only" 近了就被误判成只留痕。
 *
 * `readers` 为空 = 只留痕（当前没有任何消费方）。这一栏为空的，必须同时在散文里
 * 对模型讲清"写了没人用" —— 下面有测试盯着。
 */
const LEDGER_TYPES: Record<string, {readers: string[]; note?: string}> = {
    "plan-review": {readers: ["implement", "codex", "dashboard"]},
    "plan-design-review": {readers: ["dashboard"]},
    "design-review": {readers: ["dashboard"]},
    "design-review-lite": {readers: ["dashboard"]},
    "plan-eng-review": {readers: ["implement", "codex", "dashboard"]},
    "plan-case": {readers: [], note: "Audit history only; downstream reads the selected plan itself"},
    "qa": {readers: ["review"]},
    "review": {readers: ["ship", "codex", "dashboard"]},
    "codex-review": {readers: ["codex", "dashboard"]},
    "outside-voice": {readers: ["dashboard"], note: "无 plan 字段，仪表盘按分支取最近一条"},
    "adversarial-review": {readers: ["dashboard"], note: "同上，仪表盘 unfiltered 取最近"},
    "ship": {readers: [], note: "只留痕：coverage_pct / plan_items_* / verification_result 无人消费"},
    "autoplan-voices": {readers: [], note: "仪表盘自己写明 audit-trail-only、no consumer gates"},
};

/** 声明为只留痕的类型。 */
const AUDIT_ONLY = new Set(
    Object.entries(LEDGER_TYPES).filter(([, v]) => v.readers.length === 0).map(([k]) => k),
);

const WRITTEN = writtenTypes();

describe("台账记录类型：写端与读端对得上", () => {
    test("扫到了写入(判据没空转)", () => {
        expect(WRITTEN.size).toBeGreaterThan(4);
    });

    for (const [type, writers] of [...WRITTEN].sort()) {
        test(`${type}（${[...writers].sort().join("/")} 写）有读端或已声明只留痕`, () => {
            expect(
                LEDGER_TYPES[type] !== undefined,
                `台账类型 "${type}" 写了但没人读。要么补一个读端，要么加进 AUDIT_ONLY ` +
                    `并把散文里的理由改成留痕口径 —— 别让散文许一个不存在的机制。`,
            ).toBe(true);
        });
    }

    test("AUDIT_ONLY 里的类型必须确实没有读端（清完了要从名单里删）", () => {
        // 否则它成了永久豁免额度：以后真接上读端了，名单还挂着，下一处漂移就溜过去。
        const stale = [...AUDIT_ONLY].filter((t) => (LEDGER_TYPES[t]?.readers.length ?? 0) > 0);
        expect(stale.join(", "), "这些已经有读端了，把它们从 AUDIT_ONLY 删掉").toBe("");
    });

    test("AUDIT_ONLY 里每个类型都得有散文明说它只留痕", () => {
        // 不许名单悄悄变长：加一条就得同时在散文里对模型讲清"写了没人用"，
        // 否则散文仍在许一个不存在的机制，而测试反倒替它盖了章。
        //
        // 声明各在一处，措辞不同（都是原文）：
        //  - ship：Step 20 那段说 "no skill consumes these fields automatically today"
        //  - autoplan-voices：仪表盘说 "audit-trail-only ... no consumer gates on them"
        //  - plan-case：写入块说明它只记完成来源，implement 读取 case 文件本身
        const DECLARED: Record<string, {where: string; says: RegExp}> = {
            ship: {
                where: "skills/ship/SKILL.md",
                says: /no skill consumes these fields automatically today/,
            },
            "autoplan-voices": {
                where: "scripts/resolvers/gen-review-dashboard.ts",
                says: /audit-trail-only[\s\S]{0,200}no consumer gates on them/,
            },
            "plan-case": {
                where: "skills/plan-case/SKILL.md",
                says: /rows are audit history;[\s\S]{0,100}downstream skills read the selected plan itself/i,
            },
        };
        const missing: string[] = [];
        for (const t of AUDIT_ONLY) {
            const d = DECLARED[t];
            if (!d) {
                missing.push(`${t}（没登记声明在哪）`);
                continue;
            }
            if (!d.says.test(readFileSync(join(ROOT, d.where), "utf8"))) {
                missing.push(`${t}（${d.where} 里找不到那句声明）`);
            }
        }
        expect(missing.join(", "), "这些进了只留痕名单但散文没声明").toBe("");
    });

    test("AUDIT_ONLY 里的类型必须确实有人写（不写就该删掉这一条）", () => {
        const ghost = [...AUDIT_ONLY].filter((t) => !WRITTEN.has(t));
        expect(ghost.join(", "), "这些没人写，AUDIT_ONLY 里留着是死条目").toBe("");
    });
});

describe("只留痕的类型，散文不许承诺自动消费", () => {
    test("ship 指标那一步的措辞说明了没有自动消费方", () => {
        // 原措辞是 "so later sessions can track trends" —— 实查没有任何技能消费
        // coverage_pct / plan_items_done / verification_result，仪表盘也只认 "review"。
        // 那句话让模型以为写进去就会被用上。
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/no skill consumes these fields automatically today/);
        expect(text).not.toMatch(/so later sessions can track trends/);
    });
});

describe("台账写入的合同（写端散文自己立的规矩）", () => {
    /**
     * 写入那一段落在**分段文件** `sections/review-sections.md` 里，不在主 SKILL.md ——
     * 占位符 {{PARAX_REVIEW_LOG}} 写在 sections/review-sections.md.tmpl。
     * 去主文件里找会找不到，然后误判成"这段没了"。
     */
    const LEDGER_SECTION = ["plan-review", "plan-eng-review"].map(
        (s) => [s, `skills/${s}/sections/review-sections.md`] as const,
    );

    test("the CLI validates the plan basename while the instruction supplies the record", () => {
        for (const [skill, rel] of LEDGER_SECTION) {
            const text = read(rel);
            expect(text, `${skill} does not state the production basename validation`)
                .toMatch(/requires planning-review records to carry a valid\s+plan basename/);
            expect(text, `${skill} does not assign substitutions to the write step`)
                .toMatch(/All substituted fields remain this instruction's job/);
            expect(text).not.toContain("plan_body_sha256");
        }
    });

    test("台账没写成功就等于这轮评审没发生,散文必须这么说", () => {
        for (const [skill, rel] of LEDGER_SECTION) {
            expect(read(rel), `${skill} 少了"没落账等于没评审"这句`).toMatch(
                /an unlogged review equals an un-run review/,
            );
        }
    });

    test("下游读的是台账不是报告,两处都要写明", () => {
        for (const [skill, rel] of LEDGER_SECTION) {
            expect(read(rel), `${skill} 没写明下游读台账不读报告`).toMatch(
                /Downstream skills read the ledger record \(not the REPORT\)/,
            );
        }
    });
});
