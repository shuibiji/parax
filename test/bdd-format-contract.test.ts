/**
 * @fileoverview 验证 BDD 场景格式的散文合同和生产解析器
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";

const REPO = join(import.meta.dir, "..");

/**
 * 读取 BDD Skill 文档
 * @returns Skill 正文
 */
const skill = (): string => readFileSync(join(REPO, "skills/bdd/SKILL.md"), "utf8");

/**
 * 读取 Plan Case Skill 文档
 * @returns Skill 正文
 */
const planCaseSkill = (): string =>
    readFileSync(join(REPO, "skills/plan-case-review/SKILL.md"), "utf8");

/**
 * 提取 BDD 格式合同章节
 * @returns 完整合同章节
 */
function contract(): string {
    const text = skill();
    const heading = "## Format contract (our machine shape — do not change)";
    const match = new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\—]/g, "\\$&")}$`, "m")
        .exec(text);
    if (!match) {
        throw new Error("Exact format-contract heading not found; it may have been renamed or weakened");
    }
    const from = match.index;
    let fence: {char: string; len: number} | null = null;
    let index = from + heading.length;
    while (index < text.length) {
        const newline = text.indexOf("\n", index);
        const line = text.slice(index, newline < 0 ? text.length : newline);
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker) {
            const char = marker[1]![0]!;
            const len = marker[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len && marker[2]!.trim() === "") {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
            return text.slice(from, index - 1);
        }
        if (newline < 0) {
            break;
        }
        index = newline + 1;
    }
    return text.slice(from);
}

describe("BDD format contract", () => {
    test("requires a flat sequence without `##` grouping", () => {
        // 分组之后 `/review` 的 `cases` 逐条对不上,而没有任何东西会报错。
        const s = contract();
        expect(s, "flat-sequence rule is missing")
            .toMatch(/CASE body is a FLAT sequence of `### S<n>: <title>` scenario blocks with no `##` grouping/);
    });

    test("forbids review or evidence subsections inside CASE", () => {
        const s = contract();
        expect(s).toMatch(/no `##` grouping\s+or review-record subsection/);
        expect(s).not.toContain("One trailing `## Independent Review Evidence`");
        expect(planCaseSkill()).toMatch(/Do not write an\s+`Independent Review Evidence` section into the CASE/i);
    });

    test("requires exactly one Given, When, and Then stage in strict order", () => {
        expect(contract(), "strict Given/When/Then cardinality rule is missing")
            .toMatch(/exactly one Given\/When\/Then phase in strict order/);
    });

    test("keeps the plan primary and CASE supplementary for development", () => {
        const s = contract();
        expect(s).toMatch(/plan remains the\s+primary requirement/);
        expect(s).toMatch(/additional development\s+obligations/);
        expect(s).not.toContain("CASE is the acceptance standard");
    });

    test("requires canonical contiguous scenario identities", () => {
        const s = contract();
        expect(s, "canonical scenario heading rule is missing")
            .toMatch(/requires `### S<n>: <title>`/);
        expect(s, "contiguous scenario identity rule is missing")
            .toMatch(/contiguous from\s*`S1`/);
        expect(s).not.toContain("accepts any `### ` heading");
        expect(s).not.toContain("convention, not enforced");
    });

    test("★ machine validation rejects grouping without replacing semantic review", () => {
        const s = contract();
        expect(s, "grouping prohibition disappeared")
            .toMatch(/and no `##` grouping/);
        expect(s, "machine validator is not wired into the contract")
            .toContain("parax-case-validate.ts");
        expect(s, "machine validation is claiming to judge semantic quality")
            .toMatch(/Semantic quality\s+remains LLM-judged/);
    });

    test("names all four coverage categories", () => {
        /*
         * 只钉“这是自查目标”的话，删除 failure 与 invalid-input 两类也会通过
         * 而这两类正是验收用例最该覆盖、也最容易被省掉的
         */
        const s = contract();
        for (const k of ["happy-path", "boundary", "failure", "invalid-input"]) {
            expect(s, `coverage category is missing: ${k}`).toContain(k);
        }
    });

    test("★ contract names the production validator and its semantic boundary", () => {
        const s = contract();
        expect(s).toContain("bun ${PARAX_ROOT}/bin/parax-case-validate.ts <plan-or-case-body.md>");
        expect(s).toMatch(/Semantic quality\s+remains LLM-judged/);
        expect(s).not.toContain("no validator exists");
    });

    test("keeps coverage categories as self-check goals rather than mandatory headings", () => {
        // 写成强制标题的话,与"扁平序列"直接打架。
        expect(contract(), "coverage categories became mandatory headings")
            .toMatch(/that spread is a coverage goal checked by \/plan-case-review, not mandatory group headings/);
    });

    test("keeps implementation constraints in the plan for code review", () => {
        expect(skill(), "BDD does not exclude file-scope and workflow constraints")
            .toMatch(/Implementation-only constraints[\s\S]*are not BDD scenarios/);
        expect(planCaseSkill(), "plan-case-review still turns implementation constraints into scenarios")
            .toMatch(/Implementation-only constraints[\s\S]*remain plan requirements[\s\S]*code review[\s\S]*do not turn them\s+into BDD scenarios/i);
    });
});

