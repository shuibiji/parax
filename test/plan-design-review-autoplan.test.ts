/**
 * @fileoverview 验证 Autoplan 条件设计评审阶段的顺序和产物边界
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const FILES = [
    "skills/autoplan/SKILL.md.tmpl",
    "skills/autoplan/SKILL.md",
] as const;

const PHASES = [
    "## Phase 0 — Intake",
    "## Phase 1 — plan-review (inline + auto-decide)",
    "## Phase 2 — plan-design-review (conditional, inline + auto-decide)",
    "## Phase 3 — plan-eng-review (inline + auto-decide)",
    "## Phase 4 — Final Approval Gate (user decides)",
] as const;

const MARKERS = [
    "**Phase 1 complete.**",
    "**Phase 2 complete.**",
    "**Phase 3 complete.**",
    "**Phase 4 complete.**",
] as const;

/**
 * 读取并确认 Autoplan 产物
 * @param relativePath 产物相对路径
 * @returns 产物正文
 */
function read(relativePath: string): string {
    const path = join(ROOT, relativePath);
    expect(existsSync(path), `missing Autoplan product: ${relativePath}`).toBe(true);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/**
 * 检查 Autoplan 阶段和完成标记顺序
 * @param text Autoplan 正文
 * @returns 顺序问题
 */
function orderingProblems(text: string): string[] {
    const problems: string[] = [];
    const headings = PHASES.map((heading) => text.indexOf(heading));
    for (const [index, at] of headings.entries()) {
        if (at < 0) {
            problems.push(`missing phase heading: ${PHASES[index]}`);
        }
        if (index > 0 && at >= 0 && headings[index - 1]! >= at) {
            problems.push(`phase order broken before: ${PHASES[index]}`);
        }
    }
    const markers = MARKERS.map((marker) => text.indexOf(marker));
    for (const [index, at] of markers.entries()) {
        if (at < 0) {
            problems.push(`missing phase marker: ${MARKERS[index]}`);
        }
        if (index > 0 && at >= 0 && markers[index - 1]! >= at) {
            problems.push(`marker order broken before: ${MARKERS[index]}`);
        }
    }
    return problems;
}

describe("Autoplan conditional design phase", () => {
    for (const rel of FILES) {
        test(`${rel} has fixed Phase 0 through Phase 4 ordering`, () => {
            expect(orderingProblems(read(rel))).toEqual([]);
        });

        test(`${rel} loads design review only for UI scope and records a no-UI skip`, () => {
            const text = read(rel).replace(/\s+/g, " ");
            expect(/detect UI scope/i.test(text), "Autoplan does not detect UI scope").toBe(true);
            expect(
                text.includes("${PARAX_ROOT}/skills/plan-design-review/SKILL.md"),
                "Autoplan does not load plan-design-review",
            ).toBe(true);
            expect(
                /UI scope[\s\S]{0,500}run Phase 2/i.test(text),
                "UI scope does not enter Phase 2",
            ).toBe(true);
            expect(
                /no UI scope[\s\S]{0,500}Phase 2 skipped/i.test(text),
                "no-UI scope has no Phase 2 skip marker",
            ).toBe(true);
            expect(
                /Phase 2 skipped[\s\S]{0,300}no design review record/i.test(text),
                "the no-UI skip does not forbid a fake design row",
            ).toBe(true);
        });

        test(`${rel} keeps plan-case-review outside every Autoplan phase`, () => {
            const text = read(rel);
            expect(text).not.toMatch(/^## Phase \d+.*plan-case-review/im);
            expect(
                text.includes("plan-case-review remains the next independent required-plan stage"),
                "Autoplan does not preserve the plan-case-review handoff boundary",
            ).toBe(true);
            expect(
                /Do not run \/plan-case-review|does not generate CASE/i.test(text),
                "Autoplan does not explicitly forbid internal CASE generation",
            ).toBe(true);
        });

        test(`${rel} runs Design before Eng and reruns both after a design override`, () => {
            const text = read(rel).replace(/\s+/g, " ");
            expect(
                /plan-review[^\n]{0,200}plan-design-review[^\n]{0,200}plan-eng-review/i.test(text),
                "the declared review order is not Plan then Design then Eng",
            ).toBe(true);
            expect(
                /design override[\s\S]{0,500}Phase 2[\s\S]{0,500}Phase 3/i.test(text),
                "a design override does not rerun Design and Eng",
            ).toBe(true);
        });

        test(`${rel} includes final design evidence in the typed approval transaction`, () => {
            const text = read(rel).replace(/\s+/g, " ");
            const approval = text.indexOf("On **A** or **B");
            const designInput = text.indexOf(
                "When UI Phase 2 ran, replace `designReview:null`",
                approval,
            );
            const transaction = text.indexOf("parax-review-log.ts write-autoplan", designInput);
            expect(approval, "terminal A/B approval hook is missing").toBeGreaterThanOrEqual(0);
            expect(
                designInput > approval,
                "terminal approval does not prepare the design review input",
            ).toBe(true);
            expect(
                transaction > designInput,
                "design evidence is not published by the typed Review Ledger transaction",
            ).toBe(true);
            expect(text).toContain("four required review and voice rows plus the optional design row");
            expect(
                /C \/ D \/ E[\s\S]{0,250}log nothing/i.test(text),
                "non-terminal choices are not forbidden from writing final rows",
            ).toBe(true);
            expect(/Phase 2 ran|UI scope/i.test(text), "design row is not conditional on UI Phase 2").toBe(true);
        });

        test(`${rel} publishes and consumes retained phase tasks but never writes the review report`, () => {
            const text = read(rel);
            const hasTaskAggregator = rel.endsWith(".tmpl")
                ? text.includes("{{TASKS_SECTION_AGGREGATE}}")
                : text.includes("parax-phase-tasks.ts aggregate-staged")
                    && text.includes("parax-plan.ts replace-tasks")
                    && !text.includes("AUTOPLAN_TASKS_INPUT");
            expect(
                hasTaskAggregator,
                "Autoplan does not consume retained phase task inputs through JSONL",
            ).toBe(true);
            const phase1Start = text.indexOf("## Phase 1 — plan-review");
            const phase2Start = text.indexOf("## Phase 2 — plan-design-review");
            const phase1 = text.slice(phase1Start, phase2Start);
            expect(phase1).toContain("PLAN_REVIEW_TASKS_INPUT");
            expect(phase1).toContain("does not publish JSONL");
            const aggregation = rel.endsWith(".tmpl")
                ? text.indexOf("{{TASKS_SECTION_AGGREGATE}}")
                : text.indexOf("parax-phase-tasks.ts aggregate-staged");
            const durableSnapshot = text.indexOf('read-published "$PLAN_FILE"', aggregation);
            expect(durableSnapshot).toBeGreaterThan(-1);
            expect(aggregation).toBeGreaterThan(-1);
            expect(aggregation).toBeLessThan(durableSnapshot);
            if (!rel.endsWith(".tmpl")) {
                const phasePublication = text.indexOf("parax-phase-tasks.ts publish");
                expect(phasePublication).toBeGreaterThan(-1);
                expect(phasePublication).toBeLessThan(aggregation);
            }
            expect(
                text.includes("Autoplan writes no `## PARAX REVIEW REPORT`"),
                "Autoplan does not preserve the no-report contract",
            ).toBe(true);
            expect(text).not.toContain("parax-plan.ts replace-review-report");
        });
    }

    test("the ordering guard rejects a missing conditional design phase", () => {
        const source = read("skills/autoplan/SKILL.md.tmpl");
        const heading = PHASES[2];
        const mutated = source.replace(heading, "## Design review omitted");
        expect(mutated, "mutation did not reach the Autoplan template").not.toBe(source);
        expect(orderingProblems(mutated)).toContain(`missing phase heading: ${heading}`);
    });

    test("the ordering guard rejects moving Eng before Design", () => {
        const source = read("skills/autoplan/SKILL.md.tmpl");
        const design = PHASES[2];
        const eng = PHASES[3];
        const mutated = source
            .replace(design, "## TEMP DESIGN PHASE")
            .replace(eng, design)
            .replace("## TEMP DESIGN PHASE", eng);
        expect(mutated, "mutation did not reorder the Autoplan phases").not.toBe(source);
        expect(orderingProblems(mutated).length).toBeGreaterThan(0);
    });
});
