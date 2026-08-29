/**
 * @fileoverview 验证计划快照从严格读取到事务写回及业务闸门的完整接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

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
        expect(resolver).toContain('snapshot-durable "<selected-plan>"');
        expect(resolver).toContain(
            "\\`planPath\\`, \\`sha256\\`, \\`body\\`,",
        );
        for (const field of [
            "planBase",
            "failureModes",
            "implementationTasks",
            "decisionAuditTrail",
            "caseReport",
            "designEvidence",
            "proposedDesign",
            "approvedDesignDirection",
        ]) {
            expect(resolver).toContain(field);
        }
        expect(resolver).toContain("read-only workflows do not poll or");
    });

    test("Plan Case publishes one baseline-protected complete revision", () => {
        const skill = text("skills/plan-case/SKILL.md.tmpl");
        expectOrder(
            skill,
            'revision-prepare "$PLAN_FILE" "$PLAN_SHA256"',
            'case-replace-staged "$PLAN_TEMP" "$CASE_TEMP"',
            'check "$PLAN_TEMP"',
            'plan-replace "$PLAN_FILE" "$PLAN_TEMP" "$PLAN_BASE"',
            '"type":"plan-case"',
        );
        expect(skill).toContain("A stale selected SHA stops");
        expect(skill).toContain("stale `plan-replace`");
        expect(skill).not.toContain('case-replace "$PLAN_FILE"');
    });

    test("review report publication uses a fresh staged transaction", () => {
        const resolver = text("scripts/resolvers/gen-plan-file-review-report.ts");
        expectOrder(
            resolver,
            'snapshot-durable "$PLAN_FILE"',
            'revision-prepare "$PLAN_FILE" "$REPORT_PLAN_SHA256"',
            'report-replace-staged "$PLAN_TEMP" "$REPORT_TEMP"',
            'check "$PLAN_TEMP"',
            'plan-replace "$PLAN_FILE" "$PLAN_TEMP" "$PLAN_BASE"',
        );
        expect(resolver).toContain("Never force a stale report onto a newer Plan");
        expect(resolver).not.toContain('report-replace "$PLAN_FILE"');
    });

    test("Design Shotgun writeback uses the selected snapshot baseline", () => {
        const section = text("skills/design-shotgun/sections/feedback-and-approval.md.tmpl");
        expectOrder(
            section,
            'snapshot-durable "$PLAN_FILE"',
            'revision-prepare "$PLAN_FILE" "$PLAN_SHA256"',
            "mockups-replace-staged",
            'plan-replace \\\n  "$PLAN_FILE" "$PLAN_TEMP" "$PLAN_BASE"',
        );
        expect(section).toContain("never force the approved row onto a newer Plan");
        expect(section).not.toContain('mockups-replace \\\n  "$PLAN_FILE"');
    });

    test("read-only consumers use the one strict Plan result without polling the source", () => {
        const implement = text("skills/implement/SKILL.md.tmpl");
        expect(implement).toContain("PLAN_SNAPSHOT.body");
        expect(implement).toContain("PLAN_SNAPSHOT.failureModes");
        expect(implement).not.toContain("snapshot-check");

        const review = text("skills/review/SKILL.md.tmpl");
        expect(review).toContain("PLAN_SNAPSHOT.body");
        expect(review).toContain("PLAN_SNAPSHOT.implementationTasks");
        expect(review).not.toContain("snapshot-check");

        const ship = text("skills/ship/sections/pre-merge-review.md.tmpl");
        expect(ship).toContain("PLAN_SNAPSHOT.caseReport");
        expect(ship).not.toContain("snapshot-check");
        expect(ship).not.toContain('case-read "$PLAN_PATH"');
    });

    test("production prose has no durable partial Plan writer", () => {
        const files = [
            ...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT}),
            ...new Bun.Glob("scripts/**/*.ts").scanSync({cwd: ROOT}),
        ];
        const forbidden = [
            /parax-plan-artifact\.ts case-replace\s+"\$PLAN_FILE"/,
            /parax-plan-artifact\.ts report-replace\s+"\$PLAN_FILE"/,
            /parax-plan-artifact\.ts mockups-replace\s+"\$PLAN_FILE"/,
            /parax-plan-artifact\.ts design-proposal-replace\s+"\$PLAN_FILE"/,
            /parax-plan-artifact\.ts design-direction-replace\s+"\$PLAN_FILE"/,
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
