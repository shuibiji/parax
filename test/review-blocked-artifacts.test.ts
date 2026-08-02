/**
 * @fileoverview /review 判成 BLOCKED 时，两个产物的规则是**相反**的。
 *
 * ## 契约
 *
 * `/review` 跑完只落一样东西：`~/.parax/projects/<slug>/<branch>-reviews.jsonl` 里的一行。
 * **两个判决都要写这一行**，`status` 分别是 `clean` / `issues_found`；BLOCKED 时不写
 * 才是事故 —— `5853688 fix(review): log the jsonl row even on BLOCKED` 就是补它的。
 * 漏掉这行，下一轮跨轮去重没有基线，用户说过"不用管"的问题会重新冒出来。
 *
 * 那一行里的 `cases` 是场景验收：`/plan-case` 产出的 `### S<n>` 每块一条，记它做没做、
 * 测试断没断言。**写入端有两个** —— `/review` 第 4 步，以及 `/ship` 的合并前评审
 * （`skills/ship/sections/pre-merge-review.md`，带 `via:"ship"`）。读端取每种类型最近
 * 的那条，所以后写的会顶掉先写的：两边都必须带 `cases`，漏一个就是静默丢数据。
 *
 * 这份此前还守着一份 `review-<日期>.md` 报告文件。那个文件全库无人读，已经删掉，
 * 它独有的那张 `### Case Acceptance` 表搬成了上面的 `cases`。
 *
 * ## 现有守卫覆盖到哪
 *
 * `test/clearance-wiring.test.ts:60,111` 钉了这行台账的 status 取值。但**没有任何测试钉
 * "BLOCKED 时这行必须存在"**，也没有任何测试碰过 `cases`。
 *
 * （不要引 `test/review-ledger-schema.test.ts` 的 risk_accepted 那几条：它 `:129` 整个
 * describe 限定在 `forType("plan-eng-review")`，是 `/implement` 读的那个记录类型，
 * 与这里的 `type:"review"` 行无关。）
 *
 * ## 上游写的是另一套
 *
 * gstack 的 `/ship` 同样读台账判 CLEARED / NOT CLEARED（`ship/SKILL.md:939-954`），
 * 这块业务两边都有。差别只有一条：**它的 `/review` 根本不写报告文件** ——
 * 按功能搜确认，`review/SKILL.md:901,905` 只从项目目录**读**计划，从没往那里写过。
 * 没有那个文件，就没有"写不写"这个问题，所以它不需要这一段。
 *
 * ## 判据钉的是「有没有被加例外」，不是「句子在不在」
 *
 * 第一版全是 `toMatch(<某句话>)`。双声对抗各自跑真变异证明那样没用：在原句**后面
 * 补一句例外**（"unless the user explicitly asks to keep the report" /
 * "standalone 模式跳过"），规矩被反过来，11 条判据一条都没咬；而**纯改写措辞、
 * 契约没动**时反倒红 7 条，其中 4 条报的是没被碰过的那一半。
 *
 * 所以这一版：范围限定在该在的那一节里（不是整份文件搜），并逐条查**否定句后面
 * 跟没跟例外**、**"唯一不记录的情形"点的是不是早退**。措辞本身只保留最低限度的锚点，
 * 冠词这类无意义变体已放开（`(?:a|any|the)`）。
 *
 * **说清这类判据的上限**：静态检查认不出任意改写。把 "Still log the jsonl record"
 * 换成 "Always append the jsonl row"，契约没动而判据会红。真要做到改写也不误报，
 * 得靠 `test/cross-file-rule-consistency.test.ts` 那个语义判官 —— 这里不假装做到了。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/review/SKILL.md"), "utf8");

/** 取某一步的正文。取不到就抛 —— 步骤被改名时要当场知道，而不是去搜一段空文本。 */
function step(heading: string): string {
    const t = skill();
    const from = t.indexOf(heading);
    if (from < 0) { throw new Error(`找不到「${heading}」—— 步骤改名了,这份测试要重写`); }
    // 只认真正的步骤标题(`\n## Step `),不认任何 `\n## ` —— 步骤正文里可能嵌代码块或
    // 子标题,拿后者当界会提前截断,而判据只会报"那句话没了",指错方向。
    // **代价说明白**:最后一步后面没有下一个 `## Step `,所以它的"正文"一直延伸到文件末尾。
    // 对最后一步用 not.toMatch 之类的否定判据时要留意这一点。
    const end = t.indexOf("\n## Step ", from + heading.length);
    const body = end < 0 ? t.slice(from) : t.slice(from, end);
    if (body.trim().length < 200) { throw new Error(`「${heading}」正文太短(${body.length}),八成截错了`); }
    return body;
}

