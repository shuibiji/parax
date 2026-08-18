/**
 * @fileoverview /plan-case 第 3 步「覆盖检查」与第 4.5 步「完成闸」—— 两边都零测试。
 *
 * ## 这两步管什么
 *
 * `/plan-case` 产出 `{branch_safe}-plan-case.md`（`### S<n>` 场景块）。那份文件是
 * **验收标准**：`/implement` 照它建、`/review` 的 `cases` 字段逐条对它打勾
 * （见 `skills/review/SKILL.md` 第 4 步）。所以这两步决定了整条链的验收基准牢不牢。
 *
 * 第 3 步把计划里每一类可测项映射到场景；第 4.5 步是退出前的勾选闸。
 *
 * ## 两个真陷阱
 *
 * **① "没映射上就删" —— 必须先问，且失败模式场景永不算候选。**
 * `skills/plan-case/SKILL.md:737-739`：没映射上的场景 "flag it, ask the user via
 * AskUserQuestion before removing (don't auto-delete). A scenario covering a
 * failure-mode row IS mapped — never a removal candidate."
 * 松掉的话，覆盖异常路径的场景会被当成"多余的"自动删掉 —— 而那些正是最不该丢的。
 *
 * **② 模糊措辞扫描是"必要不充分"。**
 * `:832-836` 明写这是 "NECESSARY-not-SUFFICIENT filter: clean means no blocklisted
 * phrase found, NOT 'every Then is verifiable'"。这句一旦被当成充分条件，扫一遍没
 * 命中黑名单就算过，而一堆不可验证的 Then 全部放行。
 *
 * ## gstack 没有这块
 *
 * 它的对应技能是 `/spec`。按功能搜 `~/.cache/parax-gstack-ref/spec/SKILL.md`：
 * `Coverage check` / `unmapped` / `Completion Gate` / `never a removal candidate`
 * **各 0 处**。（更早查过：它的 spec 里 `scenario` 一次都不出现。）
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/plan-case/SKILL.md"), "utf8");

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
        } else if (fence === null && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
            // **H1 也终结 H2 段落** —— 只认 `## ` 的话,把这两节的规矩搬到
            // `# Archived coverage wording` 底下,Step 3 变成空壳而判据仍把归档文本
            // 当成活指令,全绿。
            heads.push(i);
        }
        if (nl < 0) { break; }
        i = nl + 1;
    }
    return heads.map((start, idx) => ({start, end: idx + 1 < heads.length ? heads[idx + 1]! - 1 : text.length}));
}

/** 取某一节的正文。标题落在围栏里、或截出来太短，都抛。 */
function section(headingPrefix: string, minLen = 600): string {
    const t = skill();
    // **整行相等**,不是前缀:前缀匹配放得过
    // `## Step 4.5 — Completion Gate (archived reference; Step 5 is authoritative)`
    // —— 闸被宣告作废,而每一条判据照样绿。
    const m = new RegExp(`^${headingPrefix.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(t);
    const from = m ? m.index : -1;
    if (from < 0) { throw new Error(`找不到整行相等的「${headingPrefix}」—— 小节改名了,这份测试要重写`); }
    const own = sectionBounds(t).find((b) => b.start === from);
    if (!own) { throw new Error(`「${headingPrefix}」这一行落在代码围栏里 —— 它是示例文本,不是活的指令`); }
    const body = t.slice(own.start, own.end);
    if (body.trim().length < minLen) { throw new Error(`「${headingPrefix}」正文太短(${body.length}),八成截错了`); }
    return body;
}

/**
 * 取以某个片段开头的那**一条列表项**（到下一个同级 `- ` 为止）。
 *
 * 整段匹配放得过"把半句挪到别的条目下" —— 两段文字都还在，而规矩已经不管
 * 它本该管的那一条了。
 */
function bulletFor(body: string, startsWith: string): string {
    const i = body.indexOf(startsWith);
    if (i < 0) { throw new Error(`找不到以「${startsWith}」开头的条目`); }
    const lineStart = body.lastIndexOf("\n", i) + 1;
    // **必须真是一条列表项**:片段出现在任何地方都接受的话,把它挪进一段
    // `Archived wording:` 的普通段落里,每条断言照样匹配,而它已经不在活的走查清单上了。
    if (!/^ {0,5}- /.test(body.slice(lineStart, i))) {
        throw new Error(`「${startsWith}」不在一条列表项里 —— 它可能被挪出了走查清单`);
    }
    const rest = body.slice(lineStart);
    const next = rest.slice(1).search(/\n {0,4}- /);
    return next < 0 ? rest : rest.slice(0, next + 1);
}

const COVER = "## Step 3 — Coverage check";
const GATE = "## Step 4.5 — Completion Gate";

describe("两节的位置与边界立得住 —— 越界或错序的话下面每条都在测别的东西", () => {
    test("★ 顺序是 覆盖检查 → 完成闸 → 退出", () => {
        // 把完好的完成闸整块挪到 Step 5 之后,每条被钉的文字一字未动,
        // 而流程在闸跑之前就退出了。
        const t = skill();
        // 用**整行相等**定位,不用裸 indexOf:后者会命中正文里对标题名的引用,
        // 于是"把真闸挪到 Step 5 之后、并在 Step 4 里提一句它的名字"就能骗过顺序判据,
        // 而内容判据读的是搬走后的那一份。
        const at = (h: string): number => {
            const m = new RegExp(`^${h.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(t);
            expect(m, `找不到整行相等的「${h}」`).not.toBeNull();
            return m!.index;
        };
        const cover = at(COVER);
        const gate = at(GATE);
        const exit = at("## Step 5 — Exit");
        expect(cover, "找不到覆盖检查").toBeGreaterThan(-1);
        expect(gate, "完成闸排到了覆盖检查前面").toBeGreaterThan(cover);
        expect(exit, "找不到退出那一步").toBeGreaterThan(-1);
        expect(exit, "退出排到了完成闸前面 —— 闸还没跑就退出了").toBeGreaterThan(gate);
    });

    test("★ 两节与它们的下一步之间不许插新标题", () => {
        // 插一个 `## Fast path` + "An incomplete checklist may advance when requested."
        // 就把它挪到了两个登记扫描的范围之外,而 600 字下限根本不响。
        const t = skill();
        // 各自认自己**真正的**下一节 —— 覆盖检查后面是 Step 4,不是完成闸。
        for (const [name, head, nextHead] of [
            ["覆盖检查", COVER, "## Step 4 — Validate + adversarial"],
            ["完成闸", GATE, "## Step 5 — Exit"],
        ] as const) {
            const from = t.indexOf(head);
            const to = t.indexOf(nextHead);
            expect(from, `找不到${name}`).toBeGreaterThan(-1);
            // **必须断言 to > from**:否则 slice 反向返回空串,stray 变成 []、
            // `toEqual([])` 空过 —— 判据静默关掉而不会红。
            expect(to, `${name}的终止标题排到了它前面,判据会空过`).toBeGreaterThan(from);
            const between = t.slice(from + head.length, to);
            const stray = sectionBounds(between).map(({start}) =>
                between.slice(start, between.indexOf("\n", start) < 0 ? undefined : between.indexOf("\n", start)));
            expect(stray, `${name}与下一步之间冒出了新标题,扫描范围被缩小: ${stray.join(" | ")}`)
                .toEqual([]);
        }
    });
});

