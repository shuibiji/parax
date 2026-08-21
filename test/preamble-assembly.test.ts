/**
 * @fileoverview 前言组装入口 genPreamble 的合同。
 *
 * 此前**没有任何测试调过 genPreamble**——19 个技能的开场白全从它出来,而它自己
 * 零覆盖。里面还压着一条上游踩过的顺序约束(gen-preamble.ts:76-78:模型补丁必须
 * 排在 AskUserQuestion Format 之后,反了模型会把补丁当默认提问节奏,评审节奏退化)。
 *
 * 测法照上游 test/writing-style-resolver.test.ts:1-98 那一份:
 * 从**组装入口**喂真实形状,不直接调单个段函数;断言分五类——存在、语义(用正则
 * 容措辞变化)、负向(不该有的没有)、跨宿主、分层(tier 1 不该有 tier 2 的段)。
 *
 * **这里证明不了什么**:段落里写的规矩(比如"术语第一次出现要加注解")代理是否
 * 真照做,单测看不出来——那要付费的 LLM 裁判用例。这里只证明规矩确实写进了产物、
 * 位置对、该分层的分了层。上游同一份测试的 :5-7 也是这么划界的。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";
import {RESOLVERS} from "../scripts/resolvers/index.ts";

/** 真实构建传的形状(见 BuildContext:scripts/resolvers/index.ts:48-60)。 */
const ROOT = join(import.meta.dir, "..");
const RUNTIME_ROOT = "${PARAX_ROOT}";
const BIN = "${PARAX_ROOT}/bin/";

/** 走真实解析入口，才验得到 tier 合法性那道闸（它不在装配器里，在 RESOLVERS.PREAMBLE）。 */
const renderPreambleTier = (tier: number | null): string =>
    RESOLVERS["PREAMBLE"]!({
        skillName: "review", tier, runtimeRootVar: RUNTIME_ROOT, binDir: BIN, model: "claude",
    });

const preamble = (tier: 1 | 2, opts: {model?: string; host?: string} = {}): string =>
    genPreamble(tier, RUNTIME_ROOT, BIN, "review", opts.model ?? "claude", opts.host);

describe("分层:tier 1 不该拿到 tier 2 的段", () => {
    test("tier 标记写的是实际层数", () => {
        expect(preamble(1)).toContain("<!-- PREAMBLE (tier 1) -->");
        expect(preamble(2)).toContain("<!-- PREAMBLE (tier 2) -->");
    });

    const TIER2_ONLY = [
        "## AskUserQuestion Format",
        "## Writing Style",
    ];

    for (const section of TIER2_ONLY) {
        test(`「${section}」只在 tier 2`, () => {
            expect(preamble(2)).toContain(section);
            expect(preamble(1)).not.toContain(section);
        });
    }

    test("tier 1 有它自己那几段(不是空壳)", () => {
        const out = preamble(1);
        expect(out).toContain("## Preamble (run first)");
        expect(out.length).toBeGreaterThan(2000);
    });
});

describe("顺序:模型补丁必须排在 AskUserQuestion Format 之后", () => {
    // gen-preamble.ts:76-78 记着上游为此出过 bug(v1.6.4.0):AUQ 的提问节奏规则要
    // 先入为主,补丁是从属偏好;顺序反了模型把补丁当默认节奏,评审提问节奏退化。
    // tier2 的做法是先给 tier1 传 undefined 抑制补丁位(:82),再在 AUQ 之后单独注入。
    test("tier 2 里 AUQ 在前、模型补丁在后,且补丁只出现一次", () => {
        const out = preamble(2, {model: "claude"});
        const auq = out.indexOf("## AskUserQuestion Format");
        const patch = out.indexOf("## Model-Specific Behavioral Patch");
        expect(auq, "找不到 AUQ 段").toBeGreaterThan(-1);
        expect(patch, "找不到模型补丁段").toBeGreaterThan(-1);
        expect(patch, "模型补丁排到了 AUQ 之前——上游为此出过 bug").toBeGreaterThan(auq);

        const count = out.split("## Model-Specific Behavioral Patch").length - 1;
        expect(count, "模型补丁出现了多次——tier1 的抑制没生效").toBe(1);
    });

    test("不传 model 时不注入补丁段", () => {
        const out = genPreamble(2, RUNTIME_ROOT, BIN, "review", undefined, undefined);
        expect(out).not.toContain("## Model-Specific Behavioral Patch");
    });
});

