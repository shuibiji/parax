/**
 * @fileoverview /plan-review 第 1 步「前提闸」—— `/autoplan` 那道人工闸的地基。
 *
 * ## 为什么这一步撑着别的东西
 *
 * `/autoplan` 有一条硬约束：**至少 1 条前提被 confirmed**，否则最终闸不许放行
 * （`skills/autoplan/SKILL.md:849-850`）。而 "confirmed" 是什么意思，定义在这里：
 *
 *   `skills/plan-review/SKILL.md:676-678`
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
    // **整行相等**,不是前缀:前缀匹配放得过 `## Step 1 — Premise Gate (advisory)`
    // —— 这道闸在读者真正看到的标题里被降级成"建议",而判据照样绿。
    const m0 = new RegExp(`^${headingPrefix.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(t);
    const from = m0 ? m0.index : -1;
    if (from < 0) { throw new Error(`找不到整行相等的「${headingPrefix}」—— 小节改名或被加了后缀`); }
    const own = sectionBounds(t).find((b) => b.start === from);
    if (!own) { throw new Error(`「${headingPrefix}」这一行落在代码围栏里 —— 它是示例文本,不是活的指令`); }
    const body = t.slice(own.start, own.end);
    if (body.trim().length < 400) { throw new Error(`「${headingPrefix}」正文太短(${body.length}),八成截错了`); }
    // **整节被围栏包起来也要发现** —— 把 Step 1 的正文整段裹进一个闭合的
    // ~~~~text 围栏,每条判据照样在文本里匹配到,而那些指令已经变成"示例",
    // 模型不会执行。sectionBounds 只跳过围栏里的**标题**,不管正文死活。
    const fenced = body.split("\n").slice(1).filter((l) => l.trim() !== "");
    const inFence = (() => {
        let f: {char: string; len: number} | null = null;
        let n = 0;
        for (const line of fenced) {
            const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
            if (m) {
                const c = m[1]![0]!; const L = m[1]!.length;
                if (f === null) { f = {char: c, len: L}; } 
                else if (c === f.char && L >= f.len && m[2]!.trim() === "") { f = null; }
                continue;
            }
            if (f !== null) { n++; }
        }
        return n;
    })();
    if (inFence > fenced.length * 0.5) {
        throw new Error(`「${headingPrefix}」正文有 ${inFence}/${fenced.length} 行在代码围栏里 —— 整节被变成了示例文本`);
    }
    return body;
}

const GATE = "## Step 1 — Premise Gate";

/**
 * 判据读的是**产物** `SKILL.md`。产物由模板生成，而单独跑这份测试时不会重建 ——
 * 于是改坏模板、还没重建，这份测试是绿的。项目的推送闸会跑 `build`，漂移是有界的，
 * 但这里再钉一道：模板里那几条关键规矩必须与产物一致。
 */
describe("模板与产物没有漂移", () => {
    const tmpl = (): string => readFileSync(join(REPO, "skills/plan-review/SKILL.md.tmpl"), "utf8");

    for (const rule of [
        "A premise that you merely agree with is NOT confirmed",
        "merely suspect is wrong is NOT rejected",
        "For EACH premise, classify into exactly one bucket",
        "If rejected > 0: this blocks the review",
        "A plan with zero premises is a wishlist, not an engineering plan",
    ]) {
        test(`模板里也有：${rule.slice(0, 34)}…`, () => {
            expect(tmpl(), `模板里没有这条 —— 产物与源已经分叉: ${rule}`).toContain(rule);
        });
    }
});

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

describe("零前提的计划要被当成硬伤，不是「没什么可说的」", () => {
    // 三条计数全为 0 时,`rejected == 0`,于是"否决就拦下"那条永远不触发 ——
    // 一份没有任何可检验主张的计划会安静走完前提闸。这一条是唯一拦它的。
    test("★ 三项全 0 → 要开一条 HIGH 级发现", () => {
        const s = section(GATE);
        expect(s, "「三项全 0」这条分支没了")
            .toMatch(/If confirmed == 0 AND revised == 0 AND rejected == 0/);
        expect(s, "没要求开发现,或级别被降了")
            .toMatch(/flag as a finding \(Direction dimension, HIGH severity\)/);
    });

    test("写清了为什么 —— 否则会被当成过严而删掉", () => {
        expect(section(GATE), "「零前提=愿望清单」那句没了")
            .toMatch(/A plan with zero premises is a wishlist, not an engineering plan/);
    });
});

