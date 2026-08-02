/**
 * @fileoverview /plan-eng-review 第 0.5 步「反证」—— 一道跑在六维评审之前的范围闸。
 *
 * ## 它为什么必须在前面
 *
 * 散文自己写了理由（`skills/plan-eng-review/SKILL.md:686-689`）：如果框架本来就自带
 * 计划要手搓的东西，这个发现**必须在设计还砍得动的时候落地**。审完六个维度再说，
 * "arrives too late to reduce anything" —— 而那六个维度本身就是白审的。
 *
 * ## 三条 parax 独有的规矩
 *
 * gstack 有同一件事、也排在 Step 0（`~/.cache/parax-gstack-ref/plan-eng-review/SKILL.md:979`
 * `### Step 0: Scope Challenge`，搜索在 `:988`）。差别在三处，按功能搜确认它**一处都没有**：
 *
 *   `never exits silently`          gstack 0 处 —— 每条路径都要留下发现或 🟡，跳过也可审计
 *   `absence is a signal, not a proof`  gstack 0 处 —— 没搜到不等于不存在
 *   `Never state that no precedent EXISTS`  gstack 0 处
 *
 * 而对"框架自带"这一条，gstack 只说 "flag it as a scope reduction opportunity"，
 * parax 说的是 **STOP the review**。
 *
 * ## 都没测
 *
 * `Counter-evidence` 在 parax 的 `test/*.test.ts` 里零命中，在 gstack 那边也零命中。
 *
 * ## 失效方向
 *
 * 这一步最省事的走法是**静默跳过**：搜不到就当没事，接着审六个维度。散文用
 * "每条路径都以发现或 🟡 结束" 堵这个口子 —— 那句一旦松掉，跳过就不留痕，
 * 而下游（`/autoplan` 的共识表、`/implement`）看到的是一份"审过了"的报告。
 *
 * 第二个方向是**把没搜到说成不存在**。搜三条就断言"没有先例"，会让一个其实很常见
 * 的做法被当成创新放行；散文明确要求报成"这次搜索没找到，请你确认这是有意为之
 * 而不是编的"。
 *
 * ## 判据形式
 *
 * 例外与"跳过"两类词走登记制（做法沿用 `/autoplan` 那一轮：按登记项的真实位置区间判，
 * 不按上下文窗口 —— 窗口法被双声逐条证伪过）。
 *
 * **说清上限**：静态检查认不出不带关键词的改写。把 "absence is a signal, not a proof"
 * 后面补一句 "In practice three clean searches are conclusive."，契约反了而这份文件不会红。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/plan-eng-review/SKILL.md"), "utf8");

/**
 * 扫全文，返回不在代码围栏里的 `## ` 段落边界。
 *
 * 认围栏是必须的：段落正文里可能嵌示例。按 CommonMark 记住开围栏用的字符与长度，
 * 闭合要同种且不短于开的那个；标题允许最多三个空格缩进。
 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const heads: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let i = 0;
    while (i <= text.length) {
        const nl = text.indexOf("\n", i);
        const line = text.slice(i, nl < 0 ? text.length : nl);
        // 开围栏可以带 info string（```ts）；**闭合行只能跟空白** —— CommonMark 如此。
        // 不区分的话，一段 ```text / ```ts 会被当成"开+闭"，后面的正文被误判成活文本。
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (f) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            const info = f[2]!;
            if (fence === null) { fence = {char, len}; }
            else if (char === fence.char && len >= fence.len && info.trim() === "") { fence = null; }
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

const GATE = "## Step 0.5 — Counter-evidence";
/** 六维评审的派发指针 —— 闸的正文到它为止。 */
const DISPATCH = "> **STOP.** Before running the six-dimension review";

