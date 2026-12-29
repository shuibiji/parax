/**
 * @fileoverview 验证完整设计评审产物被评审、发布和待办流程消费
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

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
    return files.sort().map((path) => readFileSync(path, "utf8")).join("\n").replaceAll('.ts" ', ".ts ");
}

/**
 * 检查设计评审产物的下游消费标记
 * @param review 设计评审正文
 * @returns 缺失的消费合同
 */
function reviewProblems(review: string): string[] {
    const problems: string[] = [];
    for (const marker of [
        "parax-design.ts finalized read",
        "parax-design.ts audit report-create",
        "parax-design.ts audit report-finding",
        "parax-design.ts audit report-section",
        "parax-design.ts audit report-scores",
        "parax-design.ts audit baseline-write",
        "parax-design.ts audit report-finalize",
        "parax-design.ts audit report-read",
        "parax-design.ts audit bootstrap-status",
        "parax-design.ts audit bootstrap-clear",
        "parax-design.ts audit baseline-list",
        "parax-design.ts audit bootstrap-decline",
        "write-design-outside-voices",
        "parax-design.ts system write",
        "**Full:** 5–8 relevant pages, all dimensions, responsive checks and key flows",
        "**Quick:** homepage plus two key pages, first impression, inferred system and a reduced checklist",
        "**Deep:** 10–15 pages and every in-scope interaction flow",
        "**Diff-aware:** changed routes plus shared-system impact, when reviewing a feature branch",
        "**Regression:** complete current audit plus comparison against a selected old baseline",
    ]) {
        if (!review.includes(marker)) {
            problems.push(`design-review lacks ${marker}`);
        }
    }
    return problems;
}

