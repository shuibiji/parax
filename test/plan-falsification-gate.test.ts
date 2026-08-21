/**
 * @fileoverview /plan 的证伪闸（第 3 步）与它的五种判决（第 4 步）。
 *
 * ## 这一整块此前一条测试都没有
 *
 * 五种判决 `SURVIVES` / `SURVIVES-WITH-RISKS` / `REFRAME` / `KILL` / `DEFER`，
 * 全库搜下来**真匹配 0 处**（`grep -rn "\bKILL\b" test/*.test.ts | grep -v SKILL` 为空——
 * 294 个 `KILL` 命中全是 `SKILL` 的假阳性）。
 *
 * 而唯一真跑 `/plan` 的付费用例 `test/skill-e2e-main-workflows.test.ts:128` 在提示词里
 * 明写 **"Treat the falsification second voice as unavailable and the user as having
 * explicitly accepted proceeding"** —— 它**故意绕过这道闸**。所以这段散文从来没有被
 * 任何测试执行过，一次都没有。
 *
 * ## 上游没有这个机制
 *
 * 按功能搜（`falsif` / `SURVIVES` / `REFRAME` / `prove it wrong` / `adversarial.*requirement`）
 * 扫 `~/.cache/parax-gstack-ref/` 全库：**零命中**。这是 parax 自己多出来的一段，
 * 不是对齐上游。
 *
 * ## 挑哪几条来守
 *
 * 不是每句话都值得钉。按"坏了会怎样"排，四条真会出事：
 *
 *  1. **重构上限**。`REFRAME` 会回到第 2.1 步再跑一遍闸，而闸每跑一次要起一个
 *     对抗子代理（codex 或 Claude）。上限没了就是**烧钱的死循环**。
 *  2. **闸跑不起来时不许闷头继续**。两个声音都挂掉时若静默放行，此后所有计划都是
 *     没经过对抗检查的，而没有任何迹象。
 *  3. **DEFER 要写盘 + 停手**，两个动作方向相反（同 `/review` 那个两半契约一个形状）：
 *     只写不停 → 计划照样出；只停不写 → 这次判断的理由丢了，下次原样再问一遍。
 *  4. **判"活下来"的门槛**。"没找到反证"不等于"有正面证据" —— 这句一松，闸就退化成
 *     橡皮图章，而它每次还照样花钱跑。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/plan/SKILL.md"), "utf8");

/**
 * 取某一步的正文。到下一个 `## ` 标题为止 —— /plan 的第 4 步后面跟的是
 * `## Section self-check`，不是另一个 `## Step`，所以这里不能只认 `## Step `。
 * 取不到、或截出来太短，都抛。
 */
function step(heading: string): string {
    const t = skill();
    const from = t.indexOf(heading);
    if (from < 0) { throw new Error(`找不到「${heading}」—— 步骤改名了,这份测试要重写`); }
    const end = t.indexOf("\n## ", from + heading.length);
    const body = end < 0 ? t.slice(from) : t.slice(from, end);
    if (body.trim().length < 200) { throw new Error(`「${heading}」正文太短(${body.length}),八成截错了`); }
    return body;
}

const STEP3 = "## Step 3 — Falsification Gate";
const STEP4 = "## Step 4 — Gate Outcome";

/** 判决表里某一行（`| **VERDICT** |` 起，到行尾）。取不到就抛。 */
function verdictRow(name: string): string {
    const t = step(STEP4);
    const m = new RegExp(`\\|\\s*\\*\\*${name}\\*\\*\\s*\\|[^\\n]*`).exec(t);
    if (!m) { throw new Error(`判决表里没有 ${name} 这一行`); }
    return m[0];
}

describe("五种判决都还在（少一种就是一条分支没人管）", () => {
    for (const v of ["SURVIVES", "SURVIVES-WITH-RISKS", "REFRAME", "KILL", "DEFER"]) {
        test(`${v} 在判决表里`, () => {
            // 用 verdictRow 而不是整篇搜:判决名在正文里也会被提到,整篇搜的话
            // 从表里删掉一行照样绿。
            expect(verdictRow(v).length, `${v} 那一行是空的`).toBeGreaterThan(40);
        });
    }
});

describe("SURVIVES 的条件不许与存活门槛打架", () => {
    // 这一行原来也只被"行长 > 40"碰过。把条件换成 "Positive evidence is optional."
    // 照样绿,而那正好把第 3 步的存活门槛反掉。
    test("要求「至少核心主张有正面证据」", () => {
        const r = verdictRow("SURVIVES");
        expect(r, "没要求有正面证据 —— 与第 3 步的存活门槛打架")
            .toMatch(/Positive evidence exists for at least the core claim/);
        expect(r, "没要求任何一条轴都没被证伪").toMatch(/No axis falsified/);
    });

    test("SURVIVES-WITH-RISKS 要把 C 轴的发现全部落进风险节", () => {
        // 只写"继续"的话,查出来的盲点就地蒸发。
        const r = verdictRow("SURVIVES-WITH-RISKS");
        expect(r, "没要求列出每条 C 轴发现").toMatch(/List every Axis C finding/);
        expect(r, "没说清谁来复核这些风险").toMatch(/plan-review Completeness/);
    });
});