describe("production case-shape validator", () => {
    const ok = [
        "### S1: 正常\nGiven a user\nWhen they click\nThen it works\n",
        "### S1: 一个\nGiven a\nWhen b\nThen c\n\n### S2: 两个\nGiven d\nWhen e\nThen f\n",
        // 加粗写法也认
        "### S1: x\n**Given** a\n**When** b\n**Then** c\n",
    ];
    for (const [i, t] of ok.entries()) {
        test(`accepts valid form ${i + 1}`, () => {
            expect(checkCaseShape(t), `false positive:\n${JSON.stringify(checkCaseShape(t), null, 2)}`).toEqual([]);
        });
    }

    test("rejects noncanonical identities, gaps, and repeated phases", () => {
        const invalid = [
            "### 用户登录失败\nGiven a\nWhen b\nThen c\n",
            "### S1: x\nGiven a\nWhen b\nThen c\n\n### S3: y\nGiven d\nWhen e\nThen f\n",
            "### S1: x\nGiven a\nGiven b\nWhen c\nThen d\n",
            "### S1: x\nGiven a\nWhen b\nWhen c\nThen d\n",
            "### S1: x\nGiven a\nWhen b\nThen c\nThen d\n",
        ];
        for (const body of invalid) {
            expect(checkCaseShape(body), body).not.toEqual([]);
        }
    });

    test("rejects split Given, When, and Then keywords across incomplete scenarios", () => {
        /*
         * 整篇匹配 /Given[\s\S]*When[\s\S]*Then/ 只会验证三个词依次出现，
         * 即使没有任何一个完整场景也会通过
         */
        const bad = "### S1: 只有 Given\nGiven a user\n\n### S2: 只有 When\nWhen they click\n\n### S3: 只有 Then\nThen it works\n";
        expect(/Given[\s\S]*When[\s\S]*Then/.test(bad), "precondition: the former whole-file check accepts this input").toBe(true);
        const p = checkCaseShape(bad);
        expect(p.length, "incomplete blocks were not all detected").toBe(3);
        expect(p.every((x) => x.problem.startsWith("Missing")), "wrong violation type").toBe(true);
    });

    test("rejects `##` grouping that the former E2E predicate accepted", () => {
        const grouped = "## Group A\n### S1: x\nGiven a\nWhen b\nThen c\n";
        expect(/### S\d+/.test(grouped) && /Given[\s\S]*When[\s\S]*Then/.test(grouped),
            "precondition: the former whole-file check accepts this input").toBe(true);
        const p = checkCaseShape(grouped);
        expect(p.some((x) => x.problem.includes("Unexpected `##` group")), "`##` grouping was not detected").toBe(true);
    });

    test("rejects out-of-order stages within a block", () => {
        const p = checkCaseShape("### S1: x\nThen c\nGiven a\nWhen b\n");
        expect(p.some((x) => x.problem.includes("out of order")), "out-of-order stages were not detected").toBe(true);
    });

    test("rejects files without scenario blocks", () => {
        expect(checkCaseShape("# 标题\n\n一些散文。\n").some((x) => x.problem.includes("No `### S<n>:` scenario blocks found")))
            .toBe(true);
    });

    test("ignores headings inside Markdown fences", () => {
        // 用例里贴一段示例代码,里面的 `## `/`### ` 不该被当成真结构。
        const withFence = "### S1: x\nGiven a\nWhen b\nThen c\n\n```markdown\n## Group\n### S9: 示例\n```\n";
        expect(checkCaseShape(withFence), "fenced heading was parsed as structure").toEqual([]);
    });

    test("ignores headings inside supported Gherkin doc strings", () => {
        /*
         * 不识别文档字符串时，合法多行载荷里的 `### 标题` 会被当成假场景
         * 假场景没有 Given/When/Then，最终会错误拒绝合格用例文件
         */
        const withDoc = '### S1: 发一封信\nGiven a template:\n"""\n### Heading in the payload\nDear user,\n"""\nWhen it renders\nThen the heading survives\n';
        expect(checkCaseShape(withDoc), "doc-string heading was parsed as structure").toEqual([]);
    });

    test("ignores example steps inside inert regions", () => {
        /*
         * 围栏或文档字符串里的 Given/When/Then 不能算作当前场景的步骤
         * 否则没有真实步骤的场景也会蒙混过关
         */
        const fakeSteps = '### S1: 没有真步骤\n说明一下:\n```gherkin\nGiven a\nWhen b\nThen c\n```\n';
        const p = checkCaseShape(fakeSteps);
        expect(p.some((x) => x.problem.startsWith("Missing")), "example steps were parsed as real steps").toBe(true);
    });

    test("rejects a Given stage after When", () => {
        /*
         * 只看每个词第一次出现会把 Given / When / Given / Then 判成合格
         * 但在 When 之后重新进入前置条件不是可执行场景
         */
        const reenter = "### S1: x\nGiven a\nWhen b\nGiven c\nThen d\n";
        const p = checkCaseShape(reenter);
        expect(p.some((x) => x.problem.includes("out of order")), "stage re-entry was not detected").toBe(true);
    });

    test("rejects a Independent Review Evidence subsection between scenarios", () => {
        const midway = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Independent Review Evidence\n\n- a\n\n### S2: y\nGiven d\nWhen e\nThen f\n";
        const p = checkCaseShape(midway);
        expect(p.some((x) => x.problem.includes("Unexpected `##` group"))).toBe(true);
    });

    test("rejects a trailing Independent Review Evidence subsection", () => {
        const trailing = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Independent Review Evidence\n\n- b\n";
        const p = checkCaseShape(trailing);
        expect(p.some((x) => x.problem.includes("Unexpected `##` group"))).toBe(true);
    });

    test("does not let trailing records complete an incomplete scenario", () => {
        // 尾部小节不终结场景块的话,那段记录里一行以 Then 开头就把上一条场景"补全"了。
        const rescued = "### S1: 只有 Given/When\nGiven a\nWhen b\n\n## Independent Review Evidence\n\nThen 这行只是记录里的一句话\n";
        const p = checkCaseShape(rescued);
        expect(p.some((x) => x.problem.startsWith("Missing")), "trailing record completed an incomplete scenario").toBe(true);
    });

    test("rejects an extra second-level section after the scenarios", () => {
        // 平铺 CASE 正文中不允许出现这两类二级小节。
        const two = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Independent Review Evidence\n\n- a\n\n## Notes\n\n- b\n";
        expect(checkCaseShape(two).some((x) => x.problem.includes("Unexpected `##` group")), "extra second-level section was not detected").toBe(true);
    });
});
