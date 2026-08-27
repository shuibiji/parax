/**
 * @fileoverview 验证完整设计评审产物被评审、发布和待办流程消费
 */
// Tier: gate · Cost: free · Method: full-review generated artifact and downstream pointer contract.
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 合并指定 Skill 的全部生成产物
 * @param skill Skill 名称
 * @returns 合并后的产物正文
 */
function product(skill: string): string {
    const root = join(ROOT, "skills", skill);
    const files: string[] = [];

    /**
     * 递归收集生成后的 Markdown 文件
     * @param directory 当前目录
     */
    const walk = (directory: string): void => {
        for (const name of readdirSync(directory)) {
            const path = join(directory, name);
            if (statSync(path).isDirectory()) {
                walk(path);
            } else if (path.endsWith(".md") && !path.endsWith(".tmpl")) {
                files.push(path);
            }
        }
    };
    walk(root);
    return files.sort().map((path) => readFileSync(path, "utf8")).join("\n");
}

/**
 * 检查设计评审产物的下游消费标记
 * @param review 设计评审正文
 * @param codeReview 代码评审正文
 * @param ship 发布正文
 * @returns 缺失的消费合同
 */
function reviewProblems(review: string, codeReview: string, ship: string): string[] {
    const problems: string[] = [];
    for (const marker of [
        "parax-design.ts finalized read",
        "parax-design.ts audit create",
        "parax-design.ts audit add-screenshot",
        "parax-design.ts audit finalize",
        "parax-visual-compare.ts init",
        "parax-visual-compare.ts compare",
        "parax-visual-compare.ts finalize",
        "PASS | FAIL | UNVERIFIED",
        '"type":"design-review"',
        "parax-todos.ts annotate-fixed",
        "parax-todos.ts add",
        "parax-design.ts system write",
    ]) {
        if (!review.includes(marker)) {
            problems.push(`design-review lacks ${marker}`);
        }
    }
    if (!codeReview.includes("parax-design.ts audit list")) {
        problems.push("review lacks finalized audit reader");
    }
    if (!codeReview.includes("parax-visual-compare.ts check-current")) {
        problems.push("review lacks current visual evidence check");
    }
    if (!ship.includes("parax-design.ts audit list")) {
        problems.push("ship lacks finalized audit reader");
    }
    if (!ship.includes("parax-visual-compare.ts check-current")) {
        problems.push("ship lacks current visual evidence check");
    }
    return problems;
}

describe("full Design review artifact consumption", () => {
    test("finalized browser evidence reaches the audit, ledger, dashboard, and TODO paths", () => {
        const review = product("design-review");
        const codeReview = product("review");
        const ship = product("ship");
        expect(reviewProblems(review, codeReview, ship)).toEqual([]);
        expect(review).toContain("A running real page is required");
        expect(review).toContain("Without a Plan");
        expect(review).toContain("no prototype comparison");
        expect(review).toContain('"audit_id":"<stable-audit-id>"');
        expect(review).toContain('"report_path":"<exact-report-path>"');
        expect(review).toContain("ask Add or Skip separately");
        expect(review).toContain("Only Ship moves an item to `## Completed`");
        expect(review).toContain("one issue");
        expect(review).toContain("before/after proof");
        expect(review).toContain("Roll back");
    });

    test("Plan-bound and standalone full reviews use different ledger ownership", () => {
        const review = product("design-review");
        const lines = review.split("\n").filter((line) =>
            line.includes('"type":"design-review"') &&
            line.includes("parax-review-log.ts write"));
        expect(lines).toHaveLength(2);
        expect(lines.filter((line) => line.includes('"plan":"<basename>"'))).toHaveLength(1);
        expect(lines.filter((line) => !line.includes('"plan":'))).toHaveLength(1);
        expect(review).toContain('Do not write `plan:"none"`');
    });

    test("the guard fails when Ship stops reading the audit pointer", () => {
        const ship = product("ship");
        const mutated = ship.replace("parax-design.ts audit list", "parax-design.ts audit inspect");
        expect(mutated).not.toBe(ship);
        expect(reviewProblems(product("design-review"), product("review"), mutated))
            .toContain("ship lacks finalized audit reader");
    });
});
