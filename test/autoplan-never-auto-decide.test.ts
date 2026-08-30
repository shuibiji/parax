// * @fileoverview 验证 Autoplan 人工决策闸与阶段切片合同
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
const P2 = "## Phase 2 — plan-design-review (conditional, inline + auto-decide)";
const P3 = "## Phase 3 — plan-eng-review (inline + auto-decide)";
const P4 = "## Phase 4 — Final Approval Gate (user decides)";
// 三类决策（机械/口味/挑战）在这里分类。
const DEF = "## Decision Classification";
// 「绝不自动决定」的总纲在这里，既不在 Phase 里也不在上面那节。
const MEANS = '## What "Auto-Decide" Means';
// 唯一检查「前提闸真的产出了东西」的地方。
const PREGATE = "## Pre-Gate Verification";

describe("section slices are valid and isolated", () => {
    test("all seven sections are pairwise disjoint", () => {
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

    test("each section ends before the next one begins", () => {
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

describe("never-auto-decide exceptions remain explicit", () => {
    test("premises, external search, and user challenges remain human decisions", () => {
        const s = phase(MEANS);
        expect(s, "never-auto-decide summary is missing").toMatch(/\*\*Three things are never auto-decided:\*\*/);
        expect(s, "premise confirmation exception is missing")
            .toMatch(/\*\*Premise confirmation\*\* \(plan-review\) — which problem to solve needs human judgment/);
        expect(s, "external-search permission exception is missing")
            .toMatch(/\*\*External-search permission\*\*[\s\S]{0,320}never auto-decided/);
        expect(s, "user challenge exception is missing")
            .toMatch(/\*\*User Challenges\*\* — when both voices agree the user's stated direction should change/);
    });

    test("the two review decision gates end at a plan-case handoff", () => {
        const md = skill();
        expect(md).toMatch(/\*\*Two review-decision gates only:\*\*/);
        expect(md).toMatch(/Two review-decision gates only:\*\* premise confirmation \(Phase 1\) and the Phase 4 Final/);
        expect(md).toMatch(/not mid-phase[\s\S]{0,120}carry it to Phase 4/);
        expect(md).toMatch(/Next:\s*\/plan-case/);
        expect(md).not.toContain("## Phase 5 — plan-case");
        expect(md).not.toContain("parax-plan-artifact.ts case-replace");
        expect(md).toMatch(/the only\s+review-decision human gate in \/autoplan besides premise confirmation/);
    });

    test("all three decision classes remain defined and challenges are never automatic", () => {
        // 机械/口味/挑战三档缺一档,分类就没意义了。
        const s = phase(DEF);
        expect(s, "the mechanical decision class is missing").toMatch(/\*\*Mechanical\*\* — one clearly right answer/);
        expect(s, "the taste decision class is missing").toMatch(/\*\*Taste\*\* — reasonable people could disagree/);
        expect(s, "the challenge decision class is no longer never automatic")
            .toMatch(/qualitatively different from a taste decision and is NEVER auto-decided/);
    });
});

describe("pre-gate verification confirms premise-gate output", () => {
    // 这一节是唯一检查"前提闸跑过没有"的地方,同样不在任何 Phase 里。
    // 删掉之后,前提闸没产出任何东西也能一路走到最终闸。
    test("the checklist includes the premise-gate result", () => {
        expect(phase(PREGATE), "the checklist no longer verifies premise-gate output")
            .toMatch(/- \[ \] plan-review: premise gate result \+ per-dimension findings/);
    });

    test("missing outputs are retried with a bounded attempt count", () => {
        // 没上限会死循环;没"回去补"则核查形同虚设。
        const s = phase(PREGATE);
        expect(s, "missing outputs are not retried").toMatch(/Any missing → go back and produce it/);
        expect(s, "the retry count is unbounded").toMatch(/Max 2 attempts/);
    });
});

describe("premises remain a mandatory human decision", () => {
    test("Phase 1 marks premise confirmation as a non-automatic gate", () => {
        // 这一条破掉的后果:用户从没看过的前提被自动接受,然后整份计划建在上面。
        expect(phase(P1), "the premise gate is missing")
            .toMatch(/\*\*GATE — NOT auto-decided:\*\* present the premises to the user for confirmation/);
    });

    test("the final gate requires at least one confirmed premise", () => {
        // 只写"前提要确认"而不给数量下限的话,"一条都没确认"也算走过流程了。
        const s = phase(P1);
        expect(s, "the confirmed-premise minimum is missing").toMatch(/\*\*Premise gate must pass\*\* \(≥1 confirmed premise\)/);
        expect(s, "the contract does not identify which step the minimum blocks")
            .toMatch(/Final Gate cannot resolve to Approve or Override until ≥1 premise is confirmed/);
    });

    test("the zero-confirmed-premise action is explicit", () => {
        // 不写动作的话,模型面对"0 条确认"最可能的行为是接着往下走。
        const s = phase(P1);
        expect(s, "the zero-confirmed-premise action is missing").toMatch(/If \*\*0 premises are confirmed\*\*/);
        expect(s, "the severity is missing").toMatch(/HIGH-severity issue/);
        expect(s, "the recommended action is missing").toMatch(/Revise \(D\)/);
    });

    test("Phase 3 still runs with zero confirmed premises and states why", () => {
        // 直接中止的话,用户拿不到"可行的前提长什么样"的任何输入。
        expect(phase(P1), "the contract does not preserve or justify Phase 3 with zero confirmed premises")
            .toMatch(/Phase 3 still runs \(plan-eng-review can inform what a\s*viable premise looks like\)/);
    });
});

describe("dual-voice direction changes return to the user", () => {
    test("Phase 1 contains the user-challenge rule", () => {
        // 这是第二道人工闸。自动决定的话,用户的方向被两个模型合谋改掉而他不知道。
        expect(phase(P1), "Phase 1 is missing the USER CHALLENGE rule")
            .toMatch(/→ USER CHALLENGE, never auto-decided/);
    });

    test("Phase 2 routes product-direction changes to the final gate", () => {
        expect(phase(P2), "Phase 2 silently changed the user's product direction")
            .toMatch(/changes the user's stated product direction is a USER CHALLENGE for Phase 4/);
    });

    test("Phase 3 also preserves the dual-voice user challenge", () => {
        expect(phase(P3), "Phase 3's USER CHALLENGE rule is missing")
            .toMatch(/both voices agree the user's stated direction should change → USER CHALLENGE/);
    });

    test("the trigger and consequence remain in one bounded statement", () => {
        // 两个串各自都在、却被拆开的话,规矩可以被彻底反过来:
        //   "…(merge/split/…), auto-decide it with P6 … Only when the user has explicitly
        //    asked to be consulted does it become → USER CHALLENGE, never auto-decided."
        // 两个 pinned 串一字未动,而默认行为变成了自动决定。
        const s = phase(P1);
        const m = /When BOTH voices agree the user's stated direction should change[\s\S]{0,120}?→ USER CHALLENGE, never auto-decided/
            .exec(s);
        expect(m, "the trigger and consequence were separated by another rule").not.toBeNull();
    });

    test("the trigger requires agreement from both voices", () => {
        // 写成任一个的话,单个模型的意见就能改用户的方向 —— 而双声的全部意义
        // 就是要两边独立同意才算数。
        expect(phase(P1), "the trigger does not require both voices")
            .toMatch(/When BOTH voices agree the user's stated direction should change/);
    });

    test("the consensus table includes all states and marks a missing voice N/A", () => {
        // 缺一个声音时若默认算"同意",单声就能触发方向改动。
        const s = phase(P1);
        expect(s, "the consensus table is incomplete")
            .toMatch(/CONFIRMED = both surfaced the issue;\s*DISAGREE = findings differ → taste decision; missing voice = N\/A/);
    });
});

describe("Phase 3: auto-decide still requires full engineering analysis", () => {
    test("test gaps follow identify, decide, and record", () => {
        const s = phase(P3);
        expect(s, "the three-step test-gap process is missing")
            .toMatch(/identify the gap → decide add-or-defer \(with rationale \+ principle\) → log it/);
        expect(s, "the contract no longer says that auto-deciding preserves analysis")
            .toMatch(/Auto-deciding a gap is NOT skipping the analysis/);
    });

    test("does not reduce a sound plan", () => {
        // 自动拍板最容易的走法是砍范围。这条明确堵死。
        expect(phase(P3), "the contract no longer protects a sound plan from reduction").toMatch(/never reduce a sound plan/);
    });
});

describe("Phase 4: final approval is the second decision gate and B2 is not terminal", () => {
    test("states this is the only review-decision gate after premise confirmation", () => {
        // 这条防止两个评审阶段在运行中途再加一道决策门。
        const s = phase(P4);
        expect(s, "the contract does not limit review-decision gates to two")
            .toMatch(/the only\s*review-decision human gate in \/autoplan besides premise confirmation/);
        // 光有这句描述不够 —— 真正让它停下来的是下面那条指令。描述留着、指令没了,
        // Phase 3 可以自动选 A 而判据全绿。
        expect(s, "the explicit stop instruction is missing").toMatch(/\*\*STOP and present the final state\*\*/);
        expect(s, "the contract does not ask the user after stopping").toMatch(/then AskUserQuestion/);
    });

    test("B2 is non-terminal and names the persistence consequence", () => {
        // 真陷阱:连选两次 B2,用户以为定好了,而**聚合任务和台账记录一条都没写**。
        // 只写"不是终态"不够,得写清丢的是什么。
        const s = phase(P4);
        expect(s, "B2 is not identified as non-terminal").toMatch(/B2 is NOT a terminal state/);
        expect(s, "the persistence consequence of stopping at B2 is missing")
            .toMatch(/no aggregated implementation tasks and no ledger records are written/);
        expect(s, "the contract does not require a subsequent A or B choice").toMatch(/MUST then choose A or B/);
        // "⚠️ B2 is NOT a terminal state." 后面挂一句 "(For plans with a single
        // challenge, persist immediately.)" 就把它反掉了 —— 括号里没有任何例外词,
        // 靠的是"立刻落盘"这个动作。所以钉住:那句警告到本段结束之间不许出现落盘动作。
        const from = s.indexOf("B2 is NOT a terminal state");
        const rest = s.slice(from, s.indexOf("\n- **C)", from) < 0 ? undefined : s.indexOf("\n- **C)", from));
        expect(rest, "the text between the B2 warning and next option is missing").toBeTruthy();
        expect(rest, "the B2 warning is followed by an immediate-persistence escape hatch")
            .not.toMatch(/persist immediately|persist right away|write the records now/i);
        // 把落盘条件改成 "A, B or B2" 的话,B2 事实上就成了终态,而上面三条警告文字
        // 一字未动、全部照过。所以钉住"落盘那句里不许出现 B2"。
        const persist = /MUST then choose ([^(]*)\(explicitly\) for persistence/.exec(s);
        expect(persist?.[1], "the persistence-condition statement changed shape").toBeDefined();
        expect(persist![1]!, "the persistence condition includes B2 and makes it terminal").not.toMatch(/B2/);
    });

    test("the contract explains why B2 remains distinct from B", () => {
        // 不写理由的话,下一个人会觉得两个选项重复而合并 —— 合并之后
        // "挑战逐条处理"就没了。
        expect(phase(P4), "the contract does not explain why B2 is separate")
            .toMatch(/challenges change the user's own\s*direction, so each is resolved on its own/);
    });

    test("all six final-gate options are present", () => {
        // 实际是 A / B / B2 / C / D / E 六个。只查前四个的话,删掉 D 或 E 不会红 ——
        // 而 D 恰恰是 Phase 1 那条"0 条前提确认 → 推荐 Revise (D)"指向的选项
        // (skills/autoplan/SKILL.md:852)。删了 D,那条推荐指向一个用户选不到的东西。
        const s = phase(P4);
        for (const opt of [/\*\*A\) Approve\*\*/, /\*\*B\) Approve with overrides\*\*/,
            /\*\*B2\) Approve with challenge responses\*\*/, /\*\*C\) Interrogate\*\*/,
            /\*\*D\) Revise\*\*/, /\*\*E\) Reject\*\*/]) {
            expect(s, `missing option: ${opt.source}`).toMatch(opt);
        }
    });

    test("all persistence sections require A or B only", () => {
        // Phase 3 那句警告说"必须再选 A 或 B 才会落盘",而真正实施它的是
        // `### 3.1/3.2/3.3` 的标题。把某一节改成 (A, B or B2),B2 事实上成了终态,
        // 而那句警告变成一句谎话 —— 上面所有钉警告文字的判据照样全绿。
        const t = skill();
        const gates = [...t.matchAll(/^### 4\.[123][^\n]*$/gm)].map((m) => m[0]);
        expect(gates.length, `found only ${gates.length} persistence-section headings`).toBeGreaterThanOrEqual(3);
        for (const g of gates) {
            // 3.2/3.3 后面还跟着 ", after 3.x",所以钉的是「A or B only」这个短语本身。
            expect(g, `this section's gate is broader than the Phase 3 warning: ${g}`).toMatch(/\(A or B only[,)]/);
            expect(g, `this section's gate includes B2: ${g}`).not.toMatch(/B2/);
        }
    });

    test("the Revise (D) recommendation is available at the final gate", () => {
        // 两处必须对得上:一处推荐、一处提供。任一处改了代号,用户就被指向一个
        // 不存在的选项,而两边各自看都"没问题"。
        expect(phase(P1), "the zero-premise path no longer recommends D").toMatch(/Revise \(D\)/);
        expect(phase(P4), "Phase 4 does not offer option D").toMatch(/\*\*D\) Revise\*\*/);
    });

    test("the final display includes premise-gate counts", () => {
        // 不展示的话,用户看不到"确认了几条前提"就点了同意。
        expect(phase(P4), "the final display omits premise-gate counts")
            .toMatch(/### Premise Gate\s*\n- confirmed N · revised N · rejected N/);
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
describe("Autoplan status follows the shared persistence contract", () => {
    const auto = readFileSync(join(REPO, "skills", "autoplan", "SKILL.md"), "utf8").replace(/\s+/g, " ");

    test("clean status explicitly requires zero critical gaps", () => {
        expect(auto, "Autoplan omits critical_gaps from status calculation")
            .toContain("0 unresolved decisions AND `critical_gaps` is 0");
    });

    test("fixing a critical gap in the current run does not clear it", () => {
        // 少了这句，模型会把「我改好了」当成「可以写 clean」——那正是实测踩到的。
        expect(auto).toContain("does NOT clear by fixing it in this run");
    });

    test("issues_found recommends a fresh review without blocking progress", () => {
        expect(auto, "the contract gives no next step after issues_found")
            .toContain("strongly recommends a fresh `/plan-eng-review`");
        expect(auto, "the review recommendation became a hard implementation prerequisite")
            .toContain("does not turn the recommendation into a global prerequisite");
    });

    test("issues_found is historical evidence rather than state", () => {
        expect(auto).toContain("history, not state");
    });
});
