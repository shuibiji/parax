/**
 * @fileoverview 验证计划中的评审与 CASE 生成章节顺序
 */
import {describe, expect, test} from "bun:test";
import {
    CASE_REPORT_HEADING,
    DECISION_AUDIT_TRAIL_HEADING,
    FAILURE_MODES_HEADING,
    IMPLEMENTATION_TASKS_HEADING,
    REVIEW_REPORT_HEADING,
    appendDecisionAuditRow,
    checkPlanArtifactShape,
    extractCaseReport,
    extractDecisionAuditTrail,
    extractFailureModes,
    extractImplementationTasks,
    extractPlanBase,
    replaceCaseReport,
    replaceFailureModes,
    replaceImplementationTasks,
    replacePlanBase,
    replacePlanRestorePoint,
    replaceReviewReport,
} from "../lib/plan-artifact.ts";

const PLAN = `# Plan

## Problem Statement
Build the behavior.

${REVIEW_REPORT_HEADING}

| Runs | Status | Findings |
|---|---|---|
| 1 | clean | none |

NO UNRESOLVED DECISIONS
`;

const CASE_A = `### S1: Existing behavior
Given an existing record
When the user reads it
Then the service returns HTTP 200`;

const CASE_B = `### S1: Missing behavior
Given no matching record
When the user reads it
Then the service returns HTTP 404`;

