/**
 * @fileoverview 验证 Ship 对当前视觉证据的发布门禁
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

// Claude 与 Codex 的 Ship 生产产物
const ROOT = join(import.meta.dir, "..");
const CLAUDE = [
    join(ROOT, "skills", "ship", "SKILL.md"),
    join(ROOT, "skills", "ship", "sections", "design-review-lite.md"),
];
const CODEX = [codexSkillPath("ship")];

/**
 * 合并指定宿主的 Ship 产物
 * @param paths 产物路径
 * @returns 合并后的正文
 */
function product(paths: readonly string[]): string {
    return paths.map((path) => readFileSync(path, "utf8")).join("\n");
}

/**
 * 检查视觉发布门禁中的必需规则
 * @param text Ship 产物正文
 * @returns 缺失规则列表
 */
function problems(text: string): string[] {
    const normalized = text.replace(/\s+/g, " ");
    const missing: string[] = [];
    for (const marker of [
        "parax-visual-compare.ts check-current",
        "Exit 0 is current PASS evidence",
        "Missing, stale, or UNVERIFIED evidence blocks Ship",
        "it cannot be overridden as if verification ran",
        "Exit 2 is a completed visual FAIL",
        "explicitly accept that exact visual deviation",
        '"visual_verification":"pass|fail_accepted|not_applicable"',
        '"visual_audit_id":"<audit-id|none>"',
    ]) {
        if (!normalized.includes(marker)) {
            missing.push(`missing ${marker}`);
        }
    }
    return missing;
}

describe("Ship current visual evidence gate", () => {
    test("Claude and Codex products block stale or unverified evidence without relabeling FAIL", () => {
        for (const [name, paths] of [["claude", CLAUDE], ["codex", CODEX]] as const) {
            expect(problems(product(paths)), name).toEqual([]);
        }
    });

    test("the guard fails if UNVERIFIED is changed into an allowed override", () => {
        const source = product(CLAUDE);
        const mutated = source.replace(
            "it cannot be overridden as if verification ran",
            "it may be overridden when delivery is urgent",
        );
        expect(mutated).not.toBe(source);
        expect(problems(mutated)).toContain("missing it cannot be overridden as if verification ran");
    });
});
