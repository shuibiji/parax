/**
 * @fileoverview 验证计划中的评审与 CASE 生成章节顺序
 */
import {describe, expect, test} from "bun:test";
import {
    CASE_REPORT_HEADING,
    ENG_FAILURE_MODES_HEADING,
    FAILURE_MODES_HEADING,
    IMPLEMENTATION_TASKS_HEADING,
    REVIEW_REPORT_HEADING,
    checkPlanArtifactShape,
    extractCaseReport,
    extractEngFailureModes,
    extractFailureModes,
    extractImplementationTasks,
    extractPlanBase,
    replaceCaseReport,
    replaceEngFailureModes,
    replaceFailureModes,
    replaceImplementationTasks,
    replacePlanBase,
    replacePlanRestorePoint,
    replaceReviewReport,
    updatePlanBase,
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
     * 验证独立复核章节保持唯一
     */
    test("reports duplicate independent evidence", () => {
        const malformed = [
            "# Plan",
            "",
            "## Problem Statement",
            "Build the requirement.",
            "",
            "## Independent Review Evidence",
            "First review.",
            "",
            "## Independent Review Evidence",
            "Second review.",
            "",
            "## Approaches Considered",
            "Compare two directions.",
            "",
        ].join("\n");

        expect(checkPlanArtifactShape(malformed)).toEqual([
            "Independent Review Evidence appears 2 times",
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
            "## Implementation Tasks",
            "- [ ] **T1 (P1)** — storage — Handle failures",
            "  - Surfaced by: plan-review — Failure found",
            "  - Human effort: ~2h",
            "  - Claude Code effort: ~45min",
            "  - Files: src/storage.ts",
            "  - Verify: bun test test/storage.test.ts",
            "",
            "## Failure Modes",
            "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |",
            "|-----------|-------------------|----------|---------------|-----------|-------|---------|",
            "| create | Storage fails | yes | Show error | Clear error | failure test | yes |",
            "",
            "## Failure Modes",
            "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |",
            "|-----------|-------------------|----------|---------------|-----------|-------|---------|",
            "| update | Storage fails | yes | Show error | Clear error | failure test | partial |",
            "",
        ].join("\n");

        expect(checkPlanArtifactShape(malformed)).toEqual([
            "Failure Modes appears 2 times",
            "Implementation Tasks must follow Failure Modes",
        ]);
    });

    /**
     * 验证设计章节顺序和四列表格边界
     */
    test("reports reordered design evidence and malformed mockup columns", () => {
        const malformed = [
            "# Plan",
            "",
            "## Approved Mockups",
            "",
            "| Screen/Section | Mockup Path | Direction | Notes |",
            "|----------------|-------------|-----------|-------|",
            "| Home | /mockup.png | Direct | Keep hierarchy |",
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
            "Approved Mockups must follow Approved Design Direction",
        ]);
        const wrongHeader = malformed.replace("| Direction | Notes |", "| Direction | Constraints |");
        expect(wrongHeader).not.toBe(malformed);
        expect(checkPlanArtifactShape(wrongHeader)).toEqual([
            "Approved Mockups must follow Approved Design Direction",
            "Approved Mockups must start with the fixed four-column table",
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
        "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |",
        "|-----------|-------------------|----------|---------------|-----------|-------|---------|",
        "| create | Storage fails | yes | Show an error | Clear error | failure test | partial |",
        "",
        IMPLEMENTATION_TASKS_HEADING,
        "- [ ] **T1 (P1)** — storage — Handle failed writes",
        "  - Surfaced by: plan-eng-review — Storage can fail",
        "  - Human effort: ~2h",
        "  - Claude Code effort: ~45min",
        "  - Files: src/storage.ts",
        "  - Verify: bun test test/storage.test.ts",
        "",
    ].join("\n");

    test("parses the fixed Failure Modes and Implementation Tasks bodies", () => {
        expect(checkPlanArtifactShape(body)).toEqual([]);
        expect(extractFailureModes(body)).toEqual([{
            codePath: "create",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show an error",
            userSees: "Clear error",
            test: "failure test",
            logged: "partial",
        }]);
        expect(extractImplementationTasks(body)?.tasks).toEqual([{
            id: "T1",
            checked: false,
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            surfacedBy: "plan-eng-review — Storage can fail",
            effortHuman: "~2h",
            effortCc: "~45min",
            files: ["src/storage.ts"],
            verify: "bun test test/storage.test.ts",
        }]);
    });

    test("allows the optional review-owned nodes to be absent", () => {
        const plan = "# Plan\n\n## Problem Statement\nBuild it.\n";
        expect(extractFailureModes(plan)).toBeNull();
        expect(extractEngFailureModes(plan)).toBeNull();
        expect(extractImplementationTasks(plan)).toBeNull();
        expect(checkPlanArtifactShape(plan)).toEqual([]);
    });

    test("parses the fixed five-column Eng Review Failure Modes body", () => {
        const engTable = [
            ENG_FAILURE_MODES_HEADING,
            "| CODE PATH | WHAT CAN GO WRONG | TEST? | ERROR HANDLING? | USER SEES |",
            "|-----------|-------------------|-------|-----------------|-----------|",
            "| sync | Stale cache is served | no | no | silent |",
            "",
        ].join("\n");
        const withEng = body.replace(`${IMPLEMENTATION_TASKS_HEADING}\n`, `${engTable}\n${IMPLEMENTATION_TASKS_HEADING}\n`);
        expect(checkPlanArtifactShape(withEng)).toEqual([]);
        expect(extractEngFailureModes(withEng)).toEqual([{
            codePath: "sync",
            failure: "Stale cache is served",
            test: "no",
            errorHandling: "no",
            userSees: "silent",
        }]);

        const mutations = [
            withEng.replace("| TEST? | ERROR HANDLING? |", "| TESTED? | ERROR HANDLING? |"),
            withEng.replace("| no | no | silent |", "| partial | no | silent |"),
            withEng.replace("| no | no | silent |", "| no | partial | silent |"),
            withEng.replace("| no | no | silent |", "| no | no | loud |"),
            withEng.replace("| sync | Stale", "|sync | Stale"),
        ];
        for (const mutation of mutations) {
            expect(mutation, "Plan node mutation did not change the fixture").not.toBe(withEng);
            expect(checkPlanArtifactShape(mutation).length).toBeGreaterThan(0);
        }
        const reordered = body.replace(FAILURE_MODES_HEADING, `${engTable}\n${FAILURE_MODES_HEADING}`);
        expect(checkPlanArtifactShape(reordered)).toContain(
            "Eng Review Failure Modes must follow Failure Modes",
        );
    });

    test("rejects any preamble before task records, including the retired Scope and Synthesized lines", () => {
        for (const preamble of [
            "**Scope:** 1 task · 1 P1 / 0 P2 / 0 P3 · 1 file touched",
            "Synthesized from this review's findings.",
        ]) {
            const withPreamble = body.replace(
                `${IMPLEMENTATION_TASKS_HEADING}\n`,
                `${IMPLEMENTATION_TASKS_HEADING}\n${preamble}\n\n`,
            );
            expect(withPreamble).not.toBe(body);
            expect(checkPlanArtifactShape(withPreamble)).toContain(
                "Implementation Tasks contains an unknown preamble",
            );
        }
    });

    test("rejects malformed table headers and task records", () => {
        const currentFailureModesTable = [
            "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |",
            "|-----------|-------------------|----------|---------------|-----------|-------|---------|",
            "| create | Storage fails | yes | Show an error | Clear error | failure test | partial |",
        ].join("\n");
        const oldFailureModesTable = [
            "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? |",
            "|-----------|-------------------|----------|---------------|-----------|-------|",
            "| create | Storage fails | yes | Show an error | Clear error | failure test |",
        ].join("\n");
        const mutations = [
            body.replace("| CODE PATH | WHAT CAN GO WRONG |", "| PATH | FAILURE |"),
            body.replace("| create | Storage fails | yes |", "| create | Storage fails | maybe |"),
            body.replace("failure test | partial |", "failure test | maybe |"),
            body.replace(currentFailureModesTable, oldFailureModesTable),
            body.replace("- [ ] **T1 (P1)**", "- [X] **T1 (P1)**"),
            body.replace("  - Human effort: ~2h", "  - Human effort: S"),
            body.replace("  - Human effort: ~2h", "  - Human effort: ~0h"),
            body.replace("  - Human effort: ~2h", "  - Human effort: ~01h"),
            body.replace("  - Human effort: ~2h", "  - Human effort: ~1.5h"),
            body.replace("  - Human effort: ~2h", "  - Human effort: 2h"),
            body.replace("  - Human effort: ~2h", "  - Human effort: ~2mo"),
            body.replace("  - Claude Code effort: ~45min\n", ""),
            body.replace("  - Files: src/storage.ts", "  - Files: src/storage.ts,test/storage.test.ts"),
            body.replace("  - Verify: bun test test/storage.test.ts", "  - Check: bun test test/storage.test.ts"),
        ];
        for (const mutation of mutations) {
            expect(mutation, "Plan node mutation did not change the fixture").not.toBe(body);
            expect(checkPlanArtifactShape(mutation).length).toBeGreaterThan(0);
        }
    });

    test("accepts one explicit no-task placeholder but rejects arbitrary task prose", () => {
        const withoutTasks = body.replace(
            /## Implementation Tasks[\s\S]*$/,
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
        approachesConsidered: "Compare typed and ad hoc writers.",
        recommendedApproach: "Use the typed writer.",
        risksAndDrawbacks: "Strict input rejects malformed drafts.",
        dependencies: "None.",
        openQuestions: null,
        successCriteria: "The writer round-trips every semantic field.",
        distributionPlan: "Ship the generated Claude and Codex Skills.",
        nextSteps: "Run the planning review chain.",
    };

    test("renders metadata, optional sections, and evidence in fixed order", () => {
        const rendered = replacePlanBase("# Plan\n", {
            supersedes: "tester-main-plan-20260820-000000.md",
            restorePoint: "/state/tester-main-autoplan-restore-20260820-000001.md",
            sections,
            independentReviewEvidence: "The outside voice challenged one premise.",
        });

        expect(rendered).toBe([
            "# Plan",
            "",
            "Supersedes: tester-main-plan-20260820-000000.md",
            "",
            "<!-- /autoplan restore point: /state/tester-main-autoplan-restore-20260820-000001.md -->",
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
            "## Independent Review Evidence",
            "",
            "The outside voice challenged one premise.",
            "",
            "## Approaches Considered",
            "",
            "Compare typed and ad hoc writers.",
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
            "## Success Criteria",
            "",
            "The writer round-trips every semantic field.",
            "",
            "## Distribution Plan",
            "",
            "Ship the generated Claude and Codex Skills.",
            "",
            "## Next Steps",
            "",
            "Run the planning review chain.",
            "",
        ].join("\n"));
        expect(extractPlanBase(rendered)).toEqual({
            supersedes: "tester-main-plan-20260820-000000.md",
            restorePoint: "/state/tester-main-autoplan-restore-20260820-000001.md",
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
            supersedes: null,
            restorePoint: null,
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
            supersedes: null,
            restorePoint: null,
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

    test("updates only supplied base nodes and inserts missing nodes in fixed order", () => {
        const initial = replaceReviewReport(
            replaceImplementationTasks(
                replacePlanBase("# Plan\n", {
                    supersedes: "tester-main-plan-20260820-000000.md",
                    restorePoint: "/state/tester-main-autoplan-restore-20260820-000001.md",
                    sections,
                    independentReviewEvidence: null,
                }),
                [],
                "No new tasks from plan-review.",
            ),
            "NO UNRESOLVED DECISIONS",
        );

        const updated = updatePlanBase(initial, {
            problemStatement: "Build the revised reliable flow.",
            constraints: "Keep the existing publication boundary.",
            independentReviewEvidence: "The independent check confirmed the boundary.",
        });
        const parsed = extractPlanBase(updated);

        expect(parsed.supersedes).toBe("tester-main-plan-20260820-000000.md");
        expect(parsed.restorePoint).toBe(
            "/state/tester-main-autoplan-restore-20260820-000001.md",
        );
        expect(parsed.sections.problemStatement).toBe("Build the revised reliable flow.");
        expect(parsed.sections.motivation).toBe("Users need deterministic state.");
        expect(parsed.sections.constraints).toBe("Keep the existing publication boundary.");
        expect(parsed.sections.nonGoals).toBeNull();
        expect(parsed.independentReviewEvidence).toBe(
            "The independent check confirmed the boundary.",
        );
        expect(updated).not.toContain("Build a reliable flow.");
        expect(updated.indexOf("## Constraints"))
            .toBeLessThan(updated.indexOf("## Narrowest Wedge"));
        expect(extractImplementationTasks(updated)).toEqual({
            tasks: [],
            placeholder: "No new tasks from plan-review.",
        });
        expect(updated).toContain(
            "## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS",
        );
        expect(checkPlanArtifactShape(updated)).toEqual([]);
    });

    test("rejects invalid partial base update bodies", () => {
        const plan = "# Plan\n\n## Problem Statement\nBuild it.\n";
        expect(() => updatePlanBase(
            plan,
            {problemStatement: "Revised body.\n\n## Injected\nInvalid."},
        )).toThrow("cannot contain a first- or second-level heading");
        expect(() => updatePlanBase(
            plan,
            {problemStatement: null as never},
        )).toThrow("must be a non-empty string");
    });

    test("rejects unknown or model-owned fixed structure", () => {
        expect(checkPlanArtifactShape("# Plan\n\n## Unknown\nValue.\n")).toContain(
            "unknown Plan section: ## Unknown",
        );
        expect(() => replacePlanBase("# Plan\n", {
            supersedes: null,
            restorePoint: null,
            sections: {...sections, problemStatement: "Body.\n\n## Injected\nOwned by model."},
            independentReviewEvidence: null,
        })).toThrow("cannot contain a first- or second-level heading");
    });
});

describe("TypeScript-owned Plan node rendering", () => {
    const base = "# Plan\n\n## Problem Statement\nBuild it.\n";

    test("renders fixed engineering nodes in canonical order from semantic records", () => {
        const withTasks = replaceImplementationTasks(base, [{
            checked: false,
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            surfacedBy: "plan-eng-review",
            effortHuman: "~2h",
            effortCc: "~45min",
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
            logged: "partial",
        }]);

        expect(rendered).toContain(
            "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |",
        );
        expect(rendered).toContain(
            "- [ ] **T1 (P1)** — storage — Handle failed writes\n" +
            "  - Surfaced by: plan-eng-review\n" +
            "  - Human effort: ~2h\n" +
            "  - Claude Code effort: ~45min\n" +
            "  - Files: src/storage.ts, test/storage.test.ts\n" +
            "  - Verify: bun test test/storage.test.ts",
        );
        expect(rendered.indexOf(FAILURE_MODES_HEADING))
            .toBeLessThan(rendered.indexOf(IMPLEMENTATION_TASKS_HEADING));
        expect(checkPlanArtifactShape(rendered)).toEqual([]);
    });

    test("replaces the owned task node and assigns task indexes", () => {
        const firstTasks = replaceImplementationTasks(base, [{
            checked: false,
            priority: "P3",
            component: "old",
            title: "Old task",
            surfacedBy: "plan-review",
            effortHuman: "~15min",
            effortCc: "~10min",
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
                effortHuman: "~1h",
                effortCc: "~10min",
                files: ["src/api.ts"],
                verify: "bun test test/api.test.ts",
            },
            {
                checked: false,
                priority: "P2",
                component: "ui",
                title: "Second task",
                surfacedBy: "plan-design-review",
                effortHuman: "~1h",
                effortCc: "~10min",
                files: ["src/ui.ts"],
                verify: "bun test test/ui.test.ts",
            },
        ], null);
        expect(replacedTasks.match(/^## Implementation Tasks$/gm)).toHaveLength(1);
        expect(replacedTasks).not.toContain("Old task");
        expect(extractImplementationTasks(replacedTasks)?.tasks.map((task) => task.id))
            .toEqual(["T1", "T2"]);
        expect(checkPlanArtifactShape(replacedTasks)).toEqual([]);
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

    test("removes the Failure Modes node for empty records", () => {
        const withFailureModes = replaceFailureModes(base, [{
            codePath: "create",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show error",
            userSees: "Clear error",
            test: "failure test",
            logged: "partial",
        }]);
        expect(extractFailureModes(withFailureModes)).toHaveLength(1);
        expect(replaceFailureModes(withFailureModes, [])).toBe(base);
        expect(replaceFailureModes(base, [])).toBe(base);
    });

    test("renders the Eng Review Failure Modes node between Failure Modes and Implementation Tasks", () => {
        const withNeighbors = replaceFailureModes(
            replaceImplementationTasks(base, [], "No new tasks from plan-eng-review."),
            [{
                codePath: "create",
                failure: "Storage fails",
                rescued: "yes",
                rescueAction: "Show error",
                userSees: "Clear error",
                test: "failure test",
                logged: "partial",
            }],
        );
        const rendered = replaceEngFailureModes(withNeighbors, [{
            codePath: "create",
            failure: "Storage times out",
            test: "yes",
            errorHandling: "yes",
            userSees: "clear",
        }]);

        expect(rendered).toContain([
            ENG_FAILURE_MODES_HEADING,
            "",
            "| CODE PATH | WHAT CAN GO WRONG | TEST? | ERROR HANDLING? | USER SEES |",
            "|-----------|-------------------|-------|-----------------|-----------|",
            "| create | Storage times out | yes | yes | clear |",
        ].join("\n"));
        expect(rendered.indexOf(FAILURE_MODES_HEADING))
            .toBeLessThan(rendered.indexOf(ENG_FAILURE_MODES_HEADING));
        expect(rendered.indexOf(ENG_FAILURE_MODES_HEADING))
            .toBeLessThan(rendered.indexOf(IMPLEMENTATION_TASKS_HEADING));
        expect(checkPlanArtifactShape(rendered)).toEqual([]);
    });

    test("replaces the Eng Review Failure Modes node as a whole and removes it for empty records", () => {
        const first = replaceEngFailureModes(base, [{
            codePath: "create",
            failure: "Storage times out",
            test: "yes",
            errorHandling: "yes",
            userSees: "clear",
        }]);
        const second = replaceEngFailureModes(first, [{
            codePath: "sync",
            failure: "Stale cache is served",
            test: "no",
            errorHandling: "no",
            userSees: "silent",
        }]);

        expect(second.match(/^## Eng Review Failure Modes$/gm)).toHaveLength(1);
        expect(second).not.toContain("Storage times out");
        expect(extractEngFailureModes(second)).toEqual([{
            codePath: "sync",
            failure: "Stale cache is served",
            test: "no",
            errorHandling: "no",
            userSees: "silent",
        }]);
        expect(replaceEngFailureModes(second, [])).toBe(base);
        expect(replaceEngFailureModes(base, [])).toBe(base);
    });

    test("keeps the Eng Review Failure Modes node when other writers rewrite the Plan", () => {
        const engRows = [{
            codePath: "create",
            failure: "Storage times out",
            test: "no" as const,
            errorHandling: "no" as const,
            userSees: "silent" as const,
        }];
        const withEng = replaceEngFailureModes(base, engRows);
        const rewritten = replaceReviewReport(
            updatePlanBase(
                replacePlanBase(
                    replaceImplementationTasks(
                        replaceFailureModes(withEng, [{
                            codePath: "create",
                            failure: "Storage fails",
                            rescued: "yes",
                            rescueAction: "Show error",
                            userSees: "Clear error",
                            test: "failure test",
                            logged: "partial",
                        }]),
                        [],
                        "No new tasks from plan-review.",
                    ),
                    {...extractPlanBase(withEng)},
                ),
                {motivation: "Keep every review-owned node."},
            ),
            "NO UNRESOLVED DECISIONS",
        );

        expect(extractEngFailureModes(rewritten)).toEqual(engRows);
        expect(rewritten.match(/^## Eng Review Failure Modes$/gm)).toHaveLength(1);
        expect(checkPlanArtifactShape(rewritten)).toEqual([]);
    });

    test("rejects semantic values that would break fixed Markdown grammar", () => {
        expect(() => replaceFailureModes(base, [{
            codePath: "create|update",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show error",
            userSees: "Clear error",
            test: "failure test",
            logged: "partial",
        }])).toThrow("must be one non-empty Markdown table cell");
        expect(() => replaceFailureModes(base, [{
            codePath: "create",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show error",
            userSees: "Clear error",
            test: "failure test",
            logged: "maybe" as never,
        }])).toThrow("invalid logged value");
        const engRow = {
            codePath: "create",
            failure: "Storage times out",
            test: "yes" as const,
            errorHandling: "yes" as const,
            userSees: "clear" as const,
        };
        expect(() => replaceEngFailureModes(base, [{...engRow, test: "partial" as never}]))
            .toThrow("invalid test value");
        expect(() => replaceEngFailureModes(base, [{...engRow, errorHandling: "maybe" as never}]))
            .toThrow("invalid errorHandling value");
        expect(() => replaceEngFailureModes(base, [{...engRow, userSees: "loud" as never}]))
            .toThrow("invalid userSees value");
        expect(() => replaceEngFailureModes(base, [{...engRow, codePath: "create|update"}]))
            .toThrow("must be one non-empty Markdown table cell");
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
            effortHuman: "~2h" as const,
            effortCc: "~45min" as const,
            files: ["src/storage.ts"],
            verify: "bun test",
        };
        for (const effort of ["S", "~0h", "~01h", "~1.5h", "2h", "~2mo"]) {
            expect(() => replaceImplementationTasks(
                base,
                [{...task, effortHuman: effort as never}],
                null,
            )).toThrow("invalid human effort");
        }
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
    });
});
