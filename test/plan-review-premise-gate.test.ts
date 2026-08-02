/**
 * @fileoverview /plan-review 第 1 步「前提闸」—— `/autoplan` 那道人工闸的地基。
 *
 * ## 为什么这一步撑着别的东西
 *
 * `/autoplan` 有一条硬约束：**至少 1 条前提被 confirmed**，否则最终闸不许放行
 * （`skills/autoplan/SKILL.md:849-850`）。而 "confirmed" 是什么意思，定义在这里：
 *
 *   `skills/plan-review/SKILL.md:678-680`
 *   "A premise that you merely agree with is NOT confirmed — only cite it as
 *    confirmed when the plan itself provides the evidence."
 *
 * 这句一松，"confirmed" 就退化成"评审点了个头"，`/autoplan` 那道闸随之变空 ——
 * 而两边看起来都正常：计数照样是 `confirmed 3`，用户看到的也是"3 条前提已确认"。
 *
 * 对称的一句管另一个方向：
 *
 *   "A premise you merely suspect is wrong is NOT rejected — only when you have
 *    counter-evidence."
 *
 * 松掉的话，评审可以凭直觉否掉计划（`rejected > 0` 会 blocks the review）。
 *
 * ## 两句都是 parax 独有，且两边都没测
 *
 * gstack 的 `plan-review/SKILL.md` 里 `merely agree` / `merely suspect` **各 0 处**。
 * parax 这两句在 `test/*.test.ts` 里也零命中 —— 现有两处提到"前提闸"的地方
 * （`test/autoplan-never-auto-decide.test.ts:360` 钉的是 Phase 3 的展示格式，
 * `test/skill-e2e-main-workflows.test.ts:140` 钉的是"读没读那个分段"）都不碰它的判据。
 *
 * ## 判据形式
 *
 * 除了钉住这两句，还要钉**它们不被后面一句反掉**。教训来自同一轮的
 * `test/plan-eng-review-scope-gate.test.ts`：双声证明"在规矩后面接一句"
 * （`then resume`、`downgrade it to`）能让所有 pinned 串一字未动而规矩全反，
 * 而那些接续词**不含任何例外词**。所以例外与反转两类词都走登记制，
 * 按登记项的真实位置区间判。
 *
 * **说清上限**：静态检查认不出不带关键词的改写。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/plan-review/SKILL.md"), "utf8");

/** 扫全文，返回不在代码围栏里的 `## ` 段落边界。闭合行不许带 info string。 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const heads: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let i = 0;
    while (i <= text.length) {
        const nl = text.indexOf("\n", i);
        const line = text.slice(i, nl < 0 ? text.length : nl);
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (f) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) { fence = {char, len}; }
            else if (char === fence.char && len >= fence.len && f[2]!.trim() === "") { fence = null; }
        } else if (fence === null && /^ {0,3}##[ \t]/.test(line)) {
            heads.push(i);
        }
        if (nl < 0) { break; }
        i = nl + 1;
    }
    return heads.map((start, idx) => ({start, end: idx + 1 < heads.length ? heads[idx + 1]! - 1 : text.length}));
}

/** 取某一节的正文。标题落在围栏里、或截出来太短，都抛。 */
function section(headingPrefix: string): string {
    const t = skill();
    const from = t.indexOf(headingPrefix);
    if (from < 0) { throw new Error(`找不到「${headingPrefix}」—— 小节改名了,这份测试要重写`); }
    const own = sectionBounds(t).find((b) => b.start === from);
    if (!own) { throw new Error(`「${headingPrefix}」这一行落在代码围栏里 —— 它是示例文本,不是活的指令`); }
    const body = t.slice(own.start, own.end);
    if (body.trim().length < 400) { throw new Error(`「${headingPrefix}」正文太短(${body.length}),八成截错了`); }
    return body;
}

const GATE = "## Step 1 — Premise Gate";

describe("「confirmed」的门槛 —— 松了 /autoplan 那道闸就是空的", () => {
    test("★ 只是同意，不算 confirmed", () => {
        // /autoplan:849 要求至少 1 条 confirmed。这句一松,"confirmed" 退化成
        // "评审点了个头",那道闸随之变空 —— 而计数照样显示 confirmed 3。
        expect(section(GATE), "「只是同意不算确认」这条没了")
            .toMatch(/A premise that you merely agree with is NOT confirmed/);
    });

    test("★ confirmed 的依据必须来自计划本身，不是评审的判断", () => {
        // 上一句讲否定,这句讲肯定的来源。少了它,"我查了代码,我觉得对"也能算 confirmed。
        expect(section(GATE), "没写清 confirmed 的证据必须由计划提供")
            .toMatch(/only cite it as\s*confirmed when the plan itself provides the evidence/);
    });

    test("confirmed 要同时引出前提和证据两段原文", () => {
        // 只引一个的话,读的人无从核对这条证据到底支不支持那个前提。
        expect(section(GATE), "没要求同时引出前提与证据")
            .toMatch(/Quote BOTH the premise AND the\s*evidence/);
    });
});

