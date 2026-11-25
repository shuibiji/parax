/**
 * @fileoverview 验证完成度审计的分组、计划相关性和截断规则
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genCompletionAudit} from "../scripts/resolvers/gen-review-completion-audit.ts";

// 评审与 Ship 使用的生产正文
const ROOT = join(import.meta.dir, "..");
const review = genCompletionAudit("review");
const ship = genCompletionAudit("ship");
const shipEntry = readFileSync(join(ROOT, "skills/ship/SKILL.md.tmpl"), "utf8");
const shipProduct = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
const shipCompletionSection = readFileSync(
    join(ROOT, "skills/ship/sections/plan-completion.md"),
    "utf8",
);

/**
 * 提取完成度审计的输出模板
 * @param text 完成度审计正文
 * @returns 围栏内的输出模板
 */
function template(text: string): string {
    const match = text.match(/```\nCOMPLETION AUDIT[\s\S]*?\n```/);
    if (!match) {
        throw new Error("Completion audit output template is missing");
    }
    return match[0];
}

describe("completion audit output groups", () => {
    for (const [name, text] of [["review", review], ["ship", ship]] as const) {
        test(`${name}: output template has a Test Items group`, () => {
            expect(template(text), `${name} output template has no Test Items group`)
                .toContain("## Test Items");
        });

        test(`${name}: output template has a Migration Items group`, () => {
            expect(template(text), `${name} output template has no Migration Items group`)
                .toContain("## Migration Items");
        });

        test(`${name}: keeps all four groups in the required order`, () => {
            const output = template(text);
            const implementation = output.indexOf("## Implementation Items");
            const tests = output.indexOf("## Test Items");
            const migration = output.indexOf("## Migration Items");
            const crossRepo = output.indexOf("## Cross-Repo / External Items");
            expect(implementation, "Implementation Items group is missing")
                .toBeGreaterThanOrEqual(0);
            expect(tests, "Test Items must follow Implementation Items")
                .toBeGreaterThan(implementation);
            expect(migration, "Migration Items must follow Test Items")
                .toBeGreaterThan(tests);
            expect(crossRepo, "Cross-Repo group must be last")
                .toBeGreaterThan(migration);
        });

        test(`${name}: maps TEST and MIGRATION classes to their groups`, () => {
            expect(text, `${name} does not map TEST to Test Items`)
                .toMatch(/`TEST`[^\n]{0,40}Test Items/);
            expect(text, `${name} does not map MIGRATION to Migration Items`)
                .toMatch(/`MIGRATION`[^\n]{0,40}Migration Items/);
        });
    }
});

describe("selected plan relevance validation", () => {
    test("Ship template uses the shared project-plan selection policy", () => {
        expect(shipEntry).toContain("{{PLAN_SELECTION_POLICY:standalone}}");
    });

    test("Ship reads the selected plan and checks request relevance", () => {
        const selection = shipProduct.indexOf("Confirm that the parsed Problem Statement and goal");
        const freeze = shipProduct.indexOf("Freeze these workflow values");
        expect(selection).toBeGreaterThan(-1);
        expect(freeze).toBeGreaterThan(selection);
        expect(shipProduct.replace(/\s+/g, " "))
            .toContain("Confirm that the parsed Problem Statement and goal match the current request or work");
    });

    test("a mismatched default follows the scoped no-plan action without listing unrelated candidates", () => {
        const flat = shipProduct.replace(/\s+/g, " ");
        expect(flat).toContain("If they do not match, treat the result as `NO_PLAN` and follow the no-plan action above; do not open the candidate list");
        expect(flat).toContain("`NO_PLAN` → continue in standalone mode; no plan-scoped checks apply");
        expect(flat).toContain("If this task explicitly requires a Plan and none is available, stop only its Plan-dependent steps");
    });

    test("completion audit uses only the frozen parent plan path", () => {
        for (const [source, text] of [
            ["resolver", ship],
            ["generated section", shipCompletionSection],
        ] as const) {
            expect(text, `${source} lost the frozen plan constraint`)
                .toContain("Use the frozen plan from the parent workflow");
            expect(text, `${source} asks the worker to read a generic plan.md`)
                .not.toContain("Read plan.md.");
        }
    });
});

describe("UNVERIFIABLE recommendation defaults", () => {
    for (const [name, text] of [["ship", ship]] as const) {
        test(`${name}: recommends Y for concrete and verifiable items`, () => {
            expect(text, `${name} has no recommendation basis for Y`)
                .toContain("concrete and easily verified");
        });

        test(`${name}: recommends N for critical-path items`, () => {
            expect(text, `${name} has no recommendation basis for N`)
                .toMatch(/critical[- ]path/i);
            expect(text, `${name} has no concrete critical-path example`)
                .toMatch(/auth[, ]/i);
        });
    }
});

describe("50-item completion audit limit", () => {
    const CONSUMERS = [
        "skills/ship/sections/plan-completion.md",
        "skills/review/sections/plan-completion.md",
    ];

    test("defines document order as the truncation order", () => {
        const text = genCompletionAudit("review");
        expect(text, "Plan-file order rule is missing")
            .toMatch(/in the order they appear in the plan file/i);
        expect(text, "Relevance re-ranking prohibition is missing")
            .toMatch(/never a relevance re-ranking/i);
    });

    test("explains that re-ranking makes the gate nondeterministic", () => {
        expect(genCompletionAudit("review"), "Re-ranking consequence is missing")
            .toMatch(/pass one run and block the next/i);
    });

    test("does not waive items beyond the first fifty", () => {
        const text = genCompletionAudit("review");
        expect(text, "Overflow waiver prohibition is missing")
            .toMatch(/overflow is NOT waived/i);
        expect(text, "Incomplete audit disclosure is missing")
            .toMatch(/audit is incomplete/i);
    });

    test.each(CONSUMERS)("generated product %s retains the truncation rule", (relativePath) => {
        const document = readFileSync(join(ROOT, relativePath), "utf8");
        expect(document, `${relativePath} has no document-order rule`)
            .toMatch(/in the order they appear in the plan file/i);
        expect(document, `${relativePath} retains the ambiguous top-50 wording`)
            .not.toContain("Showing top 50 of N");
    });
});
