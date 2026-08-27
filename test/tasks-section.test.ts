/**
 * @fileoverview 验证任务发射和聚合生成器的下游合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {
    genTasksSectionAggregate,
    genTasksSectionEmit,
} from "../scripts/resolvers/gen-tasks-section.ts";

// 任务生成器的标准输出夹具目录
const FIXTURES = join(import.meta.dir, "fixtures");

describe("TASKS_SECTION_EMIT generator", () => {
    const output = genTasksSectionEmit("plan-eng-review");

    test("matches the ground-truth fixture byte for byte", () => {
        const fixture = readFileSync(join(FIXTURES, "tasks-emit-plan-eng-review.txt"), "utf8");
        expect(output).toBe(fixture);
    });

    test("emits the Implementation Tasks heading", () => {
        expect(output).toContain("## Implementation Tasks");
    });

    test("preserves Files and Verify rows", () => {
        expect(output).toContain("- Files: <paths to touch>");
        expect(output).toContain("- Verify: <test command or manual check>");
    });

    test("includes verify and excludes effort in JSONL", () => {
        expect(output).toContain("verify:$verify");
        expect(output).not.toContain("effort");
    });

    test("binds every record to the exact selected plan basename", () => {
        expect(output).toContain('PLAN_BASE=$(basename -- "$PLAN_FILE")');
        expect(output).toContain('--arg plan "$PLAN_BASE"');
        expect(output).toContain("plan:$plan");
    });

    test("injects the phase into arguments and filenames", () => {
        expect(output).toContain("--arg phase 'plan-eng-review'");
        expect(output).toContain("tasks-plan-eng-review-$(date");
    });

    test("preserves the literal PARAX_ROOT placeholder", () => {
        expect(output).toContain("${PARAX_ROOT}/bin/parax-slug.ts");
    });

    test("rejects a missing phase name", () => {
        expect(() => genTasksSectionEmit()).toThrow();
    });

    test("uses the same plan-bound artifact for plan-review", () => {
        const planReview = genTasksSectionEmit("plan-review");
        expect(planReview).toContain("--arg phase 'plan-review'");
        expect(planReview).toContain("tasks-plan-review-$(date");
        expect(planReview).toContain('--arg plan "$PLAN_BASE"');
    });

    test("rejects an unsupported phase name", () => {
        expect(() => genTasksSectionEmit("plan-ceo-review")).toThrow();
    });

    test("wires plan-review task emission before ledger output", () => {
        const template = readFileSync(
            join(import.meta.dir, "..", "skills", "plan-review", "sections", "review-sections.md.tmpl"),
            "utf8",
        );
        const bodyEdits = template.indexOf("### 4.1 Edit plan body sections directly");
        const emission = template.indexOf("{{TASKS_SECTION_EMIT:plan-review}}");
        const ledger = template.indexOf("{{PARAX_REVIEW_LOG}}");
        expect(bodyEdits).toBeGreaterThanOrEqual(0);
        expect(emission).toBeGreaterThan(bodyEdits);
        expect(ledger).toBeGreaterThan(emission);

        const generated = readFileSync(
            join(import.meta.dir, "..", "skills", "plan-review", "sections", "review-sections.md"),
            "utf8",
        );
        const generatedBodyEdits = generated.indexOf("### 4.1 Edit plan body sections directly");
        const taskFile = generated.indexOf("tasks-plan-review-$(date");
        const ledgerWrite = generated.indexOf("### Ledger write");
        expect(taskFile).toBeGreaterThan(generatedBodyEdits);
        expect(ledgerWrite).toBeGreaterThan(taskFile);
    });
});

describe("TASKS_SECTION_AGGREGATE generator", () => {
    const output = genTasksSectionAggregate();

    test("matches the ground-truth fixture byte for byte", () => {
        const fixture = readFileSync(join(FIXTURES, "tasks-aggregate.txt"), "utf8");
        expect(output).toBe(fixture);
    });

    test("writes aggregate results into Implementation Tasks", () => {
        expect(output).toContain("## Implementation Tasks");
        expect(output).toContain("before the first existing of `## Decision Audit Trail`");
        expect(output).toContain("`## PARAX REVIEW REPORT`, or `## PARAX CASE REPORT`");
        expect(output).toContain("Never delete or move the audit trail, review report, or CASE headings");
    });

    test("keeps malformed-line tolerance, latest runs, and exact deduplication", () => {
        expect(output).toContain("jq -Rc 'fromjson? // empty'");
        expect(output).toContain('select(.kind == "phase-complete")');
        expect(output).toContain("max_by(.run_id)");
        expect(output).toContain("group_by([.component, .files_normalized, .title])");
        expect(output).toContain("source_id");
    });

    test("consumes only records for the exact selected plan", () => {
        expect(output).toContain('PLAN_BASE=$(basename -- "$PLAN_FILE")');
        expect(output).toContain('--arg plan "$PLAN_BASE"');
        expect(output).toContain(".plan == $plan");
    });

    test("renders Files and Verify rows", () => {
        expect(output).toContain("- Files:");
        expect(output).toContain("- Verify:");
    });

    test("preserves the literal PARAX_ROOT placeholder", () => {
        expect(output).toContain("${PARAX_ROOT}/bin/parax-slug.ts");
    });
});

describe("aggregate defensive behavior", () => {
    const aggregate = genTasksSectionAggregate();
    const emit = genTasksSectionEmit("plan-eng-review");
    const flatAggregate = aggregate.replace(/\s+/g, " ");

    test("distinguishes no tasks from unreadable task files", () => {
        expect(flatAggregate, "CORRUPT branch is missing").toContain("CORRUPT task list");
        expect(flatAggregate, "Corrupt tasks are not distinguished from no tasks")
            .toContain("This is NOT 'no tasks emitted'");
    });

    test("refuses to overwrite with malformed records", () => {
        expect(flatAggregate, "MALFORMED branch is missing").toContain("MALFORMED task record");
        expect(flatAggregate, "Malformed overwrite refusal is missing")
            .toContain("refusing to overwrite ## Implementation Tasks");
    });

    test("overwrites only for a real task list", () => {
        expect(aggregate, "OVERWRITE=1 branch is missing").toMatch(/OVERWRITE=1/);
        expect(aggregate, "OVERWRITE=0 branch is missing").toMatch(/OVERWRITE=0/);
        expect(flatAggregate, "Degraded aggregation does not preserve existing tasks")
            .toContain("leave any existing `## Implementation Tasks` section exactly as-is");
    });

    test("routes empty or unexpected aggregates to no overwrite", () => {
        expect(aggregate.replace(/\s+/g, " "), "Default case does not set OVERWRITE=0")
            .toMatch(/\*\)\s*OVERWRITE=0/);
    });

    test("carries verify from emission through aggregation", () => {
        expect(emit, "Emitter JSONL has no verify field").toContain("verify:$verify");
        expect(flatAggregate, "Aggregator does not render Verify").toContain("Verify: ");
    });
});