const STEP3 = "## Step 3 — Verdict Gate";
const STEP4 = "## Step 4 — Verdict + log";

/**
 * 第 4 步里 BLOCKED 那一分支：从 `**BLOCKED**` 到本节结束。
 *
 * **锚点故意只用 `**BLOCKED**`**，不含后面那句话 —— 第一版拿整句当锚点，
 * 于是"那句话还在不在"变成了取切片的前提：句子一改写，八条测试一起抛，
 * 而报出来的错却是"台账那条没了"。
 */
function blockedBranch(): string {
    const s = step(STEP4);
    // 认的是分支标记 `**BLOCKED**  →`,不是裸的 `**BLOCKED**` —— 后者第一次出现在
    // "Decide: **APPROVE** … or **BLOCKED** …" 那句里,截出来是整个第 4 步(实测
    // 3703/3795 字),于是"限定在 BLOCKED 分支内"这个说法完全没生效:把台账那条
    // 挪到分支外面,判据照样绿。
    const m = /\*\*BLOCKED\*\*\s*→/.exec(s);
    if (!m) { throw new Error("第 4 步里没有 `**BLOCKED** →` 分支标记"); }
    const body = s.slice(m.index);
    if (body.length > s.length * 0.8) {
        throw new Error(`BLOCKED 分支截出了第 4 步的 ${Math.round(body.length / s.length * 100)}% —— 八成截错了`);
    }
    return body;
}

/**
 * 某条规矩后面跟没跟例外。
 *
 * 两处此前是假的：
 *  - 关键词表漏了最自然的那种写法 —— "In standalone mode there is no plan to clear,
 *    **so skip it entirely**" 一个词都不匹配；
 *  - 只看它所在的那一句，而例外通常是**下一句**，压根不在被测字符串里。
 * 所以这里看的是"这条规矩之后的一小段"，词表也按真实写法补齐。
 */
function hasCarveOut(text: string): boolean {
    return /\b(unless|except|other than|but if|does not apply|skip it|skip logging|no need to)\b/i
        .test(text);
}

/** 取某片段所在句 + 其后一句。取不到就抛 —— 例外常写在下一句。 */
function ruleAndNext(text: string, needle: string): string {
    const i = text.indexOf(needle);
    if (i < 0) { throw new Error(`找不到片段「${needle}」`); }
    const start = Math.max(0, text.lastIndexOf("\n", i));
    const rest = text.slice(start);
    // 两句:句号后跟空白算一句。`e.g.` 这种缩写会误切,所以要求句号后是空白且下一个
    // 非空白字符是大写或反引号 —— 不完美,但比 `[^.]+` 在第一个点就停强得多。
    const m = /^[\s\S]*?[.:][\s\n]+[\s\S]*?(?:[.:][\s\n]|$)/.exec(rest);
    return m ? m[0] : rest.slice(0, 400);
}