describe("embedded plan CASE sections", () => {
    test("rejects noncanonical Plan bytes", () => {
        const valid = "# Plan\n\n## Problem Statement\nBuild the behavior.\n";
        const mutations = [
            valid.slice(0, -1),
            `${valid}\n`,
            valid.replaceAll("\n", "\r\n"),
            valid.replace("Build the behavior.", "Build\0the behavior."),
        ];
        for (const mutation of mutations) {
            expect(mutation, "Plan byte mutation did not change the fixture").not.toBe(valid);
            expect(checkPlanArtifactShape(mutation)).toContain(
                "Plan artifact must use LF and exactly one final newline",
            );
        }
    });

    test("extracts only the terminal CASE body", () => {
        const text = replaceCaseReport(PLAN, CASE_A);
        expect(extractCaseReport(text)).toBe(`${CASE_A}\n`);
        expect(text).toContain(`${REVIEW_REPORT_HEADING}\n\n| Runs`);
        expect(text.indexOf(REVIEW_REPORT_HEADING)).toBeLessThan(text.indexOf(CASE_REPORT_HEADING));
        expect(checkPlanArtifactShape(text)).toEqual([]);
    });

    test("replaces the current CASE without retaining the old body", () => {
        const first = replaceCaseReport(PLAN, CASE_A);
        const second = replaceCaseReport(first, CASE_B);
        expect(second.match(/^## PARAX CASE REPORT$/gm)).toHaveLength(1);
        expect(second).not.toContain("Existing behavior");
        expect(extractCaseReport(second)).toBe(`${CASE_B}\n`);
        expect(checkPlanArtifactShape(second)).toEqual([]);
    });

    test("keeps the review report immediately before CASE when rewriting either section", () => {
        const malformedOrder = `# Plan\n\n${REVIEW_REPORT_HEADING}\n\nold review\n\n## Open Questions\nlate notes\n`;
        const withCase = replaceCaseReport(malformedOrder, CASE_A);
        expect(withCase).toMatch(/## Open Questions\nlate notes\n\n## PARAX REVIEW REPORT\n\nold review\n\n## PARAX CASE REPORT/);

        const rewritten = replaceReviewReport(withCase, "new review\n\nNO UNRESOLVED DECISIONS");
        expect(rewritten).not.toContain("old review");
        expect(rewritten).toMatch(/## PARAX REVIEW REPORT\n\nnew review\n\nNO UNRESOLVED DECISIONS\n\n## PARAX CASE REPORT/);
        expect(extractCaseReport(rewritten)).toBe(`${CASE_A}\n`);
        expect(checkPlanArtifactShape(rewritten)).toEqual([]);
    });

    test("ignores special headings inside Markdown fences", () => {
        const fenced = `# Plan\n\n## Open Questions\n\n\`\`\`markdown\n${CASE_REPORT_HEADING}\n### S0: Example only\n\`\`\`\n`;
        expect(extractCaseReport(fenced)).toBeNull();
        expect(checkPlanArtifactShape(fenced)).toEqual([]);
        expect(extractCaseReport(replaceCaseReport(fenced, CASE_A))).toBe(`${CASE_A}\n`);
    });

    /**
     * 验证基础计划章节拒绝重复和乱序
     */
    test("reports duplicate and reordered Plan template sections", () => {
        const malformed = [
            "# Plan",
            "",
            "## Recommended Approach",
            "Build the second direction.",
            "",
            "## Problem Statement",
            "Build the first requirement.",
            "",
            "## Problem Statement",
            "Duplicate requirement.",
            "",
        ].join("\n");

        expect(checkPlanArtifactShape(malformed)).toEqual([
            "Problem Statement appears 2 times",
            "Recommended Approach must follow Problem Statement",
        ]);
    });

    /**
     * 验证门禁结果和独立评审章节保持唯一位置
     */
    test("reports misplaced gate outcomes and duplicate independent evidence", () => {
        const malformed = [
            "# Plan",
            "",
            "## Problem Statement",
            "Build the requirement.",
            "",
            "## Gate — Reframe",
            "Reframed too late.",
            "",
            "## Independent Review Evidence",
            "First review.",
            "",
            "## Independent Review Evidence",
            "Second review.",
            "",
        ].join("\n");

        expect(checkPlanArtifactShape(malformed)).toEqual([
            "Independent Review Evidence appears 2 times",
            "Gate — Reframe must precede Problem Statement",
        ]);
    });

    /**
     * 验证工程章节和决策尾部保持规范顺序
     */
    test("reports duplicate and reordered engineering tail sections", () => {
        const malformed = [
            "# Plan",
            "",
            "## Problem Statement",
            "Build the requirement.",
            "",
            "## Decision Audit Trail",
            "| # | Phase | Decision | Classification | Principle | Rationale |",
            "|---|-------|----------|----------------|-----------|-----------|",
            "| 1 | plan-review | Keep it | Mechanical | P5 | Clear behavior |",
            "",
            "## Implementation Tasks",
            "- [ ] **T1 (P1)** — storage — Handle failures",
            "  - Surfaced by: plan-review — Failure found",
            "  - Files: src/storage.ts",
            "  - Verify: bun test test/storage.test.ts",
            "",
            "## Failure Modes",
            "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? |",
            "|-----------|-------------------|----------|---------------|-----------|-------|",
            "| create | Storage fails | yes | Show error | Clear error | failure test |",
            "",
            "## Failure Modes",
            "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? |",
            "|-----------|-------------------|----------|---------------|-----------|-------|",
            "| update | Storage fails | yes | Show error | Clear error | failure test |",
            "",
        ].join("\n");

        expect(checkPlanArtifactShape(malformed)).toEqual([
            "Failure Modes appears 2 times",
            "Implementation Tasks must follow Failure Modes",
            "Decision Audit Trail must follow Failure Modes",
        ]);
    });

    /**
     * 验证设计章节和运行标记保持固定边界
     */
    test("reports reordered design evidence and a marker outside its section", () => {
        const malformed = [
            "# Plan",
            "",
            "<!-- parax-design-review-run: run-1 -->",
            "",
            "## Approved Mockups",
            "",
            "| Screen/Section | Mockup Path | Run ID | Direction | Notes |",
            "|----------------|-------------|--------|-----------|-------|",
            "| Home | /mockup.png | run-1 | Direct | Keep hierarchy |",
            "",
            "## Proposed DESIGN.md",
            "",
            "~~~~markdown",
            "# Design System — Fixture",
            "~~~~",
            "",
            "## Approved Design Direction",
            "Use the approved hierarchy.",
            "",
        ].join("\n");

        expect(checkPlanArtifactShape(malformed)).toEqual([
            "Plan artifact contains invalid or reordered title metadata",
            "Approved Mockups must follow Approved Design Direction",
            "design review run marker must be inside Approved Mockups before its table",
        ]);
    });

    /**
     * 验证重复或错位的生成章节会报告错误
     */
    test("reports duplicate and misplaced generated sections", () => {
        const duplicate = `${PLAN}\n${CASE_REPORT_HEADING}\n\n${CASE_A}\n\n${CASE_REPORT_HEADING}\n\n${CASE_B}\n`;
        expect(checkPlanArtifactShape(duplicate)).toContain("PARAX CASE REPORT appears 2 times");

        const trailing = `${PLAN}\n${CASE_REPORT_HEADING}\n\n${CASE_A}\n\n## Notes\nlate\n`;
        expect(checkPlanArtifactShape(trailing)).toContain("PARAX CASE REPORT must be the final second-level section");
    });
});

describe("review-owned Plan node bodies", () => {
    const body = [
        "# Plan",
        "",
        "## Problem Statement",
        "Build the requirement.",
        "",
        FAILURE_MODES_HEADING,
        "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? |",
        "|-----------|-------------------|----------|---------------|-----------|-------|",
        "| create | Storage fails | yes | Show an error | Clear error | failure test |",
        "",
        IMPLEMENTATION_TASKS_HEADING,
        "**Scope:** 1 task · 1 P1 / 0 P2 / 0 P3 · 1 file touched",
        "",
        "- [ ] **T1 (P1)** — storage — Handle failed writes",
        "  - Surfaced by: plan-eng-review — Storage can fail",
        "  - Files: src/storage.ts",
        "  - Verify: bun test test/storage.test.ts",
        "",
        DECISION_AUDIT_TRAIL_HEADING,
        "| # | Phase | Decision | Classification | Principle | Rationale |",
        "|---|-------|----------|----------------|-----------|-----------|",
        "| 1 | plan-review | Keep explicit failure output | Mechanical | P5 | Users need a clear error |",
        "",
    ].join("\n");

    test("parses the fixed Failure Modes, Implementation Tasks, and Decision Audit Trail bodies", () => {
        expect(checkPlanArtifactShape(body)).toEqual([]);
        expect(extractFailureModes(body)).toEqual([{
            codePath: "create",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show an error",
            userSees: "Clear error",
            test: "failure test",
        }]);
        expect(extractImplementationTasks(body)?.tasks).toEqual([{
            id: "T1",
            checked: false,
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            surfacedBy: "plan-eng-review — Storage can fail",
            files: ["src/storage.ts"],
            verify: "bun test test/storage.test.ts",
        }]);
        expect(extractDecisionAuditTrail(body)).toEqual([{
            index: 1,
            phase: "plan-review",
            decision: "Keep explicit failure output",
            classification: "Mechanical",
            principle: "P5",
            rationale: "Users need a clear error",
        }]);
    });

    test("allows the optional review-owned nodes to be absent", () => {
        const plan = "# Plan\n\n## Problem Statement\nBuild it.\n";
        expect(extractFailureModes(plan)).toBeNull();
        expect(extractImplementationTasks(plan)).toBeNull();
        expect(extractDecisionAuditTrail(plan)).toBeNull();
        expect(checkPlanArtifactShape(plan)).toEqual([]);
    });

    test("rejects malformed table headers, task records, and decision indexes", () => {
        const mutations = [
            body.replace("| CODE PATH | WHAT CAN GO WRONG |", "| PATH | FAILURE |"),
            body.replace("| create | Storage fails | yes |", "| create | Storage fails | maybe |"),
            body.replace(
                "| create | Storage fails | yes | Show an error | Clear error | failure test |",
                "|create|Storage fails|yes|Show an error|Clear error|failure test|",
            ),
            body.replace("- [ ] **T1 (P1)**", "- [X] **T1 (P1)**"),
            body.replace("  - Files: src/storage.ts", "  - Files: src/storage.ts,test/storage.test.ts"),
            body.replace("  - Verify: bun test test/storage.test.ts", "  - Check: bun test test/storage.test.ts"),
            body.replace("| 1 | plan-review |", "| 2 | plan-review |"),
            body.replace(
                "| 1 | plan-review | Keep explicit failure output | Mechanical | P5 | Users need a clear error |",
                "|1|plan-review|Keep explicit failure output|Mechanical|P5|Users need a clear error|",
            ),
        ];
        for (const mutation of mutations) {
            expect(mutation, "Plan node mutation did not change the fixture").not.toBe(body);
            expect(checkPlanArtifactShape(mutation).length).toBeGreaterThan(0);
        }
    });

    test("accepts one explicit no-task placeholder but rejects arbitrary task prose", () => {
        const withoutTasks = body.replace(
            /## Implementation Tasks[\s\S]*?(?=\n## Decision Audit Trail)/,
            "## Implementation Tasks\n_No new tasks from plan-review._\n",
        );
        expect(checkPlanArtifactShape(withoutTasks)).toEqual([]);
        expect(extractImplementationTasks(withoutTasks)).toEqual({tasks: [], placeholder: "No new tasks from plan-review."});

        const malformed = withoutTasks.replace(
            "_No new tasks from plan-review._",
            "Tasks will be decided later.",
        );
        expect(checkPlanArtifactShape(malformed)).toContain(
            "Implementation Tasks must contain task records or one italic placeholder",
        );
    });
});

describe("TypeScript-owned Plan base rendering", () => {
    const sections = {
        problemStatement: "Build a reliable flow.",
        motivation: "Users need deterministic state.",
        constraints: null,
        narrowestWedge: "Publish one complete Plan.",
        nonGoals: null,
        premises: "The repository is writable.",
        recommendedApproach: "Use the typed writer.",
        risksAndDrawbacks: "Strict input rejects malformed drafts.",
        dependencies: "None.",
        openQuestions: null,
    };

    test("renders metadata, gate, optional sections, and evidence in fixed order", () => {
        const rendered = replacePlanBase("# Plan\n", {
            continues: "tester-main-plan-20260820-000000.md",
            restorePoint: "/state/tester-main-autoplan-restore-20260820-000001.md",
            gate: {type: "reframe", body: "The requirement was narrowed."},
            sections,
            independentReviewEvidence: "The outside voice challenged one premise.",
        });

        expect(rendered).toBe([
            "# Plan",
            "",
            "> Continues: tester-main-plan-20260820-000000.md",
            "",
            "<!-- /autoplan restore point: /state/tester-main-autoplan-restore-20260820-000001.md -->",
            "",
            "## Gate — Reframe",
            "",
            "The requirement was narrowed.",
            "",
            "## Problem Statement",
            "",
            "Build a reliable flow.",
            "",
            "## Motivation",
            "",
            "Users need deterministic state.",
            "",
            "## Narrowest Wedge",
            "",
            "Publish one complete Plan.",
            "",
            "## Premises",
            "",
            "The repository is writable.",
            "",
            "## Recommended Approach",
            "",
            "Use the typed writer.",
            "",
            "## Risks & Drawbacks",
            "",
            "Strict input rejects malformed drafts.",
            "",
            "## Dependencies",
            "",
            "None.",
            "",
            "## Independent Review Evidence",
            "",
            "The outside voice challenged one premise.",
            "",
        ].join("\n"));
        expect(extractPlanBase(rendered)).toEqual({
            continues: "tester-main-plan-20260820-000000.md",
            restorePoint: "/state/tester-main-autoplan-restore-20260820-000001.md",
            gate: {type: "reframe", body: "The requirement was narrowed."},
            sections,
            independentReviewEvidence: "The outside voice challenged one premise.",
        });
        expect(checkPlanArtifactShape(rendered)).toEqual([]);
    });

    test("preserves machine-owned tail nodes and makes an exact rerun a byte no-op", () => {
        const withTasks = replaceImplementationTasks(
            "# Plan\n\n## Problem Statement\nOld requirement.\n",
            [],
            "No new tasks from plan-review.",
        );
        const draft = {
            continues: null,
            restorePoint: null,
            gate: null,
            sections,
            independentReviewEvidence: null,
        };
        const first = replacePlanBase(withTasks, draft);
        const second = replacePlanBase(first, draft);

        expect(second).toBe(first);
        expect(second).toContain("## Problem Statement\n\nBuild a reliable flow.");
        expect(second).toContain(
            "## Implementation Tasks\n\n_No new tasks from plan-review._",
        );
        expect(second.indexOf("## Dependencies"))
            .toBeLessThan(second.indexOf("## Implementation Tasks"));
        expect(checkPlanArtifactShape(second)).toEqual([]);
    });

    test("replaces only the restore point through the typed base renderer", () => {
        const plan = replacePlanBase("# Plan\n", {
            continues: null,
            restorePoint: null,
            gate: null,
            sections,
            independentReviewEvidence: null,
        });
        const updated = replacePlanRestorePoint(
            plan,
            "/state/tester-main-autoplan-restore-20260820-000001.md",
        );

        expect(updated).toContain(
            "# Plan\n\n<!-- /autoplan restore point: /state/tester-main-autoplan-restore-20260820-000001.md -->",
        );
        expect(updated).toContain("## Problem Statement\n\nBuild a reliable flow.");
        expect(checkPlanArtifactShape(updated)).toEqual([]);
    });

    test("rejects unknown, duplicated, or model-owned fixed structure", () => {
        expect(checkPlanArtifactShape("# Plan\n\n## Unknown\nValue.\n")).toContain(
            "unknown Plan section: ## Unknown",
        );
        expect(checkPlanArtifactShape([
            "# Plan",
            "",
            "## Gate — Reframe",
            "",
            "First.",
            "",
            "## Gate — Risk Accepted",
            "",
            "Second.",
            "",
        ].join("\n"))).toContain("Plan artifact may contain only one gate outcome");
        expect(() => replacePlanBase("# Plan\n", {
            continues: null,
            restorePoint: null,
            gate: null,
            sections: {...sections, problemStatement: "Body.\n\n## Injected\nOwned by model."},
            independentReviewEvidence: null,
        })).toThrow("cannot contain a first- or second-level heading");
    });
});

describe("TypeScript-owned Plan node rendering", () => {
    const base = "# Plan\n\n## Problem Statement\nBuild it.\n";

    test("renders fixed engineering nodes in canonical order from semantic records", () => {
        const withAudit = appendDecisionAuditRow(base, {
            phase: "plan-review",
            decision: "Keep errors explicit",
            classification: "Mechanical",
            principle: "P5",
            rationale: "Users need clear failures",
        });
        const withTasks = replaceImplementationTasks(withAudit, [{
            checked: false,
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            surfacedBy: "plan-eng-review",
            files: ["src/storage.ts", "test/storage.test.ts"],
            verify: "bun test test/storage.test.ts",
        }], null);
        const rendered = replaceFailureModes(withTasks, [{
            codePath: "create",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show error",
            userSees: "Clear error",
            test: "failure test",
        }]);

        expect(rendered).toContain(
            "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? |",
        );
        expect(rendered).toContain(
            "- [ ] **T1 (P1)** — storage — Handle failed writes\n" +
            "  - Surfaced by: plan-eng-review\n" +
            "  - Files: src/storage.ts, test/storage.test.ts\n" +
            "  - Verify: bun test test/storage.test.ts",
        );
        expect(rendered).toContain(
            "| 1 | plan-review | Keep errors explicit | Mechanical | P5 | Users need clear failures |",
        );
        expect(rendered.indexOf(FAILURE_MODES_HEADING))
            .toBeLessThan(rendered.indexOf(IMPLEMENTATION_TASKS_HEADING));
        expect(rendered.indexOf(IMPLEMENTATION_TASKS_HEADING))
            .toBeLessThan(rendered.indexOf(DECISION_AUDIT_TRAIL_HEADING));
        expect(checkPlanArtifactShape(rendered)).toEqual([]);
    });

    test("replaces owned nodes and assigns task and audit indexes", () => {
        const firstTasks = replaceImplementationTasks(base, [{
            checked: false,
            priority: "P3",
            component: "old",
            title: "Old task",
            surfacedBy: "plan-review",
            files: ["old.ts"],
            verify: "bun test old.test.ts",
        }], null);
        const replacedTasks = replaceImplementationTasks(firstTasks, [
            {
                checked: true,
                priority: "P1",
                component: "api",
                title: "First task",
                surfacedBy: "plan-eng-review",
                files: ["src/api.ts"],
                verify: "bun test test/api.test.ts",
            },
            {
                checked: false,
                priority: "P2",
                component: "ui",
                title: "Second task",
                surfacedBy: "plan-design-review",
                files: ["src/ui.ts"],
                verify: "bun test test/ui.test.ts",
            },
        ], null);
        const firstAudit = appendDecisionAuditRow(replacedTasks, {
            phase: "plan-review",
            decision: "First decision",
            classification: "Mechanical",
            principle: "P1",
            rationale: "First reason",
        });
        const secondAudit = appendDecisionAuditRow(firstAudit, {
            phase: "plan-eng-review",
            decision: "Second decision",
            classification: "Judgment",
            principle: "P2",
            rationale: "Second reason",
        });

        expect(secondAudit.match(/^## Implementation Tasks$/gm)).toHaveLength(1);
        expect(secondAudit).not.toContain("Old task");
        expect(extractImplementationTasks(secondAudit)?.tasks.map((task) => task.id))
            .toEqual(["T1", "T2"]);
        expect(extractDecisionAuditTrail(secondAudit)?.map((row) => row.index))
            .toEqual([1, 2]);
        expect(checkPlanArtifactShape(secondAudit)).toEqual([]);
    });

    test("renders one no-task placeholder", () => {
        const rendered = replaceImplementationTasks(
            base,
            [],
            "No new tasks from plan-eng-review.",
        );

        expect(rendered).toContain(
            "## Implementation Tasks\n\n_No new tasks from plan-eng-review._\n",
        );
        expect(extractImplementationTasks(rendered)).toEqual({
            tasks: [],
            placeholder: "No new tasks from plan-eng-review.",
        });
    });

    test("rejects semantic values that would break fixed Markdown grammar", () => {
        expect(() => replaceFailureModes(base, [])).toThrow(
            "Failure Modes requires at least one record",
        );
        expect(() => replaceFailureModes(base, [{
            codePath: "create|update",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show error",
            userSees: "Clear error",
            test: "failure test",
        }])).toThrow("must be one non-empty Markdown table cell");
        expect(() => replaceImplementationTasks(base, [], null)).toThrow(
            "Implementation Tasks requires tasks or one placeholder",
        );
        expect(() => replaceImplementationTasks(base, [], "bad\nplaceholder")).toThrow(
            "placeholder must be one non-empty plain line",
        );
        const task = {
            checked: false,
            priority: "P1" as const,
            component: "storage",
            title: "Handle writes",
            surfacedBy: "plan-eng-review",
            files: ["src/storage.ts"],
            verify: "bun test",
        };
        expect(() => replaceImplementationTasks(
            base,
            [{...task, component: "storage — cache"}],
            null,
        )).toThrow("component cannot contain an em dash");
        expect(() => replaceImplementationTasks(
            base,
            [{...task, files: ["src/storage,legacy.ts"]}],
            null,
        )).toThrow("file cannot contain a comma");
        expect(() => appendDecisionAuditRow(base, {
            phase: "plan-review",
            decision: "Invalid | decision",
            classification: "Mechanical",
            principle: "P5",
            rationale: "Reason",
        })).toThrow("must be one non-empty Markdown table cell");
    });
});
