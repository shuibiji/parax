// 层级 gate，成本 free，方法为直接渲染动态规则并核对最终产物
/**
 * @fileoverview 验证浏览器能力门禁覆盖全部浏览器型 Skills
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";
import {genDesignHtmlPolicy} from "../scripts/resolvers/gen-design-html-policy.ts";
import {genDesignReviewPolicy} from "../scripts/resolvers/gen-design-review-policy.ts";

// 浏览器能力门禁标题
const HEADING = "### Browser capability gate";
// 浏览器能力权威探测命令
const STATUS_COMMAND = "bun ${PARAX_ROOT}/bin/parax-browser.ts status";

/**
 * 统计文本中的逐字命中次数
 * @param text 待检查文本
 * @param needle 目标文本
 * @returns 逐字命中次数
 */
function occurrences(text: string, needle: string): number {
    return text.split(needle).length - 1;
}

describe("Browser capability policy", () => {
    test("defines one shared non-installing capability gate", () => {
        const policy = genBrowserCapabilityProbe();

        expect(policy).toContain(STATUS_COMMAND);
        expect(policy).toContain("Read the JSON field `available`");
        expect(policy).toMatch(/do not install dependencies from\s+the Skill/);
        expect(policy).toContain("Report `BLOCKED`");
        expect(policy).not.toContain("playwright install");
    });

    test("places the gate before every browser command in both consumers", () => {
        for (const policy of [genDesignReviewPolicy(), genDesignHtmlPolicy()]) {
            expect(occurrences(policy, HEADING)).toBe(1);
            expect(policy.indexOf(STATUS_COMMAND)).toBeLessThan(
                policy.indexOf("bun ${PARAX_ROOT}/bin/parax-browser.ts", policy.indexOf(STATUS_COMMAND) + 1),
            );
        }
    });

    test("keeps both generated Skills on the shared gate", () => {
        const root = join(import.meta.dir, "..", "skills");
        for (const skill of ["design-review", "design-html"]) {
            const text = readFileSync(join(root, skill, "SKILL.md"), "utf8");
            expect(occurrences(text, HEADING), skill).toBe(1);
            expect(text, skill).toContain(STATUS_COMMAND);
        }
    });
});
