// * @fileoverview 验证计划章节的生产与消费接线
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

function products(): string[] {
    return [
        ...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT}),
    ].sort();
}

const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
// 折叠空白后再比 —— 散文会在任意位置换行，节名常被劈成两截。
const flat = (rel: string): string => read(rel).replace(/\s+/g, " ");

// 已宣布不再写入的节：谁都不许说它会被写、或说自己在读。
const RETIRED = ["Implementation Contract"];

// 那条退役声明本身在这里，它当然要提这个名字。
const DECLARATION = "skills/plan-eng-review/sections/review-sections.md";

describe("retired sections are referenced only by their retirement declaration", () => {
    for (const name of RETIRED) {
        test(`${name} 只出现在退役声明里`, () => {
            const offenders = products()
                .filter((rel) => rel !== DECLARATION && flat(rel).includes(name));
            expect(
                offenders.join(", "),
                `这些地方还在提已退役的 ## ${name} —— 它已改成 delete only、不再写入。` +
                    `prose claims that a permanently absent section exists`,
            ).toBe("");
        });

        test(`${name} 的退役声明还在，措辞没被抹掉`, () => {
            // 声明没了的话，上面那条就成了空转——没人提它，测试照绿，而"为什么不许提"
            // 这个理由也一起消失了。
            expect(flat(DECLARATION)).toMatch(
                new RegExp(`${name}\`? — delete only\\. This section is no longer written`),
            );
        });
    }
});

describe("every section declared by a consumer is produced", () => {
    // plan 模板里的节（`plan/sections/plan-writing.md` 那张表）。
    const PLAN_WRITES = [
        "Problem Statement", "Motivation", "Constraints", "Narrowest Wedge",
        "Non-goals", "Premises", "Recommended Approach", "Risks & Drawbacks",
        "Dependencies", "Open Questions",
    ];
    // plan-eng-review 追加的技术节。
    const ENG_APPENDS = ["Failure Modes", "Implementation Tasks"];

    test("the plan table lists every section it writes", () => {
        const table = flat("skills/plan/sections/plan-writing.md");
        for (const s of PLAN_WRITES) {
            expect(table, `plan 的节表里少了 ${s}`).toContain(s);
        }
    });

    test("the appended-section table lists only the two active sections", () => {
        const text = read("skills/plan/sections/plan-writing.md");
        const from = text.indexOf("Review-appended sections");
        expect(from, "the appended-section table is missing").toBeGreaterThan(-1);
        const table = text.slice(from, text.indexOf("####", from + 10));
        for (const s of ENG_APPENDS) {
            expect(table, `追加节表里少了 ${s}`).toContain(s);
        }
        expect(table).not.toContain("Implementation Contract");
    });

    test("implement reads four plan sections and two engineering-review sections", () => {
        // 判据必须锚在**阅读清单那一段**内。整份文件里 `## Narrowest Wedge` 出现三次
        // (清单、消费说明、文件收集),拿整份文件做 toContain,从清单里删掉它照样绿 ——
        // 这与 -1 < 任何正数 是同一类病:断言太松,漏掉部分撤回。
        const text = read("skills/implement/SKILL.md");
        const from = text.indexOf("**plan.md** (pipeline mode, read-only)");
        expect(from, "the plan.md reading checklist is missing").toBeGreaterThan(-1);
        const list = text.slice(from, text.indexOf("2. **Review readiness", from));
        expect(list.length, "the reading checklist slice is empty").toBeGreaterThan(80);

        const fromPlan = ["Narrowest Wedge", "Constraints", "Recommended Approach", "Risks & Drawbacks"];
        for (const s of fromPlan) {
            expect(list, `implement 的阅读清单里不再有 ${s}`).toContain(`## ${s}`);
            expect(PLAN_WRITES, `${s} 不在 plan 的写入清单里`).toContain(s);
        }
        // 两节技术节在别处消费(Step 1.2 的评审实质),不在这份清单里 —— 各自锚各自的段。
        const engFrom = text.indexOf("**Read reviewed substance from the plan body**");
        expect(engFrom, "the substantive review-consumption section is missing").toBeGreaterThan(-1);
        const engSpan = text.slice(engFrom, text.indexOf("3. **Embedded CASE**", engFrom));
        for (const s of ENG_APPENDS) {
            expect(engSpan, `implement 不再消费 ${s}`).toContain(`## ${s}`);
        }
    });

    test("plan-case technical reads match engineering-review outputs", () => {
        const text = read("skills/plan-case/SKILL.md");
        for (const s of ENG_APPENDS) {
            expect(text, `plan-case 不再读 ${s}`).toContain(`## ${s}`);
        }
    });
});

describe("the plan's two negative declarations remain valid", () => {
    test("no Skill reads Non-goals by heading name", () => {
        // plan 的节表里写明它"no skill reads it by name to enforce scope"。
        // 一旦有技能按名字读了，那句话就是假的，而读的人会以为它是强制边界。
        const offenders = products()
            .filter((rel) => rel !== "skills/plan/sections/plan-writing.md")
            .filter((rel) => flat(rel).includes("## Non-goals"));
        expect(offenders.join(", "), "these Skills read ## Non-goals by heading name").toBe("");
    });

    test("scope drift uses Wedge, Approach, and Constraints, all of which are produced", () => {
        const table = flat("skills/plan/sections/plan-writing.md");
        expect(table).toMatch(/scope-drift keys on Wedge \/ Approach \/ Constraints/);
        for (const s of ["Narrowest Wedge", "Recommended Approach", "Constraints"]) {
            expect(table, `${s} 不在 plan 写的节里,漂移判据会落空`).toContain(s);
        }
    });
});
