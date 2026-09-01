/*
 * @fileoverview 验证 Plan 决定日志接线和旧审计节点移除合同
 */

import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库文件
 * @param relativePath 仓库相对路径
 * @returns 文件正文
 */
function text(relativePath: string): string {
    return readFileSync(join(ROOT, relativePath), "utf8");
}

/**
 * 断言标记按照给定顺序出现
 * @param source 待检查正文
 * @param markers 有序标记
 */
function expectOrder(source: string, ...markers: string[]): void {
    let previous = -1;
    for (const marker of markers) {
        const current = source.indexOf(marker);
        expect(current, `missing marker: ${marker}`).toBeGreaterThan(previous);
        previous = current;
    }
}

describe("Plan Decision Log resolver wiring", () => {
    test("registers the two dynamic resolver implementations", () => {
        expect(existsSync(join(ROOT, "scripts/resolvers/gen-prior-decisions.ts"))).toBe(true);
        expect(existsSync(join(ROOT, "scripts/resolvers/gen-capture-decisions.ts"))).toBe(true);
        const registry = text("scripts/resolvers/index.ts");
        expect(registry).toContain("genPriorDecisions");
        expect(registry).toContain("genCaptureDecisions");
        expect(registry).toContain("PRIOR_DECISIONS:");
        expect(registry).toContain("CAPTURE_DECISIONS:");
    });

    test("loads prior decisions before Plan context gathering", () => {
        const template = text("skills/plan/SKILL.md.tmpl");
        const prior = text("scripts/resolvers/gen-prior-decisions.ts");
        expectOrder(
            template,
            "{{PREAMBLE}}",
            "{{PRIOR_DECISIONS}}",
            "## Phase 1: Context Gathering",
        );
        expect(prior).toContain("2>/dev/null || true");
        expect(prior).not.toContain("STOP");
    });

    test("captures decisions only after strict publication readback and before handoff", () => {
        const section = text("skills/plan/sections/plan-writing.md.tmpl");
        expectOrder(
            section,
            "PLAN_PUBLISHED",
            "PLAN_SNAPSHOT",
            "{{CAPTURE_DECISIONS}}",
            "## Phase 6: Handoff",
        );
        const capture = text("scripts/resolvers/gen-capture-decisions.ts");
        expect(capture).toContain("DECISION_JSON");
        expect(capture).toContain("printf '%s' \"$DECISION_JSON\"");
        expect(capture).toContain("parax-decision.ts read-active");
        expect(capture).toContain("Plan published successfully.");
        expect(capture).toContain("Decision Log write failed: <actual error>");
        expect(capture).toContain("continue to Handoff");
        expect(capture).not.toContain("mktemp");
        expect(capture).not.toContain("temporary-input.json");
    });

    test("renders both resolvers into the generated Plan products", () => {
        const generated = text("skills/plan/SKILL.md");
        const generatedSection = text("skills/plan/sections/plan-writing.md");
        expect(generated).toContain("parax-decision.ts recent");
        expect(generatedSection).toContain("parax-decision.ts write");
        expect(generated).not.toContain("{{PRIOR_DECISIONS}}");
        expect(generatedSection).not.toContain("{{CAPTURE_DECISIONS}}");
    });
});

describe("legacy Decision Audit Trail removal", () => {
    test("removes the old node from Plan and Autoplan production contracts", () => {
        const files = [
            "lib/plan-artifact.ts",
            "bin/parax-plan.ts",
            "skills/plan/SKILL.md.tmpl",
            "skills/plan/SKILL.md",
            "skills/autoplan/SKILL.md.tmpl",
            "skills/autoplan/SKILL.md",
        ];
        for (const file of files) {
            const source = text(file);
            expect(source, file).not.toContain("Decision Audit Trail");
            expect(source, file).not.toContain("decisionAuditTrail");
            expect(source, file).not.toContain("append-decision");
            expect(source, file).not.toContain("DECISION_AUDIT");
        }
    });
});
