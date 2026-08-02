/**
 * @fileoverview /bdd 的「机器形状」契约 —— 此前零专属测试。
 *
 * ## 这份契约撑着下游三样东西
 *
 * `skills/bdd/SKILL.md` 的 `## Format contract (our machine shape — do not change)` 规定
 * 用例文件长什么样。它不是风格建议：
 *
 *   `/plan-case`  照它产出 `{branch_safe}-plan-case.md`
 *   `/implement`  照它逐条建、并产出逐场景覆盖表
 *   `/review`     台账 `cases` 字段的 `id` 直接引里面的 `S<n>`（见 skills/review/SKILL.md 第 4 步）
 *
 * 形状散掉，上面三样一起散 —— 而且不会报错，只会各按各的理解走。
 *
 * ## 现状：没有专属测试，且既有那条 E2E 判据太松
 *
 * 此前碰 `/bdd` 的测试有四份，但**没有一份查这份契约本身**（按路径搜只找得到前两份，
 * 后两份按键名引它 —— 又一次"按机制搜不按措辞搜"）：
 *
 *   `test/skill-check-freshness.test.ts`    产物与模板是否同步
 *   `test/skill-e2e-main-workflows.test.ts` 提示词里让代理读它，并检查产出（判据太松，见下）
 *   `test/parity-baseline.test.ts:73`       `bdd: ["Given", "When", "Then"]` —— 三个词在不在，
 *                                            外加一条字节数下限
 *   `test/build-idempotency.test.ts:80`     把 `skills/bdd` 拷出去重建，验幂等
 *
 * 契约里 `FLAT sequence` / `no validator exists` / `Cross-Model Perspective` 三条
 * 在 `test/*.test.ts` 里**零命中**。
 *
 * 那条真产出用例文件的付费用例只查两件事（`:172-173`）：
 *
 *   /### S\d+/                      —— 有编号块
 *   /Given[\s\S]*When[\s\S]*Then/   —— **整篇**匹配
 *
 * 第二条是整篇的。实测确认它放行两种明显违约的文件：
 *
 *   三个场景各只有一个关键词（S1 只有 Given、S2 只有 When、S3 只有 Then）→ 过
 *   用 `## Group A` 分组（契约明写 no `##` grouping）              → 过
 *
 * 所以这一轮做两件事：把契约逐条钉住，并给那条 E2E 换上真校验器
 * （`test/helpers/bdd-case-shape.ts`）。
 *
 * ## gstack 没有这个技能
 *
 * `~/.cache/parax-gstack-ref/bdd` 不存在。它的 `/spec` 里 `scenario` 一次都不出现
 * （更早查过）。所以这份不是对齐上游。
 *
 * ## 「没有校验器」那句是实话，不是缺陷
 *
 * 契约自己写着 "Structure check (LLM-read, not script-enforced — no validator exists)"。
 * 产品侧确实没有 —— 用例是散文 Gherkin，没有运行器，那是有意的。
 * 这里加的校验器在**测试侧**，用来验产物，不改变产品行为。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/bdd/SKILL.md"), "utf8");

/** 取格式契约那一节。到下一个不在围栏里的 `## ` 为止。 */
function contract(): string {
    const t = skill();
    const head = "## Format contract (our machine shape — do not change)";
    const m = new RegExp(`^${head.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m").exec(t);
    if (!m) { throw new Error("找不到整行相等的格式契约标题 —— 它可能被改名或降级了"); }
    const from = m.index;
    let fence: {char: string; len: number} | null = null;
    let i = from + head.length;
    while (i < t.length) {
        const nl = t.indexOf("\n", i);
        const line = t.slice(i, nl < 0 ? t.length : nl);
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (f) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) { fence = {char, len}; }
            else if (char === fence.char && len >= fence.len && f[2]!.trim() === "") { fence = null; }
        } else if (fence === null && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
            return t.slice(from, i - 1);
        }
        if (nl < 0) { break; }
        i = nl + 1;
    }
    return t.slice(from);
}

describe("契约里那几条规矩还在", () => {
    test("★ 扁平序列，不许用 `##` 分组", () => {
        // 分组之后 `/review` 的 `cases` 逐条对不上,而没有任何东西会报错。
        const s = contract();
        expect(s, "「扁平序列」这条没了")
            .toMatch(/The\s*file is a FLAT sequence of `### S<n>` scenario blocks — no `##` grouping/);
    });

    test("★ 允许的尾部小节只有一个，且明写它不是场景组", () => {
        // 不写清"它不是场景组"的话,下一个人会觉得既然能有一个 `##`,再加一个也无妨。
        const s = contract();
        expect(s, "那个允许的尾部小节没了")
            .toMatch(/One trailing `## Cross-Model Perspective` section may follow the scenarios/);
        expect(s, "没说清它是记录不是场景组")
            .toMatch(/it is a record, not a scenario group/);
    });

    test("★ 每块三段齐全且严格顺序", () => {
        expect(contract(), "Given/When/Then 的严格顺序这条没了")
            .toMatch(/containing `Given` \/ `When` \/ `Then` in strict order/);
    });

    test("用例文件本身就是验收标准 —— 不指向别处", () => {
        // 指向"另一份编号清单"的话,验收标准就有两份,而两份一定会漂移。
        expect(contract(), "「用例文件本身即验收标准」这条没了")
            .toMatch(/The case file IS the\s*acceptance standard — there is no separate numbered criteria list/);
    });

    test("★ `S<n>:` 是约定不是强制 —— 这句要留着", () => {
        // 不写清的话,下游会去卡编号格式,把一份内容合格的用例判成不合格。
        // 这也是本轮那个校验器**不查编号**的依据。
        const s = contract();
        expect(s, "没说清 S<n> 只是约定")
            .toMatch(/the structure check below accepts\s*any `### ` heading followed by Given\/When\/Then/);
        expect(s, "「任何 ### 标题都算」那句没了(注意产物里反引号可能转义)")
            .toMatch(/any \\?`### \\?` heading counts/);
        // 产物里这几个反引号是**转义的**(`\\``) —— 散文源里带反斜杠,生成时原样保留。
        // 写成裸反引号会匹配不上,而错误信息只会说"这句没了",指错方向。
        expect(s, "没重申编号不强制").toMatch(/the \\?`S<n>:\\?` form is a convention, not enforced/);
    });

    test("★ 「结构检查不查分组」不许被读成「允许分组」", () => {
        // 原文曾是 "`##` groups are not enforced." —— 与上面 "no `##` grouping" 直接矛盾:
        // 一句禁止、一句读起来像许可。/plan-case 完全可以照后者产出分组,
        // 而本轮新加的校验器会把它判成不合格,于是一次真代理跑会硬失败在一份
        // 按契约另一半写出来的文件上。已改成说清"这道检查不看分组,但禁令仍然成立"。
        const s = contract();
        expect(s, "又冒出「分组不强制」这种读起来像许可的说法")
            .not.toMatch(/groups are not enforced/);
        expect(s, "没说清「这道检查不看分组」与「禁令仍成立」是两回事")
            .toMatch(/That check does not look at grouping — but the FLAT rule above still stands/);
        expect(s, "没重申分组是被禁止的").toMatch(/grouping is forbidden, it is simply not what this particular check verifies/);
    });

    test("★ 覆盖面那四类都点了名", () => {
        // 只钉"这是自查目标"的话,把 failure 与 invalid-input 两类删掉照样绿 ——
        // 而那两类正是验收用例最该覆盖、也最容易被省掉的。
        const s = contract();
        for (const k of ["happy-path", "boundary", "failure", "invalid-input"]) {
            expect(s, `覆盖面少了这一类: ${k}`).toContain(k);
        }
    });

    test("★ 诚实交代产品侧没有校验器", () => {
        // 这句是实话,不是缺陷:用例是散文 Gherkin,没有运行器。删掉它的话,
        // 下一个人会以为有个校验器在兜底,于是把形状检查省掉。
        expect(contract(), "「没有校验器」这句实话被删了")
            .toMatch(/Structure check \(LLM-read, not script-enforced — no validator exists\)/);
    });

    test("覆盖面是自查目标，不是强制的 `##` 标题", () => {
        // 写成强制标题的话,与"扁平序列"直接打架。
        expect(contract(), "覆盖面被写成了强制标题")
            .toMatch(/that spread is a coverage\s*goal you self-check .*, not a set of mandatory `##` headings/);
    });
});