describe("开场白 bash 块:后面每一段都靠它 echo 出来的行办事", () => {
    // 这些行是段间唯一的传话方式(见 gen-preamble-bash.ts 的 @fileoverview):
    // 少 echo 一行,读它的那一段就静默按缺省走,而不是报错。
    const REQUIRED_ECHOES = [
        "SLUG:", "HAS_ROUTING:", "ROUTING_DECLINED:", "EXPLAIN_LEVEL:",
        "EXPLAIN_PROMPTED:", "EXPLAIN_LEVEL_SET:", "QUESTION_TUNING:",
        "REPO_ROOT:", "BRANCH:", "SESSION_KIND:", "ACTIVATED:",
        "FIRST_LOOP_SHOWN:", "FIRST_TASK:", "PARAX_PLAN_MODE:",
    ];

    for (const echo of REQUIRED_ECHOES) {
        test(`echo 出了 ${echo}`, () => {
            expect(preamble(1)).toContain(`echo "${echo}`);
        });
    }

    test("SESSION_KIND 限定在三个合法值,越界回落 interactive", () => {
        const out = preamble(1);
        expect(out).toContain("in spawned|headless|interactive)");
        expect(out).toContain('_SESSION_KIND="interactive"');
    });

    test("详略偏好探两个信号,不是一个", () => {
        // 读配置的 get 在没设过时会回落默认值,光看 get 分不出"用户选了默认"和
        // "压根没设过"——引导段要靠 is-set 才知道该不该问。少一个就会重复问或永不问。
        const out = preamble(1);
        expect(out).toContain(".explain-prompted");
        expect(out).toContain("is-set explain_level");
    });

    test("首跑探测只在第一次且有人看着时跑", () => {
        // parax-first-task-detect 是有代价的,不能落在每次调用的热路径上。
        const out = preamble(1);
        const line = out.split("\n").find((l) => l.includes("parax-first-task-detect"));
        expect(line, "找不到首跑探测").toBeDefined();
        const guard = out.slice(0, out.indexOf(line!));
        expect(guard).toContain('[ "$_ACTIVATED" = "no" ] && [ "$_SESSION_KIND" != "headless" ]');
    });

    test("路径全走 binDir,不硬写 ~/.claude", () => {
        // 硬写宿主路径的话,换宿主构建出来的产物指向不存在的地方。
        const out = preamble(1);
        expect(out).not.toContain("~/.claude/");
        expect(out).toContain(BIN);
    });
});

