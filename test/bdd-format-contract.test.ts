/**
 * @fileoverview /bdd machine-shape contract shared by /plan-case, /implement, and /review.
 *
 * Tier: gate · Cost: free · Method: static prose guards plus synthetic inputs through the production validator.
 *
 * Static assertions pin the literal format contract. Behavioral cases feed valid and invalid Markdown
 * into `lib/bdd-case-shape.ts`, including fenced examples and triple-quoted docstrings. The paid
 * main-workflow test imports the same function through `test/helpers/bdd-case-shape.ts`, so it cannot
 * silently use a test-only validator that differs from production.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";

const REPO = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(REPO, "skills/bdd/SKILL.md"), "utf8");
const planCaseSkill = (): string =>
    readFileSync(join(REPO, "skills/plan-case/SKILL.md"), "utf8");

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

    test("★ `S<n>:` is a convention, not a validator requirement", () => {
        const s = contract();
        expect(s, "production validator no longer accepts arbitrary ### headings")
            .toMatch(/validator accepts any `### ` heading/);
        expect(s, "the numbering convention became an enforced requirement")
            .toMatch(/`S<n>:`\s*form is a convention, not enforced/i);
    });

    test("★ machine validation rejects grouping without replacing semantic review", () => {
        const s = contract();
        expect(s, "grouping prohibition disappeared")
            .toMatch(/grouping remains forbidden/);
        expect(s, "machine validator is not wired into the contract")
            .toContain("parax-case-validate.ts");
        expect(s, "machine validation is claiming to judge semantic quality")
            .toMatch(/Semantic quality remains LLM-judged/);
    });

    test("★ 覆盖面那四类都点了名", () => {
        // 只钉"这是自查目标"的话,把 failure 与 invalid-input 两类删掉照样绿 ——
        // 而那两类正是验收用例最该覆盖、也最容易被省掉的。
        const s = contract();
        for (const k of ["happy-path", "boundary", "failure", "invalid-input"]) {
            expect(s, `覆盖面少了这一类: ${k}`).toContain(k);
        }
    });

    test("★ contract names the production validator and its semantic boundary", () => {
        const s = contract();
        expect(s).toContain("bun ${PARAX_ROOT}/bin/parax-case-validate.ts <plan-case.md>");
        expect(s).toContain("Semantic quality remains LLM-judged");
        expect(s).not.toContain("no validator exists");
    });

    test("覆盖面是自查目标，不是强制的 `##` 标题", () => {
        // 写成强制标题的话,与"扁平序列"直接打架。
        expect(contract(), "覆盖面被写成了强制标题")
            .toMatch(/that spread is a coverage\s*goal you self-check .*, not a set of mandatory `##` headings/);
    });

    test("★ 实现约束留在计划中，由代码评审核对", () => {
        expect(skill(), "BDD 没有排除文件范围和工作流步骤")
            .toMatch(/Implementation-only constraints[\s\S]*are not BDD scenarios/);
        expect(planCaseSkill(), "plan-case 仍会把实现约束变成场景")
            .toMatch(/Implementation-only constraints[\s\S]*remain plan requirements[\s\S]*code review[\s\S]*do not turn them\s+into BDD scenarios/i);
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
        // 一个场景可陈述多个同阶段的可观察结果
        "### S1: x\nGiven a\nWhen b\nThen c\nThen d\n",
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
