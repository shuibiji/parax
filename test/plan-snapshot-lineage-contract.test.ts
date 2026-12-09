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
        const snapshot = text("bin/parax-plan.ts").split("function planSnapshotFromBody(")[1]!.split("\n}")[0]!;
        for (const field of ["planPath", "body", "planBase", "failureModes", "engFailureModes", "implementationTasks", "approvedMockups", "proposedDesign", "approvedDesignDirection"]) {
            expect(snapshot).toContain(field);
        }
        expect(snapshot).not.toContain("caseReport");
        expect(resolver).toContain("Do not reopen the durable file, call");
    });

    test("Plan Case publishes one complete typed revision", () => {
        const skill = text("skills/plan-case-review/SKILL.md.tmpl") + text("skills/plan-case-review/sections/review-sections.md.tmpl");
        expectOrder(
            skill,
            'prepare-revision "$PLAN_FILE"',
            'read-revision "$PLAN_TEMP"',
            "savePlanCase(plan,",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            "{{PARAX_REVIEW_LOG}}",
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
            "{{PLAN_SELECTION_POLICY:standalone}}",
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
        expect(review).toContain("`implementationTasks` for implementation");

        const ship = text("skills/ship/sections/pre-merge-review.md.tmpl");
        expect(ship).toContain("the independent CASE read during intake");
    });

    test("production prose has no durable partial Plan writer", () => {
        const files = [
            ...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT}),
            ...new Bun.Glob("scripts/**/*.ts").scanSync({cwd: ROOT}),
        ];
        const forbidden = [
            /parax-plan\.ts["']? replace-case-report\s+"\$PLAN_FILE"/,
            /parax-plan\.ts["']? replace-review-report\s+"\$PLAN_FILE"/,
            /parax-plan\.ts["']? replace-mockups\s+"\$PLAN_FILE"/,
            /parax-plan\.ts["']? replace-design-proposal\s+"\$PLAN_FILE"/,
            /parax-plan\.ts["']? replace-design-direction\s+"\$PLAN_FILE"/,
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
