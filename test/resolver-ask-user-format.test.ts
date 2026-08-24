/**
 * @fileoverview 提问格式生成器的静态契约。免费，毫秒级。
 *
 * 移植自参考实现 `test/resolver-ask-user-format.test.ts`(267 行)。守法照抄：
 * **格式契约的每一条规则各钉一条断言**，外加跨文件不变量。
 *
 * ## 为什么非要它不可
 *
 * This prose is the AskUserQuestion format source for 12 tier-2 skills and every prompt site follows it.
 * 此前 parax 对它**只有付费用例**（skill-e2e-auq-format / auq-invocation），
 * 那是真跑代理、要花钱、要等几分钟，而且默认关着。
 * 规则被误删一条，要等到下一次周期跑才可能发现 —— 参考实现的文件头写得直白：
 * "bun test catches it in milliseconds instead of waiting for the weekly
 * periodic eval to notice."
 *
 * ## 这条**不**证明什么
 *
 * 只证明"该说的规则都还在这段文字里"。**不证明**模型运行时真按它做 ——
 * 那由付费的 auq-format（问出来的格式对不对）与 auq-invocation（工具真被调了）管。
 * 三条合起来才是完整的：文字在 → 工具被调 → 格式合规。各自都有缺口，如实记在这里。
 */
import {describe, expect, test} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";

const ROOT = join(import.meta.dir, "..");
const out = genAskUserFormat();

describe("决策简报的格式规则一条都不能少", () => {
    test("有标题", () => {
        expect(out).toContain("## AskUserQuestion Format");
    });

    test("D 编号的要求，且写明它是模型自己数、不是运行时计数器", () => {
        expect(out).toContain("D<N>");
        expect(out).toMatch(/first question in a skill invocation is `D1`/i);
        // 这句是承重的：没有它，读者会以为系统会替它维护编号
        expect(out, "丢了「这是模型级指令不是运行时计数器」的说明")
            .toMatch(/model-level instruction, not a runtime counter/);
    });

    test("ELI10 要求说人话、不许甩函数名", () => {
        expect(out).toContain("ELI10");
        expect(out).toMatch(/plain English a 16-year-old could follow/);
        expect(out, "丢了「不许用函数名」").toMatch(/not function names/);
    });

    test("「选错了会怎样」那一行", () => {
        expect(out).toContain("Stakes if we pick wrong");
    });

    test("推荐项永远要有", () => {
        expect(out).toContain("Recommendation: <choice>");
        expect(out).toMatch(/Recommendation is ALWAYS present/);
    });

    test("优缺点块：✅ 至少 2 条、❌ 至少 1 条、每条至少 40 字符", () => {
        expect(out).toContain("Pros / cons:");
        expect(out).toContain("✅");
        expect(out).toContain("❌");
        expect(out).toMatch(/Minimum 2 pros and 1 con/);
        expect(out).toMatch(/Minimum 40 characters per bullet/);
    });

    test("一票否决型选择的逃生口，措辞逐字", () => {
        expect(out).toMatch(/✅ No cons — this is a hard-stop choice/);
    });

    test("中立立场时 (recommended) 标签仍然留着 —— 自动选项靠认它", () => {
        // 这是承重的：标签一删，无人值守的自动选项就没法答。
        expect(out).toMatch(/taste call/i);
        expect(out).toMatch(/`\(recommended\)` STAYS on the default option/);
        expect(out).toMatch(/AUTO_DECIDE/);
    });

    test("Net 行收口", () => {
        expect(out).toMatch(/^Net: /m);
        expect(out).toMatch(/Net line closes the tradeoff/);
    });

    test("完整度评分的两种情形：按覆盖打分 vs 按种类不打分", () => {
        expect(out).toContain("Completeness");
        expect(out).toMatch(/10 = complete, 7 = happy path, 3 = shortcut/);
        expect(out, "丢了「种类不同就不打分」这一支")
            .toMatch(/options differ in kind, not coverage/);
    });

    test("必须走工具调用，不是写一段话（带失败回退的限定）", () => {
        // 限定语不能丢：丢了就和下面的「回退时写散文」自相矛盾
        expect(out).toMatch(/sent as tool_use, not prose/);
        expect(out).toMatch(/not writing prose — unless the documented failure\s+fallback applies/);
    });

    test("发出去前的自检清单在，且关键项齐全", () => {
        expect(out).toContain("### Self-check before emitting");
        for (const item of [
            "D<N> header present",
            "ELI10 paragraph present",
            "Recommendation line present",
            "Net line closes the decision",
        ]) {
            expect(out, `自检清单缺一项：${item}`).toContain(item);
        }
    });

    test("涉及工时的选项要同时标人力与 AI 两个尺度", () => {
        // 与参考实现 preamble/generate-ask-user-format.ts:71 同一条规则。
        expect(out).toMatch(/human: ~2 days \/ AI: ~15 min/);
        expect(out).toMatch(/Makes AI compression visible at decision time/);
    });
});