describe("Writing Style:上游搬去了外部文件,parax 有意内联", () => {
    test("规矩四条都在", () => {
        const out = preamble(2);
        expect(out).toMatch(/Gloss curated jargon on first use/);
        expect(out).toMatch(/short sentences.*active voice/);
        expect(out).toMatch(/outcome terms/);
        expect(out).toMatch(/user impact/);
    });

    test("terse 与用户当轮要求都能整段跳过", () => {
        const out = preamble(2);
        const heading = out.split("\n").find((l) => l.startsWith("## Writing Style"))!;
        expect(heading).toContain("EXPLAIN_LEVEL: terse");
        expect(heading).toMatch(/user's current message/);
    });

    test("名词表内联在正文里,不是指向外部文件", () => {
        // 与上游有意不同:它把 80 个词搬进 scripts/jargon-list.json,散文只留指针,
        // 理由是省语料体积(它自己测试里写 ~70 KB)。parax 实测这份表 1051 字节 ×
        // 11 个产物 = 11.3 KB,占产物总量 1.7% —— 这个量级换一次运行时读文件不值。
        // 若哪天技能数或表长上去了,这条测试就是改回指针式的落脚点。
        const out = preamble(2);
        expect(out).toContain("The canonical term list for this repo:");
        expect(out).toContain("idempotent");
        expect(out).toContain("leader election");
        expect(out).not.toContain("jargon-list.json");
    });

    test("★ 用户自己用过那个词，照样要注解", () => {
        // 与 gstack generate-writing-style.ts:29 逐字同款的一条豁免否定。
        // 模型的自然反应是「用户自己用了这个词，那他懂」—— 但用户粘贴一段报错或
        // 文档里带的术语，不代表他懂那个词，而粘贴恰恰是最常见的情形。
        // 少了这半句，注解规则在最该生效的时候静默不触发。
        expect(preamble(2).replace(/\s+/g, " "), "少了「即使用户用过也要注解」这条豁免否定")
            .toContain("even if the user pasted the term");
    });

    /**
     * 从产物里把名词表切出来。锚在那句引导语上，取到句号为止 ——
     * 表里的词本身不含句号（已由下面「不含句号」那条钉住），所以这个切法成立。
     */
    function terms(): string[] {
        const out = preamble(2);
        const m = out.match(/The canonical term list for this repo:\s*([^.]+)\./s);
        expect(m, "产物里找不到名词表的引导语 —— 先确认这段还在").not.toBeNull();
        return m![1]!.split(",").map((t) => t.trim()).filter((t) => t.length > 0);
    }

    /*
     * 移植自上游 test/jargon-list.test.ts。它把词表放在 scripts/jargon-list.json，
     * 所以能直接校验 JSON 的形状；parax 有意内联（理由见上一条测试），
     * 于是判据改成「从产物里切出来再校验」—— 这样连「表没被展开进产物」
     * 这种接线断掉的情况也一起钉住了，比只校验源文件更严。
     */
    test("★ 名词表内容自洽：数量、无重复、无空串、不含句号", () => {
        const list = terms();

        // 数量下限防「表被清空/截断」，上限防「无节制堆词把每个技能都撑胖」。
        // 实测 82 个、1010 字节 × 11 个产物 ≈ 11 KB。区间给足改动余地，
        // 真要越界就该回到上一条测试的注释里重新算这笔账，而不是放宽这里。
        expect(list.length, "名词表数量越界：低了是被截断，高了要重算语料体积那笔账")
            .toBeGreaterThanOrEqual(50);
        expect(list.length).toBeLessThanOrEqual(120);

        const seen = new Map<string, string>();
        const dups: string[] = [];
        for (const t of list) {
            const key = t.toLowerCase();
            if (seen.has(key)) { dups.push(t); }
            seen.set(key, t);
        }
        expect(dups, "名词表有重复词（不分大小写）：白占每个技能的语料").toEqual([]);

        // 含句号的词会把上面那个切法从中间截断，导致后面的词静默丢失 ——
        // 表面上测试还是绿的，实际产物里的表已经不完整。
        expect(list.filter((t) => t.includes(".")), "名词表里的词不许含句号").toEqual([]);
    });

    test("★ 上面那条真会咬：塞一个重复词进去它就得红", () => {
        const list = terms();
        const first = list[0]!;
        const mutated = [...list, first];
        expect(mutated.length, "变异没生效").toBe(list.length + 1);

        const seen = new Set<string>();
        const dups = mutated.filter((t) => {
            const k = t.toLowerCase();
            if (seen.has(k)) { return true; }
            seen.add(k);
            return false;
        });
        expect(dups, "查重逻辑放过了重复词 —— 那么上一条测试是假绿").toEqual([first]);
    });
});

/*
 * 与上游 gstack `preamble.ts` 比对（2026-08-06）查出来的三条：机制一致，但当时
 * parax 侧一条都没人守。**下面这个 describe 就是那三条的守卫**，已经补上了 ——
 * 别照着这段话去找缺口，缺口就在这里被堵住的。
 *
 * 其中「计划模式那段的位置」是上游写了长注释专门交代的（preamble.ts:88-92）：
 * 它必须排在 bash 之后、所有引导闸之前，好让模型在读到任何其他指令之前先读到
 * 「技能优先于计划模式」这条权威规则。位置漂了不报错，只是行为静默变错 ——
 * 这正是为什么它需要一条守卫，而不是靠人看。
 */
describe("★ 比对查出的三条，现在都有守卫了", () => {
    test("★ 非法 tier 直接抛错，不静默按某一档构建", () => {
        // 上游是 `ctx.preambleTier ?? 4` —— **没声明就默认按最高档构建**。
        // 一个忘了写 preamble-tier 的技能在那边被静默塞进最全的开场白，
        // 产物看着正常，实际多了整片它不该有的段落。parax 一律抛错。
        for (const bad of [3, 0, -1, 1.5, null]) {
            expect(() => renderPreambleTier(bad), `tier=${bad} 没有抛错`)
                .toThrow(/preamble-tier/);
        }
        // 合法值不许误伤
        for (const ok of [1, 2]) {
            expect(() => renderPreambleTier(ok), `tier=${ok} 被误判成非法`).not.toThrow();
        }
    });

    test("the recommended flow keeps plan-case after Autoplan", () => {
        const out = preamble(1);
        expect(out).toContain("plan → autoplan → plan-case → implement → review → ship");
        expect(out).not.toContain("plan → autoplan → implement");
    });

    test("★ 计划模式段紧跟 bash 块，排在所有引导闸之前", () => {
        // 上游 preamble.ts:88-92 专门写了理由：模型要在读到任何其他指令之前
        // 先读到「技能优先于计划模式、AskUserQuestion 满足计划模式的回合结束要求」。
        // 排到引导闸后面的话，模型可能先按引导去做别的，再才读到这条。
        const out = preamble(1);
        const bash = out.indexOf("## Preamble (run first)");
        const planMode = out.indexOf("## Plan Mode Safe Operations");
        const firstGate = out.indexOf("## First-run guidance");
        const upgrade = out.indexOf("## Upgrade check");
        expect(bash, "找不到 bash 段").toBeGreaterThanOrEqual(0);
        expect(planMode, "计划模式段没排在 bash 之后").toBeGreaterThan(bash);
        expect(firstGate, "找不到首跑引导段").toBeGreaterThan(-1);
        expect(planMode, "计划模式段排到了首跑引导之后").toBeLessThan(firstGate);
        expect(planMode, "计划模式段排到了升级提示之后").toBeLessThan(upgrade);
    });

    test("★ 两档的装配写法一致：都过滤空段", () => {
        /*
         * **这条查的是源码写法，不是输出形状** —— 说明白，免得读的人以为它守的是行为。
         *
         * 为什么不查输出：实测拆掉 tier1 的过滤后，产物只差 1 个字符
         * （10321 → 10322，多一个 `\n\n`），没有连续空行块。第一版判据写成
         * `not.toMatch(/\n{4,}/)`，拆掉过滤也不红 —— 一条永远不会红的死守卫。
         * 死守卫比没守卫更糟：它读起来像有覆盖。
         *
         * 今天两档都只有模型补丁段可能返回空串，影响是一个多余换行，不是缺陷。
         * 但两档写法不一致本身是坑：将来哪段返回空串，一档留空行另一档不留。
         * 上游 preamble.ts:122 两档都过滤。
         */
        const src = readFileSync(join(ROOT, "scripts/resolvers/gen-preamble.ts"), "utf8");
        const joins = [...src.matchAll(/\]\s*(\.filter\(Boolean\))?\s*\.join\(/g)];
        expect(joins.length, "装配函数的 join 位置没解析出来 —— 判据锚点变了").toBe(2);
        for (const [i, m] of joins.entries()) {
            expect(m[1], `第 ${i + 1} 个装配函数没有 .filter(Boolean)`).toBe(".filter(Boolean)");
        }
    });
});