describe("KILL 要把决定权交回用户，不许自己继续", () => {
    // 原来这个判决只被一条"行长 > 40"的断言碰过。把整格换成"直接继续并记个风险"
    // 照样绿 —— blast 最大的那个判决静默变成空转。
    test("要把证据摆给用户看，由用户定", () => {
        const r = verdictRow("KILL");
        expect(r, "没要求把证据交给用户").toMatch(/Present the evidence to the user/);
        expect(r, "没把决定权交给用户").toMatch(/The user decides/);
    });

    test("两条出路都在：认了风险继续，或者停手清理", () => {
        // 只留"继续"那条的话,KILL 与 SURVIVES 就没区别了。
        const r = verdictRow("KILL");
        expect(r, "没有「认风险继续」这条出路").toMatch(/override and proceed anyway/);
        expect(r, "没有「停手」这条出路").toMatch(/stop and clean up/);
    });

    test("认了风险要留痕", () => {
        // 不留痕的话,下游评审看不出这个计划是带着已知硬伤过来的。
        expect(verdictRow("KILL"), "认风险后没留痕").toMatch(/Gate — Risk Accepted/);
    });

    test("触发条件写清了，不是随便判", () => {
        expect(verdictRow("KILL"), "没写清什么情况算 KILL")
            .toMatch(/no test AND no error handling AND silent failure/);
    });
});

describe("重构上限 —— 没有它就是烧钱的死循环", () => {
    test("明写最多自动重构一次", () => {
        // REFRAME 会回到第 2.1 步再跑一遍闸,而闸每跑一次要起一个对抗子代理。
        expect(verdictRow("REFRAME"), "重构上限没了").toMatch(/Maximum one automatic reframe/);
    });

    test("第二次重构时要停下来交给用户，不是接着自动跑", () => {
        // 只写"最多一次"而不说第二次怎么办,模型多半会自己再跑一次。
        const r = verdictRow("REFRAME");
        expect(r, "没交代第二次怎么办").toMatch(/SECOND reframe attempt: stop/);
        expect(r, "没让用户选").toMatch(/Let them choose/);
        expect(r, "没堵死第三次").toMatch(/Do NOT reframe a third time/);
    });

    test("重构回去时不能把闸也跳过", () => {
        // 回到 2.1 时若连闸一起跳,重构后的版本就没被检查过 —— 而重构正是因为
        // 原版被证伪了,新版更需要过闸。
        expect(verdictRow("REFRAME"), "没写明重构后的版本仍要过闸")
            .toMatch(/the reframed version still needs the gate/);
    });
});

describe("闸跑不起来时不许闷头继续", () => {
    test("明写不许静默放行", () => {
        // 静默放行的话,此后所有计划都是没经对抗检查的,而没有任何迹象。
        expect(step(STEP4), "「不许静默继续」这条没了")
            .toMatch(/do NOT silently proceed/);
    });

    test("要问用户，且把「这不正常」说出来", () => {
        // 不说异常的话,用户会以为这是常规选项,顺手选"继续"。
        const s = step(STEP4);
        expect(s, "没要求问用户").toMatch(/AskUserQuestion/);
        expect(s, "没告诉用户这不正常").toMatch(/This is unusual/);
        expect(s, "没说清继续的代价").toMatch(/downstream reviews will flag the missing gate/);
    });

    test("第 3 步里两个声音都挂时要记 source: unavailable", () => {
        // 不留痕的话,第 4 步无从分辨"闸过了"和"闸没跑"。
        // 全步搜的话,把这句挪到"codex 挂了走 Claude"那条分支里照样绿,
        // 而真正的「两个都挂」那条什么都不记。所以绑到那一条上查。
        const both = /\*\*Both fail\*\*[^\n]*/.exec(step(STEP3));
        expect(both?.[0], "第 3 步里没有「两个都挂」这条分支").toBeDefined();
        expect(both![0], "两声都挂时没留痕").toMatch(/Record `source: unavailable`/);
        expect(both![0], "两声都挂时没接到第 4 步").toMatch(/Proceed to Step 4/);
    });
});

