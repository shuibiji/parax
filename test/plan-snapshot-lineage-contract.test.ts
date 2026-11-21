/**
 * @fileoverview 验证计划快照从严格读取到事务写回及业务闸门的完整接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库内的 UTF-8 文本
 * @param relative 仓库相对路径
 * @returns 文件正文
 */
function text(relative: string): string {
    return readFileSync(join(ROOT, relative), "utf8");
}

/**
 * 断言标记按顺序出现
 * @param source 待检查正文
 * @param markers 有序标记
 */
function expectOrder(source: string, ...markers: string[]): void {
    let previous = -1;
    for (const marker of markers) {
        const current = source.indexOf(marker);
        expect(current, `${marker} missing`).toBeGreaterThan(previous);
        previous = current;
    }
}

describe("Plan snapshot lineage", () => {
    test("selection returns one closed typed snapshot", () => {
        const resolver = text("scripts/resolvers/gen-plan-selection-policy.ts");
        expect(resolver).toContain('read-published "$PLAN_FILE"');
        expect(resolver).toContain(
            "\\`planPath\\`, \\`body\\`,",
        );
        for (const field of [
            "planBase",
            "failureModes",
            "engFailureModes",
            "implementationTasks",
            "caseReport",
            "approvedMockups",
            "proposedDesign",
            "approvedDesignDirection",
        ]) {
            expect(resolver).toContain(field);
        }
        expect(resolver).toContain("Do not reopen the durable file, call");
    });

    test("Plan Case publishes one complete typed revision", () => {
        const skill = text("skills/plan-case-review/SKILL.md.tmpl");
        expectOrder(
            skill,
            'prepare-revision "$PLAN_FILE"',
            'replace-case-report "$PLAN_TEMP" "$CASE_TEMP"',
            'read-revision "$PLAN_TEMP"',
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            "parax-review-log.ts write-plan-case",
        );
    });

    test("review report publication uses a fresh staged transaction", () => {
        const resolver = genPlanFileReviewReport("codex");
        expectOrder(
            resolver,
            'prepare-revision "$PLAN_FILE"',
            'replace-review-report "$PLAN_TEMP" "$REPORT_TEMP"',
            'read-revision "$PLAN_TEMP"',
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            'read-published "$PLAN_FILE"',
        );
    });

    test("Design Shotgun writeback uses the selected typed revision", () => {
        const section = text("skills/design-shotgun/sections/feedback-and-approval.md.tmpl");
        expectOrder(
            section,
            'read-published "$PLAN_FILE"',
            'prepare-revision "$PLAN_FILE"',
            "replace-mockups",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
        );
    });

    test("read-only consumers use the one strict Plan result without polling the source", () => {
        const implement = text("skills/implement/SKILL.md.tmpl");
        expect(implement).toContain("PLAN_SNAPSHOT.body");
        expect(implement).toContain("PLAN_SNAPSHOT.failureModes");

        const review = text("skills/review/SKILL.md.tmpl");
        expect(review).toContain("PLAN_SNAPSHOT.body");
        expect(review).toContain("PLAN_SNAPSHOT.implementationTasks");

        const ship = text("skills/ship/sections/pre-merge-review.md.tmpl");
        expect(ship).toContain("PLAN_SNAPSHOT.caseReport");
    });

    test("production prose has no durable partial Plan writer", () => {
        const files = [
            ...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT}),
            ...new Bun.Glob("scripts/**/*.ts").scanSync({cwd: ROOT}),
        ];
        const forbidden = [
            /parax-plan\.ts replace-case-report\s+"\$PLAN_FILE"/,
            /parax-plan\.ts replace-review-report\s+"\$PLAN_FILE"/,
            /parax-plan\.ts replace-mockups\s+"\$PLAN_FILE"/,
            /parax-plan\.ts replace-design-proposal\s+"\$PLAN_FILE"/,
            /parax-plan\.ts replace-design-direction\s+"\$PLAN_FILE"/,
        ];
        const offenders: string[] = [];
        for (const relative of files) {
            const source = text(relative);
            for (const pattern of forbidden) {
                if (pattern.test(source)) {
                    offenders.push(`${relative}: ${pattern.source}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });
});