describe("三个桶互斥且穷尽，输出格式是硬的", () => {
    test("每条前提必须恰好落进一个桶", () => {
        // 允许"不确定"这种第四态的话,拿不准的前提会被悄悄放过。
        const s = section(GATE);
        // 量词也要钉:"For EACH premise" 换成 "For important premises" 的话,
        // 不方便的前提直接从所有计数里消失,而"恰好一个桶"照样成立。
        expect(s, "不再要求恰好分入一个桶").toMatch(/For EACH premise, classify into exactly one bucket/);
        // **数量也要封顶** —— "恰好一个桶"只说互斥,没说有几个桶。加一个
        // `- **uncertain** — …它不进计数` 这样的第四态,该被否决的前提停在那里,
        // `rejected == 0`,于是什么都不拦,而上面那条照样绿。
        const buckets = s.split("\n").filter((l) => /^- \*\*[a-z-]+\*\* — /.test(l));
        expect(buckets.length, `桶的数量变成了 ${buckets.length} 个: ` +
            buckets.map((b) => /\*\*([a-z-]+)\*\*/.exec(b)?.[1]).join("/")).toBe(3);
    });

    test("三个桶都在，且各自的记录要求写清了", () => {
        const s = section(GATE);
        // **"支持该主张"这半句不能少** —— 加一句 "whether or not it supports the claim",
        // 一条不相干的引用就能产出 confirmed 1,直接解锁 /autoplan 那道闸。
        expect(s, "confirmed 那个桶没了,或不再要求证据支持该主张")
            .toMatch(/\*\*confirmed\*\* — the plan cites evidence[\s\S]{0,80}that supports the claim/);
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
        // **锚到行尾** —— 不锚的话追加一个 `· uncertain N` 照样过,而 /autoplan
        // Phase 3 的展示格式(test/autoplan-never-auto-decide.test.ts:360 钉着)
        // 没有这一格,两个技能的契约就此静默分叉。
        expect(s, "计数三项没齐或被追加了第四项")
            .toMatch(/^Premise Gate: confirmed N · revised N · rejected N$/m);
    });

    test("要逐句过一遍问题与方案两节，不是抽查", () => {
        // 抽查的话,漏掉的前提就是没被审过的前提。
        const s = section(GATE);
        expect(s, "不再要求逐句过").toMatch(/Go sentence by sentence through the\s*Problem and Approach sections/);
        expect(s, "没定义什么算前提").toMatch(/A premise is any statement that, if\s*false, collapses the plan's reasoning/);
    });

    test("★ 前提闸排在所有维度审计之前", () => {
        // 排后面的话,前提是错的而**七个**维度已经审完了(plan-review 是七维,
        // 六维是 plan-eng-review) —— 与 plan-eng-review
        // 那道范围闸同一个道理。
        const t = skill();
        expect(section(GATE), "不再要求排在维度审计之前")
            .toMatch(/\*\*Before auditing any dimension/);
        // **还要按位置比** —— 把整个 Step 1 挪到那条派发指针之后,散文仍写着
        // "Before auditing any dimension",而它已经排在"进入七维审计"那句后面了。
        const gate = t.indexOf(GATE);
        const dispatch = t.indexOf("> **STOP.** Before running the seven-dimension audit");
        expect(dispatch, "找不到七维审计的派发指针").toBeGreaterThan(-1);
        expect(dispatch, "前提闸排到了七维审计的派发之后 —— 顺序反了").toBeGreaterThan(gate);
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
        // `skip` 用 `\\w*` 展开 —— `skipp?e?d?s?` 认不得 `Skipping`,而
        // "Skipping this gate is fine for follow-up plans." 是最自然的写法。
        // 另补 override/drop/relax/ignore/omit/may —— 都实测过能穿过旧词表。
        "\\b(?:unless|except(?:ion)?s?|other than|but if|does not apply|skip\\w*|omit\\w*|forgo\\w*" +
        "|overrid\\w+|relax\\w*|ignor\\w+|drop(?:s|ped|ping)?|may |waiv\\w+" +
        "|discretion|bypass\\w*|no need to|optional(?:ly)?|not required" +
        // "then continue" 写死两个词 —— `and continue` / `continue with` / `continue anyway`
        // 全都穿得过。实测:"record the block and continue with the audit." 让 14 条全绿。
        "|resum\\w+|downgrad\\w+|proceed directly|(?:then|and) continue|continue (?:with|anyway)" +
        "|carry on|revert to|only to record" +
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
        // **自测用例不许照抄词表里的字面** —— 那样只证明"词表里有这一条",
        // 不证明这类写法被认得。下面四种是同一个绕过的不同说法。
        for (const probe of [
            "If rejected > 0 this blocks the review; then continue to the dimensions.",
            "record the block and continue with the audit.",
            "note it and continue anyway.",
            "Skipping this gate is fine for follow-up plans.",
            "The reviewer may override this bar when the plan is small.",
        ]) {
            expect(unlisted(probe).length, `认不出这种写法: ${probe}`).toBeGreaterThan(0);
        }
        expect(unlisted("Classify each premise and record the evidence."),
            "干净的句子被误报").toEqual([]);
    });

    test("登记表是空的 —— 空就该真是空", () => {
        // 哪天真需要一处,加进来并写清理由。这条提醒改的人这不是随手加的东西。
        expect(ALLOWED.length, "登记表非空了 —— 每一条都要写清为什么").toBe(0);
    });
});