describe("校验器：契约里每一条都真能查出来", () => {
    const ok = [
        "### S1: 正常\nGiven a user\nWhen they click\nThen it works\n",
        "### S1: 一个\nGiven a\nWhen b\nThen c\n\n### S2: 两个\nGiven d\nWhen e\nThen f\n",
        // 允许的那个尾部小节
        "### S1: x\nGiven a\nWhen b\nThen c\n\n## Cross-Model Perspective\n\n- 某个问题\n",
        // 编号形式不强制 —— 任何 `### ` 标题都算
        "### 用户登录失败\nGiven a\nWhen b\nThen c\n",
        // 加粗写法也认
        "### S1: x\n**Given** a\n**When** b\n**Then** c\n",
    ];
    for (const [i, t] of ok.entries()) {
        test(`合格的第 ${i + 1} 种不该被误报`, () => {
            expect(checkCaseShape(t), `误报:\n${JSON.stringify(checkCaseShape(t), null, 2)}`).toEqual([]);
        });
    }

    test("★ 三个场景各只有一个关键词 —— 现有 E2E 判据放行，这里必须逮住", () => {
        // 这正是整篇匹配 /Given[\s\S]*When[\s\S]*Then/ 的漏洞:全文里三个词
        // 依次出现过就算数,而没有任何一块是完整的。
        const bad = "### S1: 只有 Given\nGiven a user\n\n### S2: 只有 When\nWhen they click\n\n### S3: 只有 Then\nThen it works\n";
        expect(/Given[\s\S]*When[\s\S]*Then/.test(bad), "前提:旧判据确实放行它").toBe(true);
        const p = checkCaseShape(bad);
        expect(p.length, "没逮住「每块都不完整」").toBe(3);
        expect(p.every((x) => x.problem.startsWith("缺少")), "问题类型报错了").toBe(true);
    });

    test("★ 用 `##` 分组 —— 现有 E2E 判据放行，这里必须逮住", () => {
        const grouped = "## Group A\n### S1: x\nGiven a\nWhen b\nThen c\n";
        expect(/### S\d+/.test(grouped) && /Given[\s\S]*When[\s\S]*Then/.test(grouped),
            "前提:旧判据确实放行它").toBe(true);
        const p = checkCaseShape(grouped);
        expect(p.some((x) => x.problem.includes("`##` 分组")), "没逮住 `##` 分组").toBe(true);
    });

    test("块内顺序颠倒要逮住", () => {
        const p = checkCaseShape("### S1: x\nThen c\nGiven a\nWhen b\n");
        expect(p.some((x) => x.problem.includes("顺序不对")), "没逮住顺序颠倒").toBe(true);
    });

    test("一个块都没有要逮住", () => {
        expect(checkCaseShape("# 标题\n\n一些散文。\n").some((x) => x.problem.includes("一个 `### ` 场景块都没有")))
            .toBe(true);
    });

    test("★ 代码围栏里的标题不算数", () => {
        // 用例里贴一段示例代码,里面的 `## `/`### ` 不该被当成真结构。
        const withFence = "### S1: x\nGiven a\nWhen b\nThen c\n\n```markdown\n## Group\n### S9: 示例\n```\n";
        expect(checkCaseShape(withFence), "把围栏里的标题当真了").toEqual([]);
    });

    test("★ 文档字符串里的标题不算数（`/bdd:91` 明确允许 \"\"\" … \"\"\"）", () => {
        // 不认文档字符串的话,一段合法的多行载荷里只要有 `### 标题` 就成了假场景 ——
        // 而假场景没有 Given/When/Then,合格的用例文件被判成不合格。
        const withDoc = '### S1: 发一封信\nGiven a template:\n"""\n### Heading in the payload\nDear user,\n"""\nWhen it renders\nThen the heading survives\n';
        expect(checkCaseShape(withDoc), "把文档字符串里的标题当真了").toEqual([]);
    });

    test("★ 场景里贴的示例不算它自己的步骤", () => {
        // 围栏或文档字符串里的 Given/When/Then 被当成本场景的步骤时,
        // 一条没有真步骤的场景会蒙混过关。
        const fakeSteps = '### S1: 没有真步骤\n说明一下:\n```gherkin\nGiven a\nWhen b\nThen c\n```\n';
        const p = checkCaseShape(fakeSteps);
        expect(p.some((x) => x.problem.startsWith("缺少")), "示例里的步骤被当成了真步骤").toBe(true);
    });

    test("★ When 之后又回到 Given 要逮住", () => {
        // 只看每个词第一次出现的话,`Given / When / Given / Then` 判成合格 ——
        // 而它在 When 之后重新进入前置条件,那不是一条可执行的场景。
        const reenter = "### S1: x\nGiven a\nWhen b\nGiven c\nThen d\n";
        const p = checkCaseShape(reenter);
        expect(p.some((x) => x.problem.includes("顺序不对")), "阶段重入没被逮住").toBe(true);
    });

    test("★ 尾部小节夹在场景中间要逮住", () => {
        // 只按标题文字放行的话,把它塞在 S1 与 S2 之间也通过 ——
        // 而契约说的是"在所有场景之后"。
        const midway = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Cross-Model Perspective\n\n- a\n\n### S2: y\nGiven d\nWhen e\nThen f\n";
        const p = checkCaseShape(midway);
        expect(p.some((x) => x.problem.includes("夹在场景中间")), "夹在中间的尾部小节没被逮住").toBe(true);
    });

    test("★ 两个尾部小节要逮住", () => {
        const twice = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Cross-Model Perspective\n\n- a\n\n## Cross-Model Perspective\n\n- b\n";
        const p = checkCaseShape(twice);
        expect(p.some((x) => x.problem.includes("只允许一个")), "重复的尾部小节没被逮住").toBe(true);
    });

    test("★ 不完整的场景不许被尾部小节里的 Then 补齐", () => {
        // 尾部小节不终结场景块的话,那段记录里一行以 Then 开头就把上一条场景"补全"了。
        const rescued = "### S1: 只有 Given/When\nGiven a\nWhen b\n\n## Cross-Model Perspective\n\nThen 这行只是记录里的一句话\n";
        const p = checkCaseShape(rescued);
        expect(p.some((x) => x.problem.startsWith("缺少")), "不完整的场景被尾部小节补齐了").toBe(true);
    });

    test("★ 多出第二个尾部小节要逮住", () => {
        // 契约只允许一个 `## Cross-Model Perspective`。
        const two = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Cross-Model Perspective\n\n- a\n\n## Notes\n\n- b\n";
        expect(checkCaseShape(two).some((x) => x.problem.includes("`##` 分组")), "多出的尾部小节没被逮住").toBe(true);
    });
});
