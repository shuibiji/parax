// * @fileoverview 验证复杂度刹车的散文合同
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

// 已生成产物与模板都要查:模板是源头,产物是模型真读到的东西。
const SOURCES = [
    "skills/plan-eng-review/sections/review-sections.md",
    "skills/plan-eng-review/sections/review-sections.md.tmpl",
];

// 复杂度刹车那一节。判据必须锚在段内。
function brakeBlock(rel: string): string {
    const text = readFileSync(join(ROOT, rel), "utf8");
    const from = text.indexOf("### ⑥ Complexity brake");
    expect(from, `${rel}: 找不到「### ⑥ Complexity brake」这一节`).toBeGreaterThan(-1);
    const to = text.indexOf("\n### ", from + 10);
    return text.slice(from, to === -1 ? text.length : to);
}

describe.each(SOURCES)("complexity brake · %s", (rel) => {
    test("the contract section can be extracted", () => {
        expect(brakeBlock(rel).length).toBeGreaterThan(200);
    });

    test("a triggered brake forbids implementation task dispatch", () => {
        const b = brakeBlock(rel);
        expect(b, "the contract does not forbid implementation task dispatch").toMatch(/do NOT emit implementation\s+tasks/);
        // 只写「不发」不够:要说清其余发现的任务照常发,否则模型会连别的一起吞掉
        expect(b, "the contract does not preserve task dispatch for unrelated findings")
            .toMatch(/Other findings' tasks are still emitted normally/);
    });

    test("the brake cannot be waived because it identifies a scope error", () => {
        const b = brakeBlock(rel);
        expect(b, "the contract does not identify this as a scope error").toMatch(/scope error, not an acceptable risk/);
        expect(b, "the contract does not forbid waiving the brake").toMatch(/Do NOT waive this/);
    });

    test("the decision records all three observed counts", () => {
        // 少了这条,「a large number」是 4 还是 40 事后无人知道,
        // 而这道门决定整份计划发不发实现任务。
        const b = brakeBlock(rel);
        expect(b, "the contract does not require the observed counts").toMatch(/state the three counts you actually observed/i);
        for (const field of ["modules touched", "new abstractions", "cases needed"]) {
            expect(b, `没点名要写 ${field}`).toContain(field);
        }
        expect(b, "the contract does not explain why the counts must be recorded")
            .toMatch(/not auditable/);
    });

    test("the remedy narrows the wedge rather than splitting it here", () => {
        // 拆分属于 plan 的楔子与 plan-case,写在这里会让评审越权改计划结构。
        const b = brakeBlock(rel);
        expect(b, "the contract does not require narrowing the wedge").toMatch(/narrow(ing)? the (Narrowest )?[Ww]edge/);
        expect(b, "the contract does not exclude splitting from this gate").toMatch(/Decomposition\s+belongs to plan's wedge/);
    });
});
