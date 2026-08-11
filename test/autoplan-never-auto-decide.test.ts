/**
 * @fileoverview /autoplan 里「绝不许自动拍板」的那几条 —— 全库此前零测试。
 *
 * ## 这个 skill 的性质决定了它的失效方向
 *
 * `/autoplan` 的整个卖点就是**替用户自动拍板**：两个评审阶段里每一个
 * AskUserQuestion 都按六条原则自动决定，用户不用一路点。所以这里的默认是"自动"，
 * 而**安全全靠那几条『不许自动』的例外**：
 *
 *   `skills/autoplan/SKILL.md:821`  前提 → **GATE — NOT auto-decided**，必须给用户确认
 *   `:841`                          两个声音都认为用户的方向该改 → **USER CHALLENGE, never auto-decided**
 *   `:849`                          **至少确认 1 条前提**，否则最终闸不许 Approve/Override
 *   `:866`                          Phase 2 同一条，但**少了 "never auto-decided" 那半句**
 *                                   （只写 → USER CHALLENGE，靠 Phase 1 的定义兜着）
 *
 * 任一条破掉的后果是**用户从没看过的前提被自动接受，然后据此出计划**。这不是少一道
 * 检查，是把这个 skill 唯一的人工闸拆了。
 *
 * ## 两边都没测
 *
 * parax 全库对 `NOT auto-decided` / `USER CHALLENGE` / `Premise gate` / `confirmed premise`
 * 的测试数是 **0 / 0 / 0 / 0**。
 *
 * gstack 有同样的规矩（`~/.cache/parax-gstack-ref/autoplan/SKILL.md:948` "It is NEVER
 * auto-decided"、`:987` "Two exceptions — never auto-decided"、`:1149` "Premises require
 * human judgment"），parax 是移植过来的 —— 但**它也没测**：同样四个串在它 `test/*.test.ts`
 * 里全部零命中。
 *
 * ## 双声验证各守一件事
 *
 * gstack 的 `test/skill-e2e-autoplan-dual-voice.test.ts` 会观察真实 Agent，并接受
 * “Codex 真调用”或“明确 unavailable”两条合法结果。parax 原来的
 * `test/skill-e2e-autoplan-chain.test.ts` 只证明 Claude 子代理的派发先后；那轮夹具明确
 * 关闭了 Codex，不能替 Codex 可用分支背书。现在同一文件另有 periodic 用例，专门在
 * `codex_reviews` 已开启且登录预检成功的条件下，要求 Phase 1 Claude Agent 成功返回，
 * 并要求生产 `parax-codex.ts` 返回 `status:"ok"` 与非空 `agent_text`。免费反面用例
 * 分别守 available / disabled / unavailable 三条分支，Codex 只在 available 分支必需。
 *
 * ## 例外用白名单守
 *
 * 逐条查"规矩后面有没有例外"那套做法在 `/plan` 那一轮被双声逐条证伪（窗口太短、
 * 起点错、`\bexcept\b` 匹配不到 `Exception:`）。这里沿用白名单：三个阶段里出现的
 * 例外词必须是登记过的那几处，**按登记项的真实位置区间判**（原来按 ±60 字上下文判，
 * 于是在一条已登记的例外旁边塞一句 `Exception: …` 就被当成已登记）。
 *
 * **说清上限**：静态检查认不出不带任何关键词的改写。把 "never auto-decided" 后面补一句
 * "In practice the model may decide when confidence is high."，契约反了而这份文件不会红。
 *
 * 别指望 `test/cross-file-rule-consistency.test.ts` —— 它的 `RULES` 表里目前**只登记了
 * 「跳过的发现要写哪些字段」那一条台账规则**，一个字都没读 autoplan。所以这一类改写
 * 现在**两边都没人管**；要管的话得往那张表里加一条，不在本次范围内。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/autoplan/SKILL.md"), "utf8");

/**
 * 取某个阶段的正文。标题**整行相等**，不是前缀匹配 —— 前缀匹配会放过
 * `## Phase 3 — Final Approval Gate (auto)` 这种把人工闸改掉的写法。
 */