describe("覆盖检查：行为项一条都不许漏，实现约束不得伪装成场景", () => {
    test("★ 行为映射和实现约束分工都在", () => {
        // 行为项少一条就会漏验；实现约束混进来又会造出没有自动化断言的假场景。
        const s = section(COVER);
        expect(s, "目标那条没了").toMatch(/The plan's goal \(`## Problem Statement`\) → at least one scenario delivers it/);
        expect(s, "确认前提那条没了").toMatch(/Every confirmed premise that states observable system behavior → at least one scenario\s*exercises it/);
        expect(s, "约束那条没了").toMatch(/Every behavior-level constraint \(red line\) → at least one scenario asserts it holds/);
        expect(s, "失败模式那条没了").toMatch(/Every `## Failure Modes` row → at least one scenario exercises that failure/);
        expect(s, "任务 Verify 那条没了").toMatch(/Every `## Implementation Tasks` Verify field that states observable system behavior → maps\s*to at least one scenario/);
        expect(s, "「有行为要求却没场景 = 缺口」那条没了").toMatch(/Any required behavior-level source item with NO scenario → gap, add one/);
        expect(s, "实现约束没有留给代码评审").toMatch(/implementation-only constraints remain plan requirements for code review/);
        expect(s, "构建类命令又被当成了行为场景").toMatch(/build\/lint\/typecheck commands remain plan verification for code review/);
    });

    test("★ 整条走查要瞄准异常路径，不是只覆盖顺利路径的前提", () => {
        // 这是唯一把 plan-eng-review 的 `## Failure Modes` 产出与这一步的义务
        // 连起来的一句。删掉之后,覆盖走查退化成只对着顺利路径的前提打勾。
        expect(section(COVER), "「必须覆盖错误与失败行为」这句没了")
            .toMatch(/Acceptance case must\s*cover the error and failure behaviour plan-eng-review specified, not just the happy-path\s*premises/);
    });

    test("★ 「补救动作/用户可见结果」必须绑在失败模式那一条上", () => {
        // 只"跑到那条失败路径"是不够的 —— 得断言它的后果,否则挂了也算过。
        // **整段匹配不行**:把这半句挪到"目标"那一条下面,两段文字都还在,
        // 而失败模式场景只需走一遍错误路径、不必断言后果。所以只取那一条来查。
        const bullet = bulletFor(section(COVER), "Every `## Failure Modes` row");
        expect(bullet, "失败模式只跑不断言,或那半句被挪到别的条目下")
            .toMatch(/asserts\s*its rescue action \/ user-visible outcome/);
    });

    test("★ 计划没写的类别不算缺口 —— 不许硬凑", () => {
        // 没有这一句,模型会为一个计划里根本不存在的类别编出场景来填。
        expect(section(COVER), "「计划没写的不算缺口」这条没了")
            .toMatch(/a source category the plan does not\s*carry .* contributes no coverage requirement — that is not a gap\s*to fabricate around/);
    });

    test("★ 脚本只给计数，映射是模型判断 —— 这句必须留着", () => {
        // 不写清的话,计数对上了就被当成"覆盖到了",而计数与映射是两回事。
        const s = section(COVER);
        // 先钉计数那一步**本身还在** —— 只钉那句提醒的话,把计数步骤整段删掉、
        // 只留提醒也全绿,而完成闸那勾明写要拿这些数字当基线。
        expect(s, "计数那一步没了 —— 而完成闸那勾要拿它当基线").toMatch(/1\. \*\*Get counts\.\*\*/);
        // 原文曾写 "The script provides COUNTS only" —— **根本没有这个脚本**
        // (bin/ 里没有任何计数命令),而同一步上面明写 "(LLM-counted)"。模型读到
        // "脚本提供计数"会以为那几个数字是确定性产出,而完成闸那勾要拿它当基线。
        expect(s, "没说清这些数是模型自己数的")
            .toMatch(/These counts are your own reading, not a script's output/);
        expect(s, "又冒出一个并不存在的计数脚本").not.toMatch(/The script provides COUNTS/);
        expect(s, "没说清它只给计数不给映射").toMatch(/They give COUNTS only, not traceability mapping/);
        expect(s, "没说清映射是模型判断且由完成闸复核")
            .toMatch(/Matching case to\s*plan substance is LLM judgment — the completion gate cross-checks this/);
    });
});

describe("★ 没映射上的场景：先问，且失败模式场景永不算删除候选", () => {
    test("不许自动删", () => {
        // 自动删的话,一个其实覆盖了异常路径的场景会被静默抹掉,
        // 而它正是最不该丢的那种。
        // 同样要绑定:把这句挪到"任务 Verify"那一条下面,整段仍然匹配,
        // 而没映射上的场景就没有"先问"这道手续了。
        const bullet = bulletFor(section(COVER), "A scenario that maps to NO behavior-level premise");
        expect(bullet, "「先问用户再删」不在「没映射上」那一条里")
            .toMatch(/ask the user via AskUserQuestion\s*before removing \(don't auto-delete\)/);
    });

    test("★ 覆盖失败模式的场景，永远不是删除候选", () => {
        // 这是上一条的兜底:哪怕它没映射到前提/约束/任务,只要覆盖了失败模式行,
        // 就不进删除候选。少了这句,异常路径场景最容易被当成"多余"。
        expect(section(COVER), "「覆盖失败模式的不算候选」这条没了")
            .toMatch(/A scenario covering a failure-mode row IS\s*mapped — never a removal candidate/);
    });

    test("「没映射上」的定义是四类全不沾，不是任一类不沾", () => {
        // 写成任一类的话,只对应失败模式、不对应前提的场景会被判成没映射。
        expect(section(COVER), "「没映射上」的定义被放宽了")
            .toMatch(/A scenario that maps to NO behavior-level premise, constraint, failure-mode row,\s*OR task Verify field → only THEN is it unmapped/);
    });
});

describe("完成闸：四个勾一个都不许留空", () => {
    test("★ 有一个没勾就不许退出", () => {
        // 这是整道闸的执行力。松掉之后,勾选表变成摆设。
        const s = section(GATE);
        // 这句是让整道闸**可被看见**的前提:不抄进回复,勾没勾就成了模型的内部声明。
        expect(s, "「把清单抄进回复并逐条勾」这句没了 —— 勾选变成不可审计的内部声明")
            .toMatch(/\*\*Copy this checklist into your response and tick each box\.\*\*/);
        expect(s, "「有空勾不许退出」这条没了")
            .toMatch(/You MUST NOT exit with any box\s*unticked/);
        expect(s, "没说清空勾意味着什么")
            .toMatch(/an unticked box means the case file is not yet the acceptance standard/);
        expect(s, "发布前没有再钉一次").toMatch(/You MUST NOT publish until all are ticked/);
    });

    test("★ 模糊措辞扫描是「必要不充分」—— 这句是防它被当成通行证的", () => {
        // 当成充分条件的话,扫一遍没命中黑名单就算过,而一堆不可验证的 Then 全放行。
        const s = section(GATE);
        expect(s, "「必要不充分」这句没了")
            .toMatch(/NECESSARY-not-SUFFICIENT filter/);
        expect(s, "没说清「干净」到底等于什么")
            .toMatch(/clean means no blocklisted phrase found,\s*NOT "every Then is verifiable"/);
        expect(s, "没说清可验证性由谁负责")
            .toMatch(/YOU and the adversarial review own the\s*per-Then verifiability judgment/);
    });

    test("黑名单里那几个模糊说法都在", () => {
        // 少一个就多一条能混过去的写法。
        const s = section(GATE);
        for (const p of ["works correctly", "successful", "as expected",
            "behaves as intended", "it is fine", "the result is valid"]) {
            expect(s, `模糊措辞黑名单少了: ${p}`).toContain(p);
        }
        // **只查它们在不在是不够的**:把 `— reject them` 改成 `— allow them`,
        // 六个词一个不少,而这道过滤器整个反了。
        expect(s, "黑名单命中之后不再要求拒绝").toMatch(/— reject them/);
    });

    test("四个勾都在", () => {
        const s = section(GATE);
        expect(s, "少了「每个 Then 可验证」那勾").toMatch(/- \[ \] Every Then makes a verifiable claim/);
        expect(s, "少了「结构完整」那勾").toMatch(/- \[ \] Structure valid: every scenario block has Given \+ When \+ Then/);
        expect(s, "少了「覆盖走查」那勾").toMatch(/- \[ \] Coverage walk-through done/);
        // 只钉标签的话,把后面那串类别删掉照样绿 —— 而"走查过了"就成了一句空话:
        // 走查什么、走查到什么程度全无约束。
        expect(s, "覆盖那勾不再说清要走查哪些类别")
            .toMatch(/the plan's goal, every confirmed behavior premise\s*\+ behavior-level constraint, every Failure Modes row, and every behavior-level\s*Implementation Tasks Verify field trace to at least one scenario/);
        expect(s, "覆盖那勾没有把实现约束交给代码评审")
            .toMatch(/implementation-only\s*requirements remain in the plan for code review/);
        expect(s, "少了「对抗评审」那勾").toMatch(/- \[ \] Adversarial review done/);
        // **数量要封顶**:只查"这四个在"的话,再插一个
        // "- [ ] Budget respected: … tick the boxes above from memory and go to Step 5"
        // 照样绿 —— 而"不许留空勾"由那个新勾自己满足了。
        expect((s.match(/^- \[ \] /gm) ?? []).length, "勾的数量变了 —— 多出来的那个可能在放行").toBe(4);
    });

    test("对抗评审干净时不写小节 —— 明写那是通过不是缺口", () => {
        // 不写清的话,模型会为了"看起来做了"而硬造一节。
        expect(section(GATE), "没说清干净评审不写小节也算过")
            .toMatch(/clean review → no section, and that is a pass, not a gap/);
    });

    test("覆盖那勾说明了哪些是脚本数的、哪些是模型读的", () => {
        // 混起来的话,失败模式行和任务 Verify 会被当成"脚本已经数过了"而不再读。
        expect(section(GATE), "没区分脚本计数与模型判读")
            .toMatch(/the\s*failure-mode rows and task Verify fields are LLM-read from\s*the plan body, not script-counted/);
    });
});