describe("五个以上选项：拆，不许砍", () => {
    test("说明上限是 4，且明令不许丢选项", () => {
        expect(out).toMatch(/AskUserQuestion caps at 4 options/);
        expect(out).toMatch(/do\s+NOT drop or merge them/);
    });

    test("四个动作桶都点名", () => {
        for (const b of ["**A) Include**", "**B) Defer**", "**C) Cut**", "**D) Hold**"]) {
            expect(out, `缺动作桶 ${b}`).toContain(b);
        }
    });

    test("子编号与收口编号", () => {
        expect(out).toContain("D<N>.k");
        expect(out).toContain("D<N>.final");
        expect(out).toContain("D<N>.revise-");
    });

    test("拆出来的链条永不进入自动选项 —— 用户的选项集不可动", () => {
        expect(out).toContain("parax-question-preference.ts");
        expect(out).toContain("*-split-*");
        expect(out).toMatch(/never\s+AUTO_DECIDE-eligible/);
        expect(out).toMatch(/the user's option set is sacred/);
    });

    test("指向完整规则的文档，并说明何时去读", () => {
        expect(out).toContain("docs/askuserquestion-split.md");
        expect(out).toMatch(/on demand when N>4/);
    });

    test("CJK 不许 \\u 转义，且指向文档", () => {
        expect(out).toContain("**Non-ASCII characters");
        expect(out).toMatch(/never escape them as/);
        expect(out).toContain("docs/askuserquestion-cjk.md");
    });
});

describe("工具不好使时的回退", () => {
    test("先分清「偏好替用户答了」不算失败", () => {
        expect(out).toContain("[plan-tune auto-decide]");
        expect(out).toMatch(/NOT a failure/);
        expect(out).toMatch(/Do NOT retry, do NOT fall back to prose/);
    });

    test("真出错时只重试一次，且防重复打扰", () => {
        expect(out).toMatch(/retry the SAME call \*\*once\*\*/);
        expect(out).toMatch(/double-prompt/);
    });

    test("按会话类型分三岔，缺省当有人在", () => {
        expect(out).toContain("SESSION_KIND");
        expect(out).toMatch(/`spawned` -> auto-choose the recommended option/);
        expect(out).toMatch(/`headless` -> `BLOCKED/);
        expect(out).toMatch(/`interactive` -> \*\*prose fallback\*\*/);
        expect(out, "缺省行为没写明").toMatch(/empty\/absent ⇒ `interactive`/);
    });

    test("子会话遇到不可逆的事不许自作主张", () => {
        // 参考实现的 spawned 分支只说「自动选推荐项，不写散文、不 BLOCKED」
        // （generate-ask-user-format.ts:24）；这条不可逆例外是 parax 加的安全边界。
        expect(out).toMatch(/For destructive \/ irreversible choices, do NOT auto-choose/);
        expect(out).toMatch(/report the decision\s+to the parent session/);
    });

    test("写成散文时必须带的三样东西", () => {
        expect(out).toMatch(/A clear ELI10 of the issue itself/);
        expect(out).toMatch(/Completeness scores per choice/);
        expect(out).toMatch(/`Completeness: X\/10` on EACH/);
        expect(out).toMatch(/Recommendation: <choice> because <reason>/);
        expect(out).toMatch(/`\(recommended\)` marker on that choice/);
    });

    test("一个选项一段话，不是干巴巴的列表；说完停下等回复", () => {
        expect(out).toMatch(/ONE\s+paragraph per choice/);
        expect(out).toMatch(/never a bare bullet\s+list/);
        expect(out).toMatch(/reply with a letter/);
        expect(out).toMatch(/STOP and wait/);
    });

    test("回复对不上号时不许猜", () => {
        expect(out).toMatch(/Continuation — mapping a typed reply back to a brief/);
        expect(out).toMatch(/do NOT guess/);
        expect(out).toMatch(/Never apply a bare letter ambiguously/);
    });

    test("不可逆的事在散文里要更严：必须打字确认", () => {
        expect(out).toMatch(/One-way \/ destructive confirmations in prose/);
        expect(out).toMatch(/prose is a WEAKER gate than the tool/);
        expect(out).toMatch(/NEVER proceed on a vague, partial, or\s+ambiguous reply/);
        expect(out).toMatch(/Treat silence or "ok"\/"sure"/);
    });
});

describe("跨文件不变量：生成器写的前缀，必须是钩子真吐出来的那个", () => {
    // 照抄参考实现最后那一节（:250-267）。它守的是最阴的一类漂移：
    // 钩子改了措辞，生成器还写着旧的 —— 于是"偏好替用户答了"不再被认成
    // 「不算失败」，回退逻辑当场走错分支，而两个文件各自看都没毛病。
    const PREFIX = "[plan-tune auto-decide]";
    const hookPath = join(ROOT, "hosts", "claude", "hooks", "question-preference-hook.ts");

    test("钩子确实吐出这个前缀", () => {
        expect(readFileSync(hookPath, "utf8"), `钩子里找不到 ${PREFIX}`).toContain(PREFIX);
    });

    test("生成器引用的是同一个前缀", () => {
        const hookSrc = readFileSync(hookPath, "utf8");
        expect(hookSrc.includes(PREFIX) && out.includes(PREFIX),
            "两处前缀对不上 —— 回退逻辑会把「偏好已答」误判成失败").toBe(true);
    });
});

describe("消费方由 preamble-tier 决定，不是手写清单", () => {
    // 消费方由 preamble-tier 决定：这段随 tier 2 的开场白注入（gen-preamble.ts:83），
    // 所以判据从 tier 推导，不维护手写清单 —— 手写清单会随散文演进腐坏。
    // 同一处理见 test/parity-baseline.test.ts。
    const tierOf = (skill: string): number | null => {
        try {
            const m = readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8")
                .match(/^preamble-tier:\s*(\d+)/m);
            return m ? Number(m[1]) : null;
        } catch { return null; }
    };
    const hasSection = (skill: string): boolean => {
        try {
            return readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8")
                .includes("## AskUserQuestion Format");
        } catch { return false; }
    };
    const allSkills = readdirSync(join(ROOT, "skills"), {withFileTypes: true})
        .filter((d) => d.isDirectory()).map((d) => d.name);

    test("tier 2 的技能全都带这段，一个不漏", () => {
        const missing = allSkills.filter((s) => tierOf(s) === 2 && !hasSection(s));
        expect(missing, "这些是 tier 2 却没有提问格式段 —— gen-preamble 的接线断了").toEqual([]);
    });

    test("非 tier 2 的技能一个都不带 —— 否则是漏进去的", () => {
        const leaked = allSkills.filter((s) => tierOf(s) !== 2 && hasSection(s));
        expect(leaked, "这些不是 tier 2 却带了提问格式段").toEqual([]);
    });

    test("the current mapping has 16 consumers and no exceptions", () => {
        // The fixed count makes adding or removing an interactive skill an explicit contract change.
        const tier2 = allSkills.filter((s) => tierOf(s) === 2);
        expect(tier2.length,
            `tier 2 技能数变了（现在 ${tier2.length} 个：${tier2.join("、")}）。` +
            `confirm that the addition or removal is intentional, then update this count and the generator file header.`).toBe(16);
        expect(tier2.filter(hasSection)).toHaveLength(16);
    });
});