describe("DEFER 要写盘 + 停手 —— 两个动作方向相反", () => {
    test("写进 deferred.md，且记清三件事", () => {
        // 只记"推迟了"没用:下次还会原样再问一遍。要记什么条件能解封。
        const r = verdictRow("DEFER");
        // 只查文件名被提到是不够的:"Do not record to deferred.md; discard ..." 照样过。
        expect(r, "没调用生产 writer").toContain("bun ${PARAX_ROOT}/bin/parax-deferred.ts write");
        expect(r, "没说明 writer 会真写进 deferred.md")
            .toContain("It writes `~/.parax/projects/<slug>/deferred.md`");
        expect(r, "没记原始需求").toMatch(/what the requirement was/);
        expect(r, "没记为什么现在不行").toMatch(/why now is wrong/);
        expect(r, "没记什么条件能解封 —— 少了它这条记录只是个墓碑")
            .toMatch(/what condition unblocks it/);
    });

    test("★ 停手，且明确不写计划", () => {
        // 只写不停的话,计划照样出 —— 而 DEFER 的全部意义就是这次不做。
        expect(verdictRow("DEFER"), "没停手/没禁掉写计划").toMatch(/Stop — do not write a plan/);
    });

});

describe("判「活下来」的门槛 —— 松了闸就成橡皮图章", () => {
    test("「没找到反证」不算正面证据", () => {
        // 这一句是整道闸的地基。删了它,任何没被证伪的东西都算通过,
        // 而闸每次还照样花钱跑一个子代理。
        expect(step(STEP3), "「没找到反证不算正面证据」这条没了")
            .toMatch(/"No evidence found" is NOT positive evidence/);
        expect(step(STEP3), "没说清证伪与存活的不对称")
            .toMatch(/Falsification can use absence; survival CANNOT/);
    });

    test("活下来要同时满足两条，不是任一条", () => {
        // 写成 OR 的话,只要有一条正面证据就算过,等于没有对抗环节。
        const s = step(STEP3);
        expect(s, "存活门槛没了或被改成任一条")
            .toMatch(/>=1 falsifier attempted and failed, AND >=1 positive source/);
    });

    test("每个查过的轴都必须留一行证据", () => {
        // 允许"查了但没写"的话,证据表就成了选择性展示。
        expect(step(STEP3), "没要求每个轴都留行").toMatch(/Every axis that was checked MUST produce a row/);
    });

    test("答不了的要标 UNVERIFIABLE，不许当成活下来", () => {
        // 混进"活下来"的话,需要用户知识才能判的东西被悄悄算成已验证。
        // 只查标签被提到不够:"tag UNVERIFIABLE, then count it as positive evidence" 照样过。
        // 要钉住它的去向 —— 变成第 5 步的前提问题,而不是算作已验证。
        expect(step(STEP3), "没有 UNVERIFIABLE 这条出路").toMatch(/tag UNVERIFIABLE/);
        expect(step(STEP3), "没说清标了之后去哪 —— 不说的话会被当成正面证据")
            .toMatch(/become premise questions in Step 5/);
    });
});

describe("反证复核采用盲审与带上下文视角", () => {
    test("盲审 Claude 先跑，Codex 随后读取带上下文题面", () => {
        const output = step(STEP3);
        expect(output).toContain("Claude subagent (Agent tool, foreground)");
        expect(output).toContain("planning-voice-plan-falsification-blind-<unique>.md");
        expect(output).toContain("planning-voice-plan-falsification-contextual-<unique>.md");
        expect(output).toContain('run review high < "$CONTEXTUAL_PROMPT_FILE"');
    });

    test("共同基础证据不含作者结论，只有 Codex 上下文段接收它", () => {
        const output = step(STEP3);
        expect(output).toContain("Keep the plan author's conclusions out of that marked");
        expect(output).toContain("the plan author's current conclusions");
        expect(output).toContain("Do not include the blind reviewer's output in the contextual prompt");
        expect(output).toMatch(/authoring context MUST NOT grade its own evidence/);
    });
});

describe("第 4 步不许写计划文件（但 DEFER 的推迟记录例外）", () => {
    test("★ 禁令限定在计划文件上，不是无差别禁止", () => {
        // 原文是 "Do NOT write any file in this step" —— 与同一步 DEFER 那格的
        // "Record to ~/.parax/projects/<slug>/deferred.md" **直接打架**,
        // 而 :544 又写着 "DEFER writes deferred.md"。照禁令做就丢掉推迟记录,
        // 照 DEFER 做就违反禁令。禁令的本意是"plan.md 还没创建,别在这写它"。
        const s = step(STEP4);
        expect(s, "禁令还是无差别的,与 DEFER 写盘打架")
            .not.toMatch(/Do NOT write any file\s*in this step/);
        expect(s, "没禁掉在这一步写计划文件").toMatch(/Do NOT write plan\.md/);
    });

    test("★ 明说 DEFER 的 deferred.md 是这一步唯一会落盘的东西", () => {
        // 不明说的话,下一个人看到禁令与 DEFER 并存,只会把其中一句删掉。
        expect(step(STEP4), "没说清 deferred.md 是唯一例外")
            .toMatch(/The one file this step\s*does write is DEFER's `deferred\.md`, and only on that verdict/);
    });

    test("说清了计划文件还不存在", () => {
        expect(step(STEP4)).toMatch(/plan\.md does not exist yet/);
    });
});
