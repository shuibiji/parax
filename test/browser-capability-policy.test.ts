/**
 * @fileoverview 验证 Browse、Design HTML 和 Design Review 接入同一段浏览器可用性检查
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";
import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";
import {genDesignHtmlPolicy} from "../scripts/resolvers/gen-design-html-policy.ts";
import {genDesignReviewPolicy} from "../scripts/resolvers/gen-design-review-policy.ts";

// 浏览器能力门禁标题
const HEADING = "### Browser capability gate";
// 浏览器能力权威探测命令
const STATUS_COMMAND = 'bun "${PARAX_ROOT}/bin/parax-browser.ts" status';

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
    test("defines one shared gate that prepares the browser only through the existing setup command", () => {
        const policy = genBrowserCapabilityProbe("design-review", "claude");

        expect(policy).toContain(STATUS_COMMAND);
        expect(policy).toContain("Read the JSON field `available`");
        expect(policy).toContain("parax setup --host claude --quiet");
        expect(policy).not.toContain("playwright install");
        expect(genBrowserCapabilityProbe("design-review", "agy")).toContain("parax setup --host agy --quiet");
    });

    test("places the gate before the audit report and the first browser action in both consumers", () => {
        for (const policy of [genDesignReviewPolicy("claude"), genDesignHtmlPolicy("claude", "preview")]) {
            expect(occurrences(policy, HEADING)).toBe(1);
            const firstAction = [...policy.matchAll(/parax-browser\.ts"? (\S+)/g)].find((match) => match[1] !== "status")!;
            expect(policy.indexOf(STATUS_COMMAND)).toBeGreaterThan(-1);
            expect(policy.indexOf(STATUS_COMMAND)).toBeLessThan(firstAction.index!);
        }
        expect(genDesignHtmlPolicy("claude", "preview")).not.toContain("Before creating a run or audit");
        expect(genDesignReviewPolicy("agy")).toContain("parax setup --host agy --quiet");
        expect(genDesignHtmlPolicy("agy", "preview")).toContain("parax setup --host agy --quiet");
        const review = genDesignReviewPolicy("claude");
        expect(review.indexOf(STATUS_COMMAND)).toBeLessThan(review.indexOf("audit report-create"));
    });

    test("keeps all three generated Skills on the shared gate", () => {
        const root = join(import.meta.dir, "..", "skills");
        for (const skill of ["design-review", "design-html", "browse"]) {
            for (const [text, runtime] of [
                [readFileSync(join(root, skill, "SKILL.md"), "utf8"), "${PARAX_ROOT}"],
                [readFileSync(codexSkillPath(skill), "utf8"), "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}"],
                [agySkillText(skill), "${PARAX_ROOT:-$HOME/.parax/runtimes/agy}"],
            ] as const) {
                expect(occurrences(text, HEADING), skill).toBe(1);
                expect(text, skill).toContain(`bun "${runtime}/bin/parax-browser.ts" status`);
            }
        }
    });
});