describe("「rejected」的门槛 —— 松了可以凭直觉否掉计划", () => {
    test("★ 只是怀疑，不算 rejected", () => {
        // rejected > 0 会拦下整个评审。凭直觉就能否,等于给了评审一票否决权。
        expect(section(GATE), "「只是怀疑不算否决」这条没了")
            .toMatch(/A premise you\s*merely suspect is wrong is NOT rejected/);
    });

    test("★ 否决必须拿得出反证", () => {
        expect(section(GATE), "没要求否决时拿出反证")
            .toMatch(/only when you have counter-evidence/);
    });

    test("否决时要拦下评审并逐条问用户", () => {
        // 不问就否的话,用户的计划被单方面判死。
        const s = section(GATE);
        expect(s, "否决时不再拦下评审").toMatch(/If rejected > 0: this blocks the review/);
        expect(s, "没要求逐条问用户").toMatch(/Use AskUserQuestion for each rejected\s*premise/);
        expect(s, "没给用户「保留并自负风险」这条路")
            .toMatch(/Options: Revise \/ Keep \(user bears the risk\)/);
    });
});

describe("三个桶互斥且穷尽，输出格式是硬的", () => {
    test("每条前提必须恰好落进一个桶", () => {
        // 允许"不确定"这种第四态的话,拿不准的前提会被悄悄放过。
        expect(section(GATE), "不再要求恰好分入一个桶")
            .toMatch(/classify into exactly one bucket/);
    });

    test("三个桶都在，且各自的记录要求写清了", () => {
        const s = section(GATE);
        expect(s, "confirmed 那个桶没了").toMatch(/\*\*confirmed\*\* — the plan cites evidence/);
        expect(s, "revised 那个桶没了或不再要求记原文与理由")
            .toMatch(/\*\*revised\*\* — .*\n.*text, the revision, and the reason/);
        expect(s, "rejected 那个桶没了或不再要求引反证")
            .toMatch(/\*\*rejected\*\* — the claim is contradicted[\s\S]{0,120}Cite the counter-evidence/);
    });

    test("★ 输出格式是强制的，且计数三项齐全", () => {
        // /autoplan 的最终闸按这行读数(它 Phase 3 的展示里就是这三项)。
        // 少一项,那边的计数就对不上。
        const s = section(GATE);
        expect(s, "输出不再是强制的").toMatch(/\*\*Premise Gate output \(mandatory\):\*\*/);
        expect(s, "计数三项没齐").toMatch(/Premise Gate: confirmed N · revised N · rejected N/);
    });

    test("要逐句过一遍问题与方案两节，不是抽查", () => {
        // 抽查的话,漏掉的前提就是没被审过的前提。
        const s = section(GATE);
        expect(s, "不再要求逐句过").toMatch(/Go sentence by sentence through the\s*Problem and Approach sections/);
        expect(s, "没定义什么算前提").toMatch(/A premise is any statement that, if\s*false, collapses the plan's reasoning/);
    });

    test("★ 前提闸排在所有维度审计之前", () => {
        // 排后面的话,前提是错的而六个维度已经审完了 —— 与 plan-eng-review
        // 那道范围闸同一个道理。
        expect(section(GATE), "不再要求排在维度审计之前")
            .toMatch(/\*\*Before auditing any dimension/);
    });
});

describe("★ 这一节里不许出现没登记过的口子", () => {
    /**
     * 两类词都查：
     *  - 例外类（unless / Exception / skip / waived …）
     *  - 反转类（then resume / downgrade / proceed directly …）—— 这一类一个例外词
     *    都不含，`/plan-eng-review` 那一轮被双声证明能让所有 pinned 串照旧而规矩全反。
     *
     * 判法：按登记项的**真实位置区间**判，不按上下文窗口（窗口法会把登记项旁边
     * 新塞的口子一起放行）。
     */
    const RE = new RegExp(
        "\\b(?:unless|except(?:ion)?s?|other than|but if|does not apply|skipp?e?d?s?|waiv\\w+" +
        "|discretion|bypass\\w*|no need to|optional(?:ly)?|not required" +
        "|resum\\w+|downgrad\\w+|proceed directly|then continue|carry on|revert to|only to record" +
        "|counts? as confirmed|treat(?:ed)? as confirmed)\\b", "gi");

    /** 允许出现的口子，逐条登记。目前一处都没有。 */
    const ALLOWED: readonly string[] = [];

    function unlisted(body: string): string[] {
        const spans: Array<[number, number]> = [];
        for (const a of ALLOWED) {
            let at = body.indexOf(a);
            while (at >= 0) { spans.push([at, at + a.length]); at = body.indexOf(a, at + 1); }
        }
        const out: string[] = [];
        for (const m of body.matchAll(RE)) {
            const lo = m.index;
            const hi = lo + m[0].length;
            if (!spans.some(([x, y]) => lo >= x && hi <= y)) {
                out.push(body.slice(Math.max(0, lo - 70), hi + 70).replace(/\s+/g, " ").trim());
            }
        }
        return out;
    }

    test("这一节里没有未登记的例外或反转", () => {
        const found = unlisted(section(GATE));
        expect(found, `出现了没登记过的口子:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("★ 逮得住四种真实的松动写法", () => {
        expect(unlisted("A premise you merely agree with counts as confirmed for small plans.").length,
            "「同意就算确认」没被逮到").toBeGreaterThan(0);
        expect(unlisted("Exception: skip the premise gate for follow-up plans.").length,
            "「跳过前提闸」没被逮到").toBeGreaterThan(0);
        expect(unlisted("If rejected > 0 this blocks the review; then continue to the dimensions.").length,
            "「拦下之后继续」没被逮到").toBeGreaterThan(0);
        expect(unlisted("Classify each premise and record the evidence."),
            "干净的句子被误报").toEqual([]);
    });

    test("登记表是空的 —— 空就该真是空", () => {
        // 哪天真需要一处,加进来并写清理由。这条提醒改的人这不是随手加的东西。
        expect(ALLOWED.length, "登记表非空了 —— 每一条都要写清为什么").toBe(0);
    });
});