describe("BLOCKED 时 jsonl 台账照样要写 —— 与上面方向相反", () => {
    test("BLOCKED 分支里明写仍要记录，且 status 是 issues_found", () => {
        const s = blockedBranch();
        expect(s, "「仍要写台账」这条没了 —— 跨轮去重会失去基线").toMatch(/Still log the jsonl record/);
        expect(s).toMatch(/status:"issues_found"/);
    });

    test("★ 那条肯定后面不许挂例外", () => {
        // 补一句 "in standalone mode there is no plan to clear, so skip it entirely"
        // 就把这半反掉了,而"句子还在"的判据全绿。
        const s = ruleAndNext(blockedBranch(), "Still log the jsonl record");
        expect(hasCarveOut(s), `台账那条被挂了例外: ${s.trim()}`).toBe(false);
    });

    test("写明了为什么 BLOCKED 也要记 —— 否则会被当成多余删掉", () => {
        expect(blockedBranch(), "没说清 BLOCKED 也要记的理由")
            .toMatch(/need this\s*round's data even though the verdict is BLOCKED/);
    });

    test("★ 点名的两个消费方都在「消费方」那句里，不是在别处蹭到的", () => {
        // 第一版查的是整段里有没有 `findings` 这个词 —— 而同一段前面
        // "Present only unresolved ASK findings:" 就满足了它,永远不会红。
        // 这里只取讲消费方的那一句。
        const s = ruleAndNext(blockedBranch(), "feed cross-review");
        expect(s, "没点名 checklists 在消费这行").toMatch(/`checklists`/);
        expect(s, "没点名 findings 在消费这行").toMatch(/`findings`/);
        expect(s, "没点名 cases —— 场景验收只活在这一行里").toMatch(/`cases`/);
        expect(s, "没说清用途是跨轮去重").toMatch(/dedup/);
    });

    test("★ 唯一不记录的情形必须是「早退」，不能是 BLOCKED", () => {
        // 第一版只查了 "The only case that logs nothing" 这个前缀 ——
        // 改成 `The only case that logs nothing: BLOCKED.` 照样过,而台账契约整个反了。
        const s = blockedBranch();
        // 读到**行尾**,不是读到第一个句号 —— 原文里有 `e.g.`,`[^.]+` 只捕获到
        // "…before a real audit (e",后面追加 ", or any BLOCKED verdict in standalone
        // mode." 完全看不见,而下面那条 not.toMatch(/BLOCKED/) 正是为拦它存在的。
        const m = /The only\s*case that logs nothing:\s*([^\n]*(?:\n(?!\n)[^\n]*)*)/.exec(s);
        expect(m?.[1], "「唯一不记录的情形」这条没了或形状变了").toBeDefined();
        expect(m![1]!, `不记录的情形被改成了: ${m![1]!.trim()}`).toMatch(/exited early/);
        expect(m![1]!, "把 BLOCKED 本身列成了不记录的情形 —— 台账契约被反掉").not.toMatch(/BLOCKED/);
    });
});

describe("两半各自表态，不许被合并", () => {
    test("台账写入命令两个判决共用同一条，只有 status 不同", () => {
        // 各写一条命令的话,两边会各自漂移。散文明说是 same command。
        expect(blockedBranch()).toMatch(/same command as APPROVE but `status:"issues_found"`/);
    });
});

describe("场景验收进了台账 —— 原来只活在那份没人读的报告里", () => {
    const STEP4BODY = (): string => step(STEP4);

    test("台账记录的字段清单里有 cases", () => {
        // 这块原来是报告里一张 `### Case Acceptance` 表。报告删掉了,验收不能跟着删 ——
        // 那等于 /plan-case 白写:计划列了 N 个场景,没有任何地方管它们做没做。
        expect(STEP4BODY(), "台账记录里没有 cases 字段").toMatch(/"cases":\[\.\.\.\]/);
    });

    test("cases 每条要同时记「做没做」和「测试断没断言」", () => {
        // 只记"做了"是不够的:做了但没测试,下次改坏了没人知道。原来那张表就是两列。
        const s = STEP4BODY();
        expect(s, "没给出 cases 每条的形状").toMatch(/"implemented":\s*true/);
        expect(s, "没记「测试有没有断言它」").toMatch(/"asserted":\s*true/);
        expect(s, "没说清 asserted 的判据是「弄坏了测试会不会红」")
            .toMatch(/fails when\s*that scenario's Then is broken/);
        // 判据不许限定「diff 里的测试」—— 基线上已有的测试守着也算数,
        // 否则清单 2.1 判过的场景在这里要记成 asserted:false,两处打架。
        expect(s, "asserted 被限定成只认 diff 里的测试,与清单 2.1 的判据不一致")
            .toMatch(/in this diff or already on the base branch/);
    });

    test("★ 有 case 文件时必须一条不落", () => {
        // 允许挑着记的话,漏掉的场景就是静默未验证 —— 与没有这块检查等价。
        expect(STEP4BODY(), "没要求逐条对应 case 文件里的 S<n>")
            .toMatch(/one entry per `### S<n>` block, no omissions/);
    });

    test("★ 「没有 case 文件」与「有 case 但全没过」必须能分辨", () => {
        // 两种情况都写成空数组的话,读的人无从分辨"这次没场景"和"场景全崩了"。
        const s = STEP4BODY();
        expect(s, "没说清没有 case 文件时该省掉这个字段").toMatch(/Omit the whole field/);
        // 原来写的是"空数组 = 有场景但全没过"—— 与"一条不落"自相矛盾:全没过也该是
        // N 条 false,空数组根本不可达。两个写法并存,两次跑会记出互不兼容的形状。
        expect(s, "没禁掉空数组 —— 它与「一条不落」自相矛盾").toMatch(/Never emit `\[\]`/);
        expect(s, "没给出「没做」那条长什么样,失败编码留给模型自己发挥")
            .toMatch(/"implemented":false,"asserted":false/);
    });

    test("写明了它与 /implement 覆盖表的关系 —— 否则会被当成重复删掉", () => {
        // 这里原来写的是"没有别处在管这件事"——**假的**:/implement 本来就产出逐场景
        // 覆盖表(skills/implement/SKILL.md:908,"Every scenario or logical unit MUST have
        // a row. Omit nothing.")。真正的差别是那张表只活在对话里,会话一结束就没了。
        // 写错了还拿测试钉住,等于把一句假话固化。
        const s = STEP4BODY();
        expect(s, "没提 /implement 已有的覆盖表").toMatch(/skills\/implement\/SKILL\.md:908/);
        expect(s, "没说清差别在「那张表不落盘」").toMatch(/lives in\s*the conversation/);
        expect(s, "没说清 cases 是落盘那一份").toMatch(/only record of it that\s*survives on disk/);
    });
});

describe("报告文件真的不写了", () => {
    test("第 4 步明说不写报告文件，且那句话后面不许挂例外", () => {
        // 只是把那段删掉的话,下一个人看不出是有意为之,很容易又加回来。
        // 而"unless explicitly requested"这种补丁能让报告悄悄回来 —— 所以连例外一起查。
        expect(step(STEP4), "没明说不写报告文件").toMatch(/writes \*\*no report file\*\*/);
        expect(hasCarveOut(ruleAndNext(step(STEP4), "no report file")),
            "「不写报告」后面被挂了例外").toBe(false);
    });

    test("全篇不再提任何报告文件名", () => {
        // 删得不干净的话,模型读到残留那句还是会去写。
        expect(skill(), "还有残留的报告文件名")
            .not.toMatch(/review-<YYYYMMDD|review-\{branch_safe\}|review-\*\.md/);
    });

    test("第 5 步收尾也不再提它", () => {
        expect(step("## Step 5 — Exit"), "第 5 步还在说那份报告")
            .not.toMatch(/\.md|human-readable report/);
    });
});

describe("台账有两个写入端，都得带 cases", () => {
    // /ship 的合并前评审也写 `type:"review"` 行(带 `via:"ship"`),而读端取的是
    // **每种类型最近的那条**(skills/ship/SKILL.md:656)。所以 /ship 跑完它那行就成了
    // 当前评审记录 —— 它不带 cases 的话,/review 刚记下的场景验收被静默顶掉。
    // 第一版只改了 /review 一个写入端,这个洞是双声对抗查出来的。
    const shipSection = (): string =>
        readFileSync(join(REPO, "skills/ship/sections/pre-merge-review.md"), "utf8");

    test("/ship 的写入命令里带 cases", () => {
        expect(shipSection(), "/ship 那行不带 cases —— 它会顶掉 /review 记的场景验收")
            .toMatch(/"cases":CASES_JSON/);
    });

    test("/ship 侧写明了为什么不能省", () => {
        // 不写理由的话,"ship 又不是 /review,记这个干嘛"看起来很合理。
        const s = shipSection();
        expect(s, "没说清这行会顶掉前一条").toMatch(/most recent record per type/);
        expect(s, "没说清省掉的后果").toMatch(/silently discards the\s*scenario acceptance data/);
    });

    test("两个写入端的 cases 形状说的是同一套", () => {
        // 各写各的会漂移 —— ship 侧明确指回 /review 第 4 步同一套规则。
        expect(shipSection(), "ship 侧没指回 /review 的同一套规则")
            .toMatch(/same shape and same rules as `\/review` Step 4/);
    });
});