describe("full Design review artifact consumption", () => {
    test("browser evidence reaches the audit, report readback, and TODO paths", () => {
        const review = product("design-review");
        expect(reviewProblems(review)).toEqual([]);
        expect(review).not.toContain("parax-visual-compare.ts init");
        expect(review).not.toContain("parax-visual-target");
        expect(review).toContain("A running real page is required");
        expect(review).toContain("A Plan and a prototype are optional");
        expect(review).toMatch(/Do not\s+look for old prototypes by default/);
        expect(review).toContain('finalized read "<exact-design-dir>"');
        expect(review).not.toContain("parax-design.ts audit finalize");
        expect(review).not.toContain("DESIGN_AUDIT_SUMMARY");
        expect(review).not.toContain("DESIGN_AUDIT_COMPARE_FINALIZED");
        expect(review).toContain("Only after both report and index are confirmed");
        expect(review).not.toContain("ask Add or Skip separately");
        for (const marker of ["parax-todos.ts check", "parax-todos.ts add", "parax-todos.ts annotate-fixed",
            "annotated PNG per page", "engFailureModes", "raise its severity", "first unfinished step"]) {
            expect(review).toContain(marker);
        }
        expect(review).toContain("before/after proof");
        expect(review).toContain("Revert only the current issue's commit");
    });

    test("both hosts define Scope references as Plan references and file paths without descriptions", () => {
        for (const body of [product("design-review"), readFileSync(codexSkillPath("design-review"), "utf8")]) {
            const text = body.replace(/\s+/g, " ");
            expect(text).toContain("Set `references` to an array of exact absolute file paths for files you actually read and the selected `parax-plan://<slug>/<plan_key>` reference when used.");
            expect(text).toContain("Supply `limitations` as text or an array of text entries for actual coverage limits and reference descriptions; do not put descriptions in reference paths.");
        }
    });

    test("loads the full audit method at the audit entry before publication on both hosts", () => {
        for (const [path, marker] of [
            [join(ROOT, "skills/design-review/SKILL.md"), "Read `${PARAX_ROOT}/skills/design-review/sections/audit-and-fix.md`"],
            [codexSkillPath("design-review"), "## Ordered audit and fix loop"],
        ]) {
            const body = readFileSync(path!, "utf8");
            const audit = body.indexOf("## Step 1 — Run the ordered audit and authorized fixes");
            const publication = body.indexOf("## Step 2 — Publish report and follow-up");
            expect(audit).toBeGreaterThan(0);
            expect(publication).toBeGreaterThan(audit);
            const stage = body.slice(audit, publication);
            expect(stage).toContain(marker!);
            expect(stage).not.toContain("## Step 2 — Finish baseline, triage and fix");
        }
    });

    test("keeps final Browser screenshots inside the current report on both hosts", () => {
        for (const body of [
            readFileSync(join(ROOT, "skills/design-review/sections/audit-and-fix.md"), "utf8"),
            readFileSync(codexSkillPath("design-review"), "utf8"),
        ]) {
            const finalAudit = body.slice(body.indexOf("In the final audit, revisit every affected page"));
            expect(finalAudit).toContain("all new final-audit screenshots under the current report's `screenshots/` directory");
            expect(finalAudit).toContain("unused report/page/state filename rather than a temporary scratch directory");
            expect(finalAudit.indexOf("all new final-audit screenshots")).toBeLessThan(finalAudit.indexOf("compute final scores"));
        }
    });

    test("both hosts retain every mode's contracted scope", () => {
        for (const body of [product("design-review"), readFileSync(codexSkillPath("design-review"), "utf8")]) {
            const start = body.indexOf("Record the mode by its exact name in Scope:");
            const end = body.indexOf("On a feature branch", start);
            expect(start).toBeGreaterThan(0);
            expect(end).toBeGreaterThan(start);
            const modes = body.slice(start, end);
            for (const rule of [
                "**Full:** 5–8 relevant pages, all dimensions, responsive checks and key flows",
                "**Quick:** homepage plus two key pages, first impression, inferred system and a reduced checklist",
                "**Deep:** 10–15 pages and every in-scope interaction flow",
                "**Diff-aware:** changed routes plus shared-system impact, when reviewing a feature branch",
                "**Regression:** complete current audit plus comparison against a selected old baseline",
            ]) {
                expect(modes).toContain(rule);
            }
        }
    });

    test("both hosts reuse existing login sessions and wait for confirmed browser handoff", () => {
        for (const body of [product("design-review"), readFileSync(codexSkillPath("design-review"), "utf8")]) {
            const text = body.replace(/\s+/g, " ");
            for (const rule of [
                "If the target is accessible, continue directly.",
                "Keep an external CDP browser in its existing context",
                "after their confirmation, in a separate call",
                "Use the returned URL and snapshot to confirm that the target is accessible.",
                "do not poll or capture the blocked page as target evidence",
            ]) {
                expect(text).toContain(rule);
            }
        }
    });

    test("Codex checks source through the selected reviewer between the browser baseline and triage", () => {
        const body = readFileSync(codexSkillPath("design-review"), "utf8");
        const baseline = body.indexOf("Regression without its comparison remains unpublished.");
        const source = body.indexOf('parax-agent.ts" --host codex run review --agent "$REVIEW_AGENT"');
        const triage = body.indexOf("Triage high, medium and polish");
        expect(baseline).toBeGreaterThan(0);
        expect(source).toBeGreaterThan(baseline);
        expect(triage).toBeGreaterThan(source);
        expect(body.slice(source, triage)).toContain("`<agent>+subagent`");
        expect(body.slice(triage)).toContain("on Codex use `$imagegen`");
    });

    test("full review does not write an extra summary ledger", () => {
        const review = product("design-review");
        expect(review).not.toContain('"type":"design-review"');
        expect(review).toContain("parax-review-log.ts write-design-outside-voices");
        expect(review).not.toContain("REVIEW_DASHBOARD");
    });

    test("root Design System export uses direct text approval without another run", () => {
        const review = product("design-review");
        expect(review).toContain("DESIGN_SYSTEM_TEXT_APPROVED=true");
        expect(review).toContain("parax-design.ts system render");
        expect(review).not.toContain("a qualifying approved run");
        expect(review).not.toContain("DESIGN_APPROVAL_RUN_DIR");
    });

    test("both hosts retain the complete checklist thresholds and grade rules", () => {
        const required = [
            "body line height 1.5", "heading line height 1.15–1.25", "45–75 characters",
            "Papyrus, Comic Sans, Lobster, Impact, Jokerman", "Inter, Roboto, Open Sans or Poppins",
            "tabular-nums", "10–20%", "color-scheme", "ease-out", "ease-in-out",
            "total visible words", "filler-word count and percentage", "3–5 real high-impact",
            "Use the Review Policy for grade deductions, the minimum grade and category weights",
            "Start each category at A", "one letter grade per high-impact finding", "half a grade per medium-impact finding",
            "F as the minimum", "Record polish findings without a deduction", "hierarchy, typography and spacing at 15% each",
            "color, interaction, responsive and content at 10% each", "aiSlop, motion and performance at 5% each",
            "marketing/landing, app UI or hybrid", "Restore only the stash created with the user's authorization",
        ];
        for (const body of [product("design-review"), readFileSync(codexSkillPath("design-review"), "utf8")]) {
            for (const marker of required) {
                expect(body, marker).toContain(marker);
            }
        }
    });
});