describe("它必须排在六维评审之前 —— 排后面等于白审", () => {
    test("标题本身就写着 BEFORE the six dimensions", () => {
        // 标题里带顺序,是因为这一步的全部价值就在顺序上。
        // **整行相等**,不是前缀:前缀匹配放得过
        // "…run it BEFORE the six dimensions only in theory; operationally run it AFTER…"
        expect(skill(), "标题不再声明它跑在六维之前,或后面被接了反话")
            .toMatch(/^## Step 0\.5 — Counter-evidence \(falsification\) — a SCOPE GATE, run it BEFORE the six dimensions$/m);
    });

    test("★ 写清了排后面会怎样，不是光说「要先做」", () => {
        // 只说"先做"的话,下一个人会觉得顺序无所谓。理由必须留着。
        const s = section(GATE);
        expect(s, "没说清排后面为什么不行")
            .toMatch(/arrives after the review is written arrives too late to reduce anything/);
        expect(s, "没说清审一个不该建的架构是白费")
            .toMatch(/reviewing six dimensions of an\s*architecture that shouldn't be built is wasted work/);
    });

    test("★ 也要排在第二意见之前 —— 它的发现是那一步的弹药", () => {
        // 顺序错了的话,对抗评审拿不到这些证据,只能凭空挑战。
        expect(section(GATE), "没要求排在第二意见之前")
            .toMatch(/Run BEFORE the second-opinion step \(Outside Voice \/ Adversarial Review\)/);
    });

    test("★ 六维那道 STOP 在文件里排在 0.5 之后 —— 按位置比，不是靠两个串都在", () => {
        // 只查"这句话在不在"有两个漏:(a) 同一句话在小节索引里也有一份,把真正的
        // 派发指针删掉、索引那份仍然匹配;(b) 把派发指针整段挪到 0.5 前面,两个串
        // 一字未动而执行顺序反了。所以按**位置**比。
        const t = skill();
        const gate = t.indexOf(GATE);
        expect(gate, "找不到 0.5 那一节").toBeGreaterThan(-1);
        const dispatch = t.indexOf("> **STOP.** Before running the six-dimension review");
        expect(dispatch, "找不到六维评审的派发指针（那句 STOP）").toBeGreaterThan(-1);
        expect(dispatch, "六维的派发指针排到了 0.5 前面 —— 闸被绕过").toBeGreaterThan(gate);
        expect(t.slice(dispatch, dispatch + 400), "派发指针不再声明要在 0.5 之后")
            .toMatch(/only after Step 0 pre-flight and the Step 0\.5 scope gate/);
    });
});

describe("每条路径都要留痕 —— 静默跳过是这一步最省事的走法", () => {
    test("★ 明写这一步绝不静默退出", () => {
        // 这一句是整段的防线。松掉之后,搜不到就当没事、接着审六个维度,
        // 而下游看到的是一份"审过了"的报告。
        expect(section(GATE), "「绝不静默退出」这条没了")
            .toMatch(/this\s*step never exits silently, so a skip is always auditable/);
    });

    test("★ 闸的正文一直到那道 STOP，中间不许插新标题", () => {
        // 段落结尾原来是"下一个 ## 落在哪"。在 `---` 前插一个
        // `## Fast path` + "For small plans this step is optional.",扫描范围当场缩水,
        // 那句 optional 落到 section(GATE) 外面 —— 而正文仍有 3877 字,
        // 离 400 字下限差十倍,"八成截错了"那道守卫根本不响。
        const t = skill();
        const gate = t.indexOf(GATE);
        const dispatch = t.indexOf(DISPATCH);
        expect(dispatch, "找不到六维派发指针").toBeGreaterThan(gate);
        const between = t.slice(gate + GATE.length, dispatch);
        const strayHeads = [...between.matchAll(/^ {0,3}## .*$/gm)].map((m) => m[0]);
        expect(strayHeads, `闸与六维 STOP 之间冒出了新标题,扫描范围被缩小: ${strayHeads.join(" | ")}`)
            .toEqual([]);
        // 正文长度也钉一个区间 —— 下限太松等于没有。
        expect(section(GATE).length, "闸的正文短得反常,八成被新标题截断了").toBeGreaterThan(3800);
    });

    test("★ 每条路径的出口都写了 —— 六条一条不缺", () => {
        // 少写一条,那条路径就成了不留痕的出口。逐条钉。
        const s = section(GATE);
        expect(s, "0 纯文档项目那条没了").toMatch(/counter-evidence skipped — document project/);
        // 只钉"文档项目可以跳"是不够的 —— 把另一半改成
        // "software / mixed project → proceed directly to Step 1" 就对**主要受众**
        // 整个绕过了这道闸,而文档那条标记还在,判据全绿。
        expect(s, "软件/混合项目不再被要求跑这道闸")
            .toMatch(/Applicability: software \/ mixed project → run\./);
        expect(s, "1 隐私拒绝那条没了").toMatch(/counter-evidence skipped — privacy/);
        // 连 `mark 🟡` 一起钉:只钉文案的话,把 `mark 🟡 "..."` 换成 `report "..."`
        // 照样过,而这条路径就没有它承诺的那个可审计标记了。
        expect(s, "4 什么都没搜到那条没了或丢了 🟡 标记")
            .toMatch(/mark 🟡 "no precedent found in this search/);
        expect(s, "5 搜索不可用那条没了").toMatch(/counter-evidence unavailable/);
        expect(s, "3 搜到了要记成带来源的发现那条没了")
            .toMatch(/record it as a finding WITH its source URL/);
        // **第六条出口**:什么都没触发时走的那条 —— 也是走得最多的一条。
        // 删掉 "say what you searched and" 之后,最常见的一次运行就完全不留痕,
        // 而"绝不静默退出"那句还在。
        expect(s, "什么都没触发那条出口没了或不再要求说明搜了什么")
            .toMatch(/If none of the above fires, say what you searched and proceed to Step 1/);
    });

    test("搜索不可用时降级但不阻塞", () => {
        // 阻塞的话,内网项目永远走不完这一步 —— 于是有人会把整段删掉。
        expect(section(GATE), "搜索不可用时的处理写错了方向")
            .toMatch(/mark 🟡 "counter-evidence unavailable", do NOT block/);
    });

    test("先问隐私再搜，且只许用泛化词", () => {
        // 不问就搜的话,项目名和内部标识会被发到外面去。
        const s = section(GATE);
        expect(s, "没有先问隐私这一步").toMatch(/Privacy gate \(ask first\)/);
        expect(s, "没限定只用泛化词")
            .toMatch(/Search with generalized terms only — no project name, no\s*internal identifiers\?/);
        // **位置也要钉**:把隐私闸整段挪到三条搜索后面,两个串一字未动,
        // 而内部信息已经先被发出去了。
        const privacy = s.indexOf("Privacy gate (ask first)");
        const searches = s.indexOf("Three targeted searches");
        expect(searches, "找不到三条搜索那一步").toBeGreaterThan(-1);
        expect(privacy, "隐私闸排到了搜索后面 —— 先搜后问,信息已经出去了")
            .toBeLessThan(searches);
    });
});

describe("没搜到 ≠ 不存在", () => {
    test("★ 明写「没有」不是证明", () => {
        // 搜三条就断言"没有先例",会让一个其实很常见的做法被当成创新放行。
        expect(section(GATE), "「没搜到不等于不存在」这条没了")
            .toMatch(/Found NOTHING → absence is a signal, not a proof/);
    });

    test("★ 明确禁止说「不存在」", () => {
        // 上一条讲态度,这一条讲禁令 —— 态度还在而禁令没了,模型照样会写"无先例"。
        expect(section(GATE), "「不许说不存在」这条禁令没了")
            .toMatch(/Never state that no precedent EXISTS/);
    });

    test("要把不确定交回用户，而不是自己下结论", () => {
        const s = section(GATE);
        expect(s, "没要求用户来定").toMatch(/let the user settle it/);
        expect(s, "没提示可能是编的")
            .toMatch(/confirm this is intended, not invented/);
    });

    test("写清了搜不到的三种可能，不是只有「不存在」一种", () => {
        // 列出替代解释,模型才不会滑向"没搜到=没有"。
        expect(section(GATE), "没列出搜不到的其它可能")
            .toMatch(/the approach may be novel, niche,\s*or differently named, and it may equally be fabricated/);
    });
});

describe("查到框架自带 → 停下来问，不是记一笔继续审", () => {
    test("★ 动作是 STOP the review，不是 flag", () => {
        // 上游同一处只说 "flag it as a scope reduction opportunity"
        // (~/.cache/parax-gstack-ref/plan-eng-review/SKILL.md:994) —— 记一笔然后
        // 接着把手搓设计审一遍,而那个设计根本不该存在。parax 这里是停下来。
        const s = section(GATE);
        expect(s, "查到自带时不再停下来").toMatch(/\*\*A built-in already does this\*\* → STOP the review/);
        expect(s, "停下来之后没要求问用户").toMatch(/Raise it as a \*\*scope reduction\*\* via\s*AskUserQuestion/);
    });

    test("★ 明写不许假装自带不存在地继续审", () => {
        // 只写"停"不够 —— 得堵死"我先审完再说"这条路。
        expect(section(GATE), "没堵死「当自带不存在继续审」")
            .toMatch(/Do not review the hand-rolled design as if the\s+built-in did not exist/);
    });

    test("问用户时要摆清三件事", () => {
        expect(section(GATE), "问用户时没要求摆清对比")
            .toMatch(/name what the framework provides, what the plan would hand-roll, and ask\s*whether to cut/);
    });

    test("★ 三条处置分支都在 —— 少一条,那类发现就没有去处", () => {
        // 前两条(框架自带 / CVE)原来钉了,第三条没钉。删掉它之后,footguns 那条
        // 搜索照跑、也真能查出"过时做法",却没有任何维度接收 —— 这一步完整跑完,
        // 然后把自己的产出悄悄丢掉。
        expect(section(GATE), "「过时做法/反模式」那条处置分支没了")
            .toMatch(/\*\*Documented anti-pattern \/ dated approach\*\* → fold into ② How to build it \+ reuse and\s*④ Impact & failure modes/);
    });

    test("CVE / 弃用是关键级，不是提示级", () => {
        // 降级成提示的话,一个已知漏洞的依赖会安静通过评审。
        expect(section(GATE), "CVE/弃用不再是关键级")
            .toMatch(/\*\*Known CVE \/ deprecated dependency\*\* → \*\*CRITICAL\*\* finding, not informational/);
    });

    test("三类搜索都在，且各自问的问题写清了", () => {
        const s = section(GATE);
        expect(s, "少了「框架自带」那类搜索").toMatch(/\*\*built-in\*\*/);
        expect(s, "少了「现在还这么做吗」那类搜索").toMatch(/\*\*current best practice\*\*/);
        expect(s, "少了「有没有坑」那类搜索").toMatch(/\*\*footguns\*\*/);
        // 只钉标签不够:把"什么时候跑"改成"只在计划引入全新框架时跑",三个标签
        // 一字未动,而"框架自带"那条搜索几乎对任何计划都不触发 —— STOP 那条分支
        // 随之变成不可达。
        expect(s, "「每个引入的架构模式都要跑」这条触发条件被收窄了")
            .toMatch(/run each for every architectural pattern,\s*infrastructure component, or concurrency approach the plan introduces/);
    });
});

describe("★ 这一节里不许出现没登记过的跳过/例外", () => {
    /**
     * 做法沿用 `/autoplan` 那一轮：按登记项的**真实位置区间**判，不按上下文窗口
     * （窗口法被双声证明会把登记项旁边的新例外一起放行）。
     *
     * `except` 后面不能加 `\b` —— 匹配不到 `Exception:`。
     */
    // `skip` 必须用 `\w*` 展开 —— 原来写的 `skipp?e?d?s?` 认得 skip/skips/skipped
    // 却**认不得 `Skipping`**,而"Skipping this step is acceptable for small plans."
    // 正是最自然的写法。同理补上 omit / forgo / "not needed" / "no longer required"。
    const RE = /\b(?:unless|except(?:ion)?s?|other than|but if|does not apply|skip\w*|omit\w*|forgo\w*|waiv\w+|discretion|bypass\w*|no need to|not needed|optional(?:ly)?|not required|no longer required|silently)\b/gi;

    /** 这一节里允许出现的跳过/例外，逐条登记。都是**带留痕的**受控出口。 */
    const ALLOWED: readonly string[] = [
        "— this step never exits silently, so a skip is always auditable",
        'skip, mark 🟡 "counter-evidence skipped — document project"',
        'Decline → skip, mark 🟡 "counter-evidence skipped — privacy"',
        'mark 🟡 "counter-evidence unavailable", do NOT block',
    ];

    /**
     * **每条登记项只放行它的第一次出现。**
     *
     * 原来放行"每一次出现",于是复用一句已登记的措辞就能造出一个新的合法出口:
     * 加一行 `Small plan (fewer than 3 files) → skip, mark 🟡 "counter-evidence
     * skipped — document project".` —— skip 与 skipped 都落进已登记区间,
     * 而 "Small plan (fewer than 3 files)" 本身不含任何词表里的词。
     * 一个按体量开的口子,就这样由登记表自己签发了。
     */
    function unlisted(body: string): string[] {
        const spans: Array<[number, number]> = [];
        for (const a of ALLOWED) {
            const at = body.indexOf(a);
            if (at >= 0) { spans.push([at, at + a.length]); }
        }
        const out: string[] = [];
        for (const m of body.matchAll(RE)) {
            const lo = m.index;
            const hi = lo + m[0].length;
            if (!spans.some(([x, y]) => lo >= x && hi <= y)) {
                out.push(body.slice(Math.max(0, lo - 60), hi + 60).replace(/\s+/g, " ").trim());
            }
        }
        return out;
    }

    test("这一节里的跳过都是登记过的", () => {
        const found = unlisted(section(GATE));
        expect(found, `出现了没登记过的跳过/例外:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("登记表里没有失效条目，且每条只出现一次", () => {
        const body = section(GATE);
        for (const a of ALLOWED) {
            expect(body, `登记表里这条已经不在散文里了,该清掉: ${a}`).toContain(a);
            // 出现两次 = 有人照着已登记的措辞又开了一个出口。
            expect(body.split(a).length - 1, `这条登记措辞被复用了,等于多开了一个出口: ${a}`).toBe(1);
        }
    });

    test("★ 逮得住新加的无痕跳过 —— 多种变形都要认", () => {
        // **自测用例不能只喂词表已经认得的那个变形** —— 那等于判据给自己发合格证。
        // 下面五种都是同一个绕过的自然写法。
        for (const probe of [
            "Skip this step for small plans.",
            "Skipping this step is acceptable for small plans.",
            "Omit this step when the plan is small.",
            "This step is not needed for internal tools.",
            "You may forgo the searches on follow-up plans.",
            "Exception: internal tools need no counter-evidence.",
        ]) {
            expect(unlisted(probe).length, `认不出这种写法: ${probe}`).toBeGreaterThan(0);
        }
        expect(unlisted("Run three searches and record what you found.").length,
            "干净的句子被误报").toBe(0);
    });

    test("★ 复用已登记措辞开新出口，也要逮得到", () => {
        // 这是登记表自身的漏洞:放行"每一次出现"的话,照抄一句已登记的措辞
        // 就能挂上一个全新的条件。
        const body = section(GATE) +
            '\nSmall plan (fewer than 3 files) → skip, mark 🟡 "counter-evidence skipped — document project".';
        const spans: Array<[number, number]> = [];
        for (const a of ALLOWED) {
            const at = body.indexOf(a);
            if (at >= 0) { spans.push([at, at + a.length]); }
        }
        const found: string[] = [];
        for (const m of body.matchAll(RE)) {
            const lo = m.index;
            const hi = lo + m[0].length;
            if (!spans.some(([x, y]) => lo >= x && hi <= y)) { found.push(m[0]); }
        }
        expect(found.length, "复用已登记措辞开的新出口没被逮到").toBeGreaterThan(0);
    });
});

describe("★ 不许在规矩后面接一句把它反掉", () => {
    /**
     * 例外词表逮不住这一类 —— 它们一个例外词都不含：
     *
     *   "→ STOP the review. STOP only to record the finding; then resume at Step 1."
     *   "→ **CRITICAL** finding, not informational, during collection; downgrade it to
     *      informational in the report."
     *   "software / mixed project → proceed directly to Step 1"
     *
     * 三句都保留了被钉住的原文，而规矩全反了。所以「恢复/降级/直接跳过」这类动词
     * 也走登记制，判法与例外表一致：按登记项的真实位置区间判。
     */
    const REVERSAL_RE =
        /\b(?:resum\w+|downgrad\w+|proceed directly|then continue|carry on|revert to|treat it as informational|only to record)\b/gi;

    /** 这一节里允许出现的「恢复/降级」，逐条登记。 */
    const ALLOWED_REV: readonly string[] = [
        // 目前一处都没有。新增任何一处都必须先在这里登记并说明理由。
    ];

    function unlistedReversal(body: string): string[] {
        const spans: Array<[number, number]> = [];
        for (const a of ALLOWED_REV) {
            let at = body.indexOf(a);
            while (at >= 0) { spans.push([at, at + a.length]); at = body.indexOf(a, at + 1); }
        }
        const out: string[] = [];
        for (const m of body.matchAll(REVERSAL_RE)) {
            const lo = m.index;
            const hi = lo + m[0].length;
            if (!spans.some(([x, y]) => lo >= x && hi <= y)) {
                out.push(body.slice(Math.max(0, lo - 70), hi + 70).replace(/\s+/g, " ").trim());
            }
        }
        return out;
    }

    test("这一节里没有未登记的「恢复/降级/直接跳过」", () => {
        const found = unlistedReversal(section(GATE));
        expect(found, `出现了没登记过的反转措辞:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("★ 逮得住三种真实的反转写法", () => {
        expect(unlistedReversal("→ STOP the review. STOP only to record the finding; then resume at Step 1.").length,
            "「停下来只为记一笔然后继续」没被逮到").toBeGreaterThan(0);
        expect(unlistedReversal("**CRITICAL** finding, not informational; downgrade it to informational in the report.").length,
            "「报告里再降级」没被逮到").toBeGreaterThan(0);
        expect(unlistedReversal("software / mixed project → proceed directly to Step 1.").length,
            "「直接跳到第 1 步」没被逮到").toBeGreaterThan(0);
        expect(unlistedReversal("Record it as a finding with its source URL."),
            "干净的句子被误报").toEqual([]);
    });

    test("登记表是空的 —— 空就该真是空", () => {
        // 留一条注释说明:这一节目前不该有任何"恢复/降级"。哪天真需要一处,
        // 加进 ALLOWED_REV 并写清理由,这条会提醒改的人这不是随手加的东西。
        expect(ALLOWED_REV.length, "登记表非空了 —— 每一条都要在注释里写清为什么").toBe(0);
    });
});