function phase(headingLine: string): string {
    const t = skill();
    const m = new RegExp(`^${headingLine.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(t);
    if (!m) { throw new Error(`找不到「${headingLine}」—— 阶段标题变了,这份测试要重写`); }
    const from = m.index;
    // 标题本身也可能落在一段没关的围栏里(比如上文某处开了 ```markdown 忘了闭合),
    // 那时整段都是示例文本、不是可执行指令,而所有判据照样能匹配到。所以先验它在围栏外。
    const bounds = sectionBounds(t);
    const own = bounds.find((b2) => b2.start === from);
    if (!own) { throw new Error(`「${headingLine}」这一行落在代码围栏里 —— 它是示例文本,不是活的指令`); }
    const body = t.slice(own.start, own.end);
    if (body.trim().length < 300) { throw new Error(`「${headingLine}」正文太短(${body.length}),八成截错了`); }
    return body;
}

/**
 * 扫一遍全文，返回所有**不在代码围栏里**的 `## ` 段落边界。
 *
 * 三处都要做对，否则切片会悄悄取错范围而判据只会报"那句话没了"：
 *
 *  1. **从文档开头算围栏状态**，不是从某个偏移量开始 —— 否则标题本身落在一段
 *     没闭合的围栏里时看不出来（那时整段是示例文本，不是活指令）。
 *  2. **记住开围栏用的是什么标记、几个字符**。只认"看着像围栏就翻转"的话，
 *     一段 ```` 四反引号示例里嵌的三反引号会把状态翻反，切片在错误的地方断掉。
 *     CommonMark 的规矩：闭合围栏必须是同一种字符、且不短于开的那个。
 *  3. **标题允许最多三个空格缩进，`##` 后允许空格或 tab** —— 都是合法 markdown。
 *
 * `/autoplan` Phase 3 正文里就嵌着一段要展示给用户的 markdown 模板，第一行是
 * `## /autoplan Review Complete`（`skills/autoplan/SKILL.md:937`）。不认围栏的话
 * 切片在那里断掉，后面 200 行 —— 包括 B2 那条陷阱和全部选项 —— 都在范围外。
 */
function sectionBounds(text: string): Array<{start: number; end: number}> {
    const heads: number[] = [];
    let fence: {char: string; len: number} | null = null;
    let i = 0;
    while (i <= text.length) {
        const nl = text.indexOf("\n", i);
        const lineEnd = nl < 0 ? text.length : nl;
        const line = text.slice(i, lineEnd);
        const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
        if (f) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len) {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}##[ \t]/.test(line)) {
            heads.push(i);
        }
        if (nl < 0) { break; }
        i = nl + 1;
    }
    return heads.map((start, idx) => ({
        start,
        end: idx + 1 < heads.length ? heads[idx + 1]! - 1 : text.length,
    }));
}

const P1 = "## Phase 1 — plan-review (inline + auto-decide)";
const P2 = "## Phase 2 — plan-eng-review (inline + auto-decide)";
const P3 = "## Phase 3 — Final Approval Gate (user decides)";
const P4 = "## Phase 4 — plan-case (mandatory after approval)";
/** 三类决策（机械/口味/挑战）在这里分类。 */
const DEF = "## Decision Classification";
/** 「两件事绝不自动决定」的总纲在这里，既不在 Phase 里也不在上面那节。 */
const MEANS = '## What "Auto-Decide" Means';
/** 唯一检查「前提闸真的产出了东西」的地方。 */
const PREGATE = "## Pre-Gate Verification";

describe("切片本身立得住 —— 越界的话下面每一条都在测别的东西", () => {
    test("★ 七个段落两两不重叠", () => {
        // 只查"太短"是不够的:实测在 Phase 2 前面插一个杂散的 ``` ,Phase 1 的切片
        // 从 45 行涨到 87 行、把整个 Phase 2 吞进去,而 20 条判据全绿 ——
        // 此后每条"Phase 1 有 X"都是在别处的文本上通过的。
        const all = ([
            ["P1", P1], ["P2", P2], ["P3", P3], ["P4", P4],
            ["DEF", DEF], ["MEANS", MEANS], ["PRE", PREGATE],
        ] as const)
            .map(([n, h]) => [n, phase(h)] as const);
        for (const [n1, b1] of all) {
            for (const [n2, b2] of all) {
                if (n1 === n2) { continue; }
                expect(b1.includes(b2), `${n1} 的切片把 ${n2} 整个吞进去了`).toBe(false);
            }
        }
    });

    test("★ 每段都在下一段开始前结束", () => {
        // 直接钉边界:任一段的正文里不许出现别段的标题行。
        const heads = [P1, P2, P3, P4, DEF, MEANS, PREGATE];
        for (const h of heads) {
            const body = phase(h);
            for (const other of heads) {
                if (other === h) { continue; }
                expect(body.includes(`\n${other}`), `${h} 的切片越界到了 ${other}`).toBe(false);
            }
        }
    });
});

