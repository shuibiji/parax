/**
 * @fileoverview 验证计划章节的写入端与下游读取端保持一致
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 列出生成的 Skill 主文件和分段文件
 * @returns 生成产物路径列表
 */
function products(): string[] {
    return [
        ...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT}),
    ].sort();
}

/**
 * 读取生成产物
 * @param rel 相对仓库根目录的文件路径
 * @returns 文件正文
 */
function read(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
}

/**
 * 读取并折叠散文中的连续空白
 * @param rel 相对仓库根目录的文件路径
 * @returns 折叠空白后的正文
 */
function flat(rel: string): string {
    return read(rel).replace(/\s+/g, " ");
}

// 已停止写入且不得再被消费的章节
const RETIRED = ["Implementation Contract"];
// 保留退役说明的生成产物
const DECLARATION = "skills/plan-eng-review/sections/review-sections.md";

describe("retired plan sections", () => {
    for (const name of RETIRED) {
        test(`${name} appears only in its retirement declaration`, () => {
            const offenders = products()
                .filter((rel) => rel !== DECLARATION && flat(rel).includes(name));
            expect(
                offenders.join(", "),
                `Generated products still reference retired section ## ${name}`,
            ).toBe("");
        });

        test(`${name} retains an explicit retirement declaration`, () => {
            expect(flat(DECLARATION)).toMatch(
                new RegExp(`${name}\`? — delete only\\. This section is no longer written`),
            );
        });
    }
});

describe("downstream readers consume written plan sections", () => {
    // 计划模板直接写入的章节
    const PLAN_WRITES = [
        "Problem Statement",
        "Motivation",
        "Constraints",
        "Narrowest Wedge",
        "Non-goals",
        "Premises",
        "Recommended Approach",
        "Risks & Drawbacks",
        "Dependencies",
        "Open Questions",
    ];
    // 规划工程评审追加的技术章节
    const ENG_APPENDS = ["Failure Modes", "Implementation Tasks"];

    test("the plan table lists every directly written section", () => {
        const table = flat("skills/plan/sections/plan-writing.md");
        for (const section of PLAN_WRITES) {
            expect(table, `Plan section table is missing ${section}`).toContain(section);
        }
    });

    test("the appended-section table lists only the active technical sections", () => {
        const text = read("skills/plan/sections/plan-writing.md");
        const from = text.indexOf("Review-appended sections");
        expect(from, "Review-appended sections table is missing").toBeGreaterThan(-1);
        const table = text.slice(from, text.indexOf("####", from + 10));
        for (const section of ENG_APPENDS) {
            expect(table, `Appended-section table is missing ${section}`).toContain(section);
        }
        expect(table).not.toContain("Implementation Contract");
    });

    test("Implement reads four plan sections and two engineering sections", () => {
        const text = read("skills/implement/SKILL.md");
        const from = text.indexOf("**plan.md** (pipeline mode, read-only)");
        expect(from, "The plan.md reading list is missing").toBeGreaterThan(-1);
        const list = text.slice(from, text.indexOf("2. **Review readiness", from));
        expect(list.length, "The plan.md reading list is empty").toBeGreaterThan(80);

        const fromPlan = [
            "Narrowest Wedge",
            "Constraints",
            "Recommended Approach",
            "Risks & Drawbacks",
        ];
        for (const section of fromPlan) {
            expect(list, `Implement reading list is missing ${section}`).toContain(`## ${section}`);
            expect(PLAN_WRITES, `${section} is not written by Plan`).toContain(section);
        }

        const engFrom = text.indexOf("**Read reviewed substance from the plan body**");
        expect(engFrom, "The reviewed-substance section is missing").toBeGreaterThan(-1);
        const engSpan = text.slice(engFrom, text.indexOf("3. **Embedded CASE**", engFrom));
        for (const section of ENG_APPENDS) {
            expect(engSpan, `Implement does not consume ${section}`).toContain(`## ${section}`);
        }
    });

    test("Plan Case reads the technical sections written by engineering review", () => {
        const text = read("skills/plan-case/SKILL.md");
        for (const section of ENG_APPENDS) {
            expect(text, `Plan Case does not read ${section}`).toContain(`## ${section}`);
        }
    });
});

describe("Plan section ownership statements", () => {
    test("no Skill reads Non-goals by section name", () => {
        const offenders = products()
            .filter((rel) => rel !== "skills/plan/sections/plan-writing.md")
            .filter((rel) => flat(rel).includes("## Non-goals"));
        expect(offenders.join(", "), "Generated Skills read ## Non-goals by name").toBe("");
    });

    test("scope-drift inputs remain in the plan writer table", () => {
        const table = flat("skills/plan/sections/plan-writing.md");
        expect(table).toMatch(/scope-drift keys on Wedge \/ Approach \/ Constraints/);
        for (const section of ["Narrowest Wedge", "Recommended Approach", "Constraints"]) {
            expect(table, `Scope-drift input is not written: ${section}`).toContain(section);
        }
    });
});
