/**
 * @fileoverview 验证规划工程评审中的复杂度刹车合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

// 同时校验生成产物和模板源文件
const SOURCES = [
    "skills/plan-eng-review/sections/review-sections.md",
    "skills/plan-eng-review/sections/review-sections.md.tmpl",
];

/**
 * 提取复杂度刹车段落
 * @param rel 相对仓库根目录的文件路径
 * @returns 复杂度刹车段落正文
 */
function brakeBlock(rel: string): string {
    const text = readFileSync(join(ROOT, rel), "utf8");
    const from = text.indexOf("### ⑥ Complexity brake");
    expect(from, `${rel}: Complexity brake section is missing`).toBeGreaterThan(-1);
    const to = text.indexOf("\n### ", from + 10);
    return text.slice(from, to === -1 ? text.length : to);
}

describe.each(SOURCES)("complexity brake · %s", (rel) => {
    test("extracts a nonempty section", () => {
        expect(brakeBlock(rel).length).toBeGreaterThan(200);
    });

    test("withholds implementation tasks only for the oversized plan", () => {
        const block = brakeBlock(rel);
        expect(block, "Implementation tasks are not withheld")
            .toMatch(/do NOT emit implementation\s+tasks/);
        expect(block, "Tasks for other findings are not preserved")
            .toMatch(/Other findings' tasks are still emitted normally/);
    });

    test("treats the condition as a non-waivable scope error", () => {
        const block = brakeBlock(rel);
        expect(block, "The condition is not classified as a scope error")
            .toMatch(/scope error, not an acceptable risk/);
        expect(block, "The condition can be waived").toMatch(/Do NOT waive this/);
    });

    test("requires the three observed counts before deciding", () => {
        const block = brakeBlock(rel);
        expect(block, "Observed counts are not required")
            .toMatch(/state the three counts you actually observed/i);
        for (const field of ["modules touched", "new abstractions", "cases needed"]) {
            expect(block, `Required count is missing: ${field}`).toContain(field);
        }
        expect(block, "The auditability reason is missing").toMatch(/not auditable/);
    });

    test("narrows the wedge instead of decomposing in the review", () => {
        const block = brakeBlock(rel);
        expect(block, "The wedge-narrowing remedy is missing")
            .toMatch(/narrow(ing)? the (Narrowest )?[Ww]edge/);
        expect(block, "Decomposition ownership is missing")
            .toMatch(/Decomposition\s+belongs to plan's wedge/);
    });
});