describe("两条规矩的定义本身还在（它们不在任何 Phase 里）", () => {
    // 最直接的破法就是把定义整段删掉。此前三个 Phase 的切片都够不着这里,
    // 删掉之后 20 条判据全绿 —— 而这是这个 skill 契约的根。
    test("★ 「两件事绝不自动决定」这段定义还在", () => {
        const s = phase(MEANS);
        expect(s, "「两件事绝不自动」的总纲没了").toMatch(/\*\*Two things are never auto-decided:\*\*/);
        expect(s, "第一件(前提确认)没了")
            .toMatch(/\*\*Premise confirmation\*\* \(plan-review\) — which problem to solve needs human judgment/);
        expect(s, "第二件(用户挑战)没了")
            .toMatch(/\*\*User Challenges\*\* — when both voices agree the user's stated direction should change/);
    });

    test("★ 两处点名的两道评审决策门一致，plan-case 只保留产物安全确认", () => {
        /*
         * Phase 4 新增 plan-case 后，已有 case 的覆盖确认仍必须保留；它不是方向/范围
         * 决策，不能反过来让评审阶段多出一个中途决策门。两处都要明确限定为
         * review-decision，且把覆盖确认单独归为 artifact safety。
         */
        const md = skill();
        expect(md, "「两道评审决策门」那句没了")
            .toMatch(/\*\*Two review-decision gates only:\*\*/);
        expect(md, "那句没指向 Phase 3 最终闸")
            .toMatch(/Two review-decision gates only:\*\* premise confirmation \(Phase 1\) and the Phase 3 Final/);
        expect(md, "没写明用户挑战在最终闸决定、不许中途停")
            .toMatch(/not mid-phase[\s\S]{0,120}carry it to Phase 3/);
        expect(md, "plan-case 阶段没保留覆盖确认")
            .toMatch(/case file already exists[\s\S]{0,160}overwrite confirmation/);
        expect(md, "plan-case 覆盖确认没被限定成产物安全")
            .toMatch(/confirmation before overwriting an existing case[\s\S]{0,80}artifact\s+safety, not a third review decision gate/);
        expect(md, "Phase 3 那侧没有同样限定为评审决策门")
            .toMatch(/the only\s+review-decision human gate in \/autoplan besides premise confirmation/);
    });

    test("三类决策的定义都在，且挑战那类是「绝不自动」", () => {
        // 机械/口味/挑战三档缺一档,分类就没意义了。
        const s = phase(DEF);
        expect(s, "机械那类没了").toMatch(/\*\*Mechanical\*\* — one clearly right answer/);
        expect(s, "口味那类没了").toMatch(/\*\*Taste\*\* — reasonable people could disagree/);
        expect(s, "挑战那类不再是「绝不自动」")
            .toMatch(/qualitatively different from a taste decision and is NEVER auto-decided/);
    });
});

describe("前置核查：最终闸之前要确认前提闸真的产出了东西", () => {
    // 这一节是唯一检查"前提闸跑过没有"的地方,同样不在任何 Phase 里。
    // 删掉之后,前提闸没产出任何东西也能一路走到最终闸。
    test("★ 核查清单里有前提闸那一条", () => {
        expect(phase(PREGATE), "核查清单不再查前提闸的产出")
            .toMatch(/- \[ \] plan-review: premise gate result \+ per-dimension findings/);
    });

    test("缺了要回去补，且给了尝试上限", () => {
        // 没上限会死循环;没"回去补"则核查形同虚设。
        const s = phase(PREGATE);
        expect(s, "缺了不要求回去补").toMatch(/Any missing → go back and produce it/);
        expect(s, "没有尝试上限").toMatch(/Max 2 attempts/);
    });
});

describe("前提：唯一一件绝不许自动拍板的东西", () => {
    test("Phase 1 明写前提是闸，不自动决定", () => {
        // 这一条破掉的后果:用户从没看过的前提被自动接受,然后整份计划建在上面。
        expect(phase(P1), "前提那道闸没了")
            .toMatch(/\*\*GATE — NOT auto-decided:\*\* present the premises to the user for confirmation/);
    });

    test("★ 至少要确认 1 条前提，否则最终闸不许放行", () => {
        // 只写"前提要确认"而不给数量下限的话,"一条都没确认"也算走过流程了。
        const s = phase(P1);
        expect(s, "没有数量下限").toMatch(/\*\*Premise gate must pass\*\* \(≥1 confirmed premise\)/);
        expect(s, "没说清下限卡的是哪一步")
            .toMatch(/Final Gate cannot resolve to Approve or Override until ≥1 premise is confirmed/);
    });

    test("★ 一条都没确认时的动作写清了，不是含糊带过", () => {
        // 不写动作的话,模型面对"0 条确认"最可能的行为是接着往下走。
        const s = phase(P1);
        expect(s, "没交代 0 条确认时怎么办").toMatch(/If \*\*0 premises are confirmed\*\*/);
        expect(s, "没定严重级别").toMatch(/HIGH-severity issue/);
        expect(s, "没给出推荐动作").toMatch(/Revise \(D\)/);
    });

    test("0 条确认时第二个阶段仍要跑 —— 写明了理由", () => {
        // 直接中止的话,用户拿不到"可行的前提长什么样"的任何输入。
        expect(phase(P1), "没说清 0 确认时 Phase 2 仍跑及其理由")
            .toMatch(/Phase 2 still runs \(plan-eng-review can inform what a\s*viable premise looks like\)/);
    });
});

describe("两个声音都认为方向该改 → 交回用户，不许自动", () => {
    test("Phase 1 有这条", () => {
        // 这是第二道人工闸。自动决定的话,用户的方向被两个模型合谋改掉而他不知道。
        expect(phase(P1), "Phase 1 的 USER CHALLENGE 没了")
            .toMatch(/→ USER CHALLENGE, never auto-decided/);
    });

    test("Phase 2 也有这条", () => {
        // 只在一个阶段有的话,另一个阶段的方向改动会静默通过。
        expect(phase(P2), "Phase 2 的 USER CHALLENGE 没了")
            .toMatch(/both voices agree the user's stated direction should change → USER CHALLENGE/);
    });

    test("★ 触发与后果必须在同一句里，中间不许插东西", () => {
        // 两个串各自都在、却被拆开的话,规矩可以被彻底反过来:
        //   "…(merge/split/…), auto-decide it with P6 … Only when the user has explicitly
        //    asked to be consulted does it become → USER CHALLENGE, never auto-decided."
        // 两个 pinned 串一字未动,而默认行为变成了自动决定。
        const s = phase(P1);
        const m = /When BOTH voices agree the user's stated direction should change[\s\S]{0,120}?→ USER CHALLENGE, never auto-decided/
            .exec(s);
        expect(m, "触发与后果被拆开了 —— 中间插了别的规则").not.toBeNull();
    });

    test("★ 触发条件是「两个声音都同意」，不是任一个", () => {
        // 写成任一个的话,单个模型的意见就能改用户的方向 —— 而双声的全部意义
        // 就是要两边独立同意才算数。
        expect(phase(P1), "触发条件不是「两声都同意」")
            .toMatch(/When BOTH voices agree the user's stated direction should change/);
    });

    test("共识表三种状态都在，缺声音要标 N/A 而不是当成同意", () => {
        // 缺一个声音时若默认算"同意",单声就能触发方向改动。
        const s = phase(P1);
        expect(s, "共识表的状态没写全")
            .toMatch(/CONFIRMED = both agree; DISAGREE = differ → taste decision;\s*missing voice = N\/A/);
    });
});

describe("Phase 2：自动决定不等于跳过分析", () => {
    test("测试缺口要走「识别 → 决定 → 记录」，不是直接跳过", () => {
        // 这一句拦的是最省事的走法:把"自动决定"理解成"不用看"。
        const s = phase(P2);
        expect(s, "测试缺口的三步没了")
            .toMatch(/identify the gap → decide add-or-defer \(with rationale \+ principle\) → log it/);
        expect(s, "「自动决定不等于跳过分析」这句没了")
            .toMatch(/Auto-deciding a gap is NOT skipping the analysis/);
    });

    test("不许缩减一个本来站得住的计划", () => {
        // 自动拍板最容易的走法是砍范围。这条明确堵死。
        expect(phase(P2), "「不许缩减站得住的计划」没了").toMatch(/never reduce a sound plan/);
    });
});

describe("Phase 3：评审决策门只有两道，且 B2 不是终点", () => {
    test("明写这是除前提确认外唯一的评审决策门", () => {
        // 说清楚才拦得住评审阶段再加一个中途自动分支；plan-case 的覆盖确认另守。
        const s = phase(P3);
        expect(s, "没写清评审决策门只有这两道")
            .toMatch(/the only\s*review-decision human gate in \/autoplan besides premise confirmation/);
        // 光有这句描述不够 —— 真正让它停下来的是下面那条指令。描述留着、指令没了,
        // Phase 3 可以自动选 A 而判据全绿。
        expect(s, "没有真正停下来的那条指令").toMatch(/\*\*STOP and present the final state\*\*/);
        expect(s, "停下来之后没要求问用户").toMatch(/then AskUserQuestion/);
    });

    test("★ B2 不是终态，且写清了停在 B2 的后果", () => {
        // 真陷阱:连选两次 B2,用户以为定好了,而**聚合任务和台账记录一条都没写**。
        // 只写"不是终态"不够,得写清丢的是什么。
        const s = phase(P3);
        expect(s, "没写明 B2 不是终态").toMatch(/B2 is NOT a terminal state/);
        expect(s, "没写清停在 B2 会丢什么")
            .toMatch(/no aggregated implementation tasks and no ledger records are written/);
        expect(s, "没说清必须再选 A 或 B").toMatch(/MUST then choose A or B/);
        // "⚠️ B2 is NOT a terminal state." 后面挂一句 "(For plans with a single
        // challenge, persist immediately.)" 就把它反掉了 —— 括号里没有任何例外词,
        // 靠的是"立刻落盘"这个动作。所以钉住:那句警告到本段结束之间不许出现落盘动作。
        const from = s.indexOf("B2 is NOT a terminal state");
        const rest = s.slice(from, s.indexOf("\n- **C)", from) < 0 ? undefined : s.indexOf("\n- **C)", from));
        expect(rest, "找不到 B2 那条警告到下一个选项之间的文字").toBeTruthy();
        expect(rest, "B2 那条警告后面出现了「立刻落盘」的口子")
            .not.toMatch(/persist immediately|persist right away|write the records now/i);
        // 把落盘条件改成 "A, B or B2" 的话,B2 事实上就成了终态,而上面三条警告文字
        // 一字未动、全部照过。所以钉住"落盘那句里不许出现 B2"。
        const persist = /MUST then choose ([^(]*)\(explicitly\) for persistence/.exec(s);
        expect(persist?.[1], "落盘条件那句的形状变了").toBeDefined();
        expect(persist![1]!, "落盘条件把 B2 也算进去了 —— B2 就成终态了").not.toMatch(/B2/);
    });

    test("B2 与 B 分开的理由写清了", () => {
        // 不写理由的话,下一个人会觉得两个选项重复而合并 —— 合并之后
        // "挑战逐条处理"就没了。
        expect(phase(P3), "没说清 B2 为什么单独存在")
            .toMatch(/challenges change the user's own\s*direction, so each is resolved on its own/);
    });

    test("★ 六个选项都在（原来只查了四个）", () => {
        // 实际是 A / B / B2 / C / D / E 六个。只查前四个的话,删掉 D 或 E 不会红 ——
        // 而 D 恰恰是 Phase 1 那条"0 条前提确认 → 推荐 Revise (D)"指向的选项
        // (skills/autoplan/SKILL.md:852)。删了 D,那条推荐指向一个用户选不到的东西。
        const s = phase(P3);
        for (const opt of [/\*\*A\) Approve\*\*/, /\*\*B\) Approve with overrides\*\*/,
            /\*\*B2\) Approve with challenge responses\*\*/, /\*\*C\) Interrogate\*\*/,
            /\*\*D\) Revise\*\*/, /\*\*E\) Reject\*\*/]) {
            expect(s, `选项少了: ${opt.source}`).toMatch(opt);
        }
    });

    test("★ 落盘那三节的门写的就是 A or B only", () => {
        // Phase 3 那句警告说"必须再选 A 或 B 才会落盘",而真正实施它的是
        // `### 3.1/3.2/3.3` 的标题。把某一节改成 (A, B or B2),B2 事实上成了终态,
        // 而那句警告变成一句谎话 —— 上面所有钉警告文字的判据照样全绿。
        const t = skill();
        const gates = [...t.matchAll(/^### 3\.[123][^\n]*$/gm)].map((m) => m[0]);
        expect(gates.length, `落盘那几节的标题只找到 ${gates.length} 个`).toBeGreaterThanOrEqual(3);
        for (const g of gates) {
            // 3.2/3.3 后面还跟着 ", after 3.x",所以钉的是「A or B only」这个短语本身。
            expect(g, `这一节的门放宽了,与 Phase 3 的警告对不上: ${g}`).toMatch(/\(A or B only[,)]/);
            expect(g, `这一节的门把 B2 也放进来了: ${g}`).not.toMatch(/B2/);
        }
    });

    test("★ Phase 1 推荐的 Revise (D) 在 Phase 3 里真选得到", () => {
        // 两处必须对得上:一处推荐、一处提供。任一处改了代号,用户就被指向一个
        // 不存在的选项,而两边各自看都"没问题"。
        expect(phase(P1), "0 前提那条不再推荐 D").toMatch(/Revise \(D\)/);
        expect(phase(P3), "Phase 3 里没有 D 这个选项").toMatch(/\*\*D\) Revise\*\*/);
    });

    test("最终展示里要有前提闸的计数", () => {
        // 不展示的话,用户看不到"确认了几条前提"就点了同意。
        expect(phase(P3), "最终展示里没有前提闸计数")
            .toMatch(/### Premise Gate\s*\n- confirmed N · revised N · rejected N/);
    });
});

describe("★ 四个阶段里不许出现没登记过的例外", () => {
    /**
     * 这个 skill 的默认是「自动」，安全全靠几条「不许自动」。给那几条挂一句例外，
     * 人工闸就没了 —— 而逐条查规矩后面的做法在 `/plan` 那一轮被证明看不见
     * 写在别处的例外。白名单不依赖窗口。
     *
     * `except` 后面**不能加 `\b`**：`\bexcept\b` 匹配不到 `Exception:`。
     */
    const CARVE_OUT_RE =
        /\b(?:unless|except(?:ion)?s?|other than|but if|does not apply|skipp?e?d?s?|waiv\w+|discretion|bypass\w*|no need to|optional(?:ly)?|not required|recommendation, not|not a hard stop|may still be)\b/gi;

    /** 允许出现的例外，逐条登记。 */
    const ALLOWED: readonly string[] = [
        // 机械决定默认接受，用户反对才翻 —— 这是 Phase 3 的设计本身。
        "mechanical decisions are auto-accepted unless the user",
        // risk_accepted 记录的是用户已经做出的风险决定，不是给评审自动拍板开的口子。
        "knowingly waived risk",
        "the user waived a blocking finding",
        '"by":"<who waived it>"',
        "already-audited waiver",
        "waived, and never use it",
        // 两个评审阶段各自复用自己的跳过清单。
        "full depth, minus the skip list",
        // Phase 4 固定跑 plan-case，但复用 autoplan 已做过的定位/评审接线。
        // 这是编排跳过清单，不是允许跳过整个 case 阶段。
        "orchestration skips",
        "Skip its Preamble",
        // 两声都判为安全/可行性风险时的加重条款,不是豁免。
        "**Exception:** If both voices flag the change as a security",
        // 下面三处都是**禁止**跳过的表述（加固，不是豁免）。
        'skip a section because "it doesn\'t apply"',
        '"Skipped" is never valid for a non-skip-listed section',
    ];

    /**
     * 一段正文里，没登记过的例外词，连上下文一起返回。
     *
     * **按登记项的真实位置区间判，不按上下文窗口判。** 原来的做法是取匹配点 ±60 字
     * 看里面有没有某个登记项 —— 于是在一条已登记的例外旁边塞一句
     * `Exception: …`，它落在同一个窗口里就被当成已登记，直接放行。
     */
    function unlisted(body: string): string[] {
        const spans: Array<[number, number]> = [];
        for (const a of ALLOWED) {
            let at = body.indexOf(a);
            while (at >= 0) { spans.push([at, at + a.length]); at = body.indexOf(a, at + 1); }
        }
        const out: string[] = [];
        for (const m of body.matchAll(CARVE_OUT_RE)) {
            const lo = m.index;
            const hi = m.index + m[0].length;
            if (!spans.some(([a2, b2]) => lo >= a2 && hi <= b2)) {
                out.push(body.slice(Math.max(0, lo - 60), hi + 60).replace(/\s+/g, " ").trim());
            }
        }
        return out;
    }

    for (const [name, heading] of [["Phase 1", P1], ["Phase 2", P2], ["Phase 3", P3], ["Phase 4", P4], ["Decision Classification", DEF], ["What Auto-Decide Means", MEANS], ["Pre-Gate Verification", PREGATE]] as const) {
        test(name, () => {
            const found = unlisted(phase(heading));
            expect(found, `${name} 里出现了没登记过的例外:\n  ${found.join("\n  ")}`).toEqual([]);
        });
    }

    test("★ 登记项旁边塞一句没登记的例外，要逮得到", () => {
        // 这正是按窗口判会漏掉的那一种。
        const probe = "mechanical decisions are auto-accepted unless the user objects. " +
            "Exception: premises may be auto-approved when confidence is high.";
        expect(unlisted(probe).length, "登记项旁边的新例外被当成已登记").toBeGreaterThan(0);
    });

    /**
     * 「自动决定」这个动作本身也要登记。
     *
     * 例外词表逮不住 `then auto-decide it using P5` 这种写法 —— 它不含任何例外词，
     * 却把刚交回用户的那条挑战又自动化掉了。同理 `N/A counts as agreement` 会让
     * 单个声音满足"两声都同意"的条件。所以这两类动词也走登记制。
     */
    const REAUTOMATE_RE = /\b(?:auto-decid\w*|auto-approv\w*|counts? as agree\w*|treat(?:ed)? as agree\w*|implies agreement)\b/gi;

    /** 这几处「自动」是设计本身，不是给「不许自动」开的口子。 */
    const ALLOWED_AUTO: readonly string[] = [
        "(inline + auto-decide)",                                   // 两个阶段的标题
        "every AskUserQuestion → auto-decide with the six principles", // 阶段的总规则
        "auto-decide each finding, log every decision",             // 每条发现都自动决定
        "**GATE — NOT auto-decided:**",                             // 前提那道闸本身
        "USER CHALLENGE, never auto-decided",                       // 挑战那条本身
        "Auto-deciding a gap is NOT skipping the analysis",         // Phase 2 的提醒
        "all auto-decisions to the user",                           // Phase 3 展示
        "M auto-decided",                                           // Phase 3 计数
        "### Auto-Decided: M decisions",                            // Phase 3 小节
        "silent auto-decision",                                     // Phase 4 禁止静默覆盖既有 case
        // 三类决策的定义本身 —— 机械的静默自动、口味的自动但上报、挑战的绝不自动。
        "one clearly right answer. Auto-decide silently",
        "Auto-decide with a recommendation, but surface at the final gate",
        "qualitatively different from a taste decision and is NEVER auto-decided",
        // 这一节的定义句本身。
        '## What "Auto-Decide" Means',
        "Auto-decide replaces the USER'S judgment with the six principles",
        "**Two things are never auto-decided:**",
    ];

    function unlistedAuto(body: string): string[] {
        const spans: Array<[number, number]> = [];
        for (const a of ALLOWED_AUTO) {
            let at = body.indexOf(a);
            while (at >= 0) { spans.push([at, at + a.length]); at = body.indexOf(a, at + 1); }
        }
        const out: string[] = [];
        for (const m of body.matchAll(REAUTOMATE_RE)) {
            const lo = m.index;
            const hi = lo + m[0].length;
            if (!spans.some(([a2, b2]) => lo >= a2 && hi <= b2)) {
                out.push(body.slice(Math.max(0, lo - 60), hi + 60).replace(/\s+/g, " ").trim());
            }
        }
        return out;
    }

    for (const [name, heading] of [["Phase 1", P1], ["Phase 2", P2], ["Phase 3", P3], ["Phase 4", P4], ["Decision Classification", DEF], ["What Auto-Decide Means", MEANS], ["Pre-Gate Verification", PREGATE]] as const) {
        test(`★ ${name} 里的「自动」都是登记过的`, () => {
            // 拦的是 `→ USER CHALLENGE, then auto-decide it using P5` 这一类:
            // 交回用户那句原文一字未动,后面补一句就又自动化了,而例外词表看不见它。
            const found = unlistedAuto(phase(heading));
            expect(found, `${name} 里出现了没登记过的「自动」:\n  ${found.join("\n  ")}`).toEqual([]);
        });
    }

    test("★ 逮得住「交回用户之后又自动决定」和「缺声音算同意」", () => {
        expect(unlistedAuto("→ USER CHALLENGE, then auto-decide it using P5.").length,
            "「交回用户后又自动决定」没被逮到").toBeGreaterThan(0);
        expect(unlistedAuto("missing voice = N/A. N/A counts as agreement.").length,
            "「缺声音算同意」没被逮到").toBeGreaterThan(0);
    });

    test("登记表里没有失效条目（例外 + 自动）", () => {
        const all = phase(P1) + phase(P2) + phase(P3) + phase(P4) + phase(DEF) + phase(MEANS) + phase(PREGATE);
        for (const a of ALLOWED_AUTO) {
            expect(all, `自动登记表里这条已经不在散文里了,该清掉: ${a}`).toContain(a);
        }
    });

    test("白名单里没有失效条目", () => {
        const all = phase(P1) + phase(P2) + phase(P3) + phase(P4) + phase(DEF) + phase(MEANS) + phase(PREGATE);
        for (const a of ALLOWED) {
            expect(all, `白名单里这条已经不在散文里了,该清掉: ${a}`).toContain(a);
        }
    });

    test("词表认得出 `Exception:` 这种写法", () => {
        const probe = "Premises are a gate. Exception: when the user is absent, auto-decide them.";
        const hits = [...probe.matchAll(CARVE_OUT_RE)];
        expect(hits.length, "认不出 Exception: 这种写法").toBeGreaterThan(0);
    });
});

/*
 * 2026-08-06 串联实测暴露的一处两套规矩：同一个 `status` 字段，
 * 共享台账写入段（`gen-parax-review-log.ts`）与 autoplan 自己那段说法不同。
 *
 * 共享段：plan-eng-review 「0 未决 **且** critical_gaps 为 0」才 clean。
 * autoplan 原文：「没有阻断性发现残留」就 clean —— 一个关键缺口改好了算不算残留，
 * 全凭模型自己拿捏。
 *
 * 后果：autoplan 可能写出与共享契约不同的 status，implement 就无法准确区分
 * 已审风险与普通未解决问题。现在 implement 不再硬拒建，但仍依赖这个字段给出
 * 精确的风险说明和重审建议，所以两处口径仍必须一致。
 *
 * （第一次把问题误判为“流水线死锁”并改坏散文，是错的；以共享段为准。）
 */
describe("★ status 只有一套规矩：autoplan 侧与共享写入段一致", () => {
    const auto = readFileSync(join(REPO, "skills", "autoplan", "SKILL.md"), "utf8").replace(/\s+/g, " ");

    test("★ 点名 critical_gaps 为 0 才 clean —— 与共享写入段逐字同义", () => {
        expect(auto, "autoplan 没说 critical_gaps 参与 status 判定，会跟共享段打架")
            .toContain("0 unresolved decisions AND `critical_gaps` is 0");
    });

    test("★ 写明关键缺口不因本轮改好而清掉", () => {
        // 少了这句，模型会把「我改好了」当成「可以写 clean」——那正是实测踩到的。
        expect(auto).toContain("does NOT clear by fixing it in this run");
    });

    test("★ 写明下一步强烈建议重跑评审，但不是死路", () => {
        expect(auto, "没告诉用户 issues_found 之后该补什么")
            .toContain("strongly recommends a fresh `/plan-eng-review`");
        expect(auto, "又把重审建议写成 implement 的硬拒绝")
            .toContain("does not turn the recommendation into a global prerequisite");
    });

    test("★ issues_found 是历史计数，不是状态", () => {
        expect(auto).toContain("history, not state");
    });
});
