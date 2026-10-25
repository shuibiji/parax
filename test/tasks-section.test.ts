/**
 * @fileoverview 验证阶段任务发射和聚合生成器只编排 TypeScript 生产命令
 */

import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {
    genPhaseTasksPublish,
    genTasksSectionAggregate,
    genTasksSectionEmit,
} from "../scripts/resolvers/gen-tasks-section.ts";

const ROOT = join(import.meta.dir, "..");

describe("TASKS_SECTION_EMIT generator", () => {
    const output = genTasksSectionEmit("plan-review");
    const publication = genPhaseTasksPublish("plan-review");

    test("states the same priority meaning for every planning phase", () => {
        expect(output.replace(/\s+/g, " ")).toContain("Task priorities describe implementation work: P1 must be resolved before release, P2 should land on this branch, and P3 is a follow-up TODO.");
    });

    test("stages closed semantic tasks and publishes the parsed durable node", () => {
        expect(output).toContain('"tasks": [');
        expect(output).toContain('"surfacedBy": "plan-review — specific finding text"');
        expect(output).toContain('"effortHuman": "~2h"');
        expect(output).toContain('"effortCc": "~45min"');
        expect(output).toContain("Human effort: ~2h");
        expect(output).toContain("Claude Code effort: ~45min");
        expect(output).toContain("parax-plan.ts replace-tasks");
        expect(output).not.toContain("parax-phase-tasks.ts publish");
        expect(publication).toContain(
            "parax-phase-tasks.ts publish 'plan-review' \"$PLAN_FILE\" \"$PLAN_FILE\"",
        );
    });

    test("leaves the JSONL path fields locking and publication to TypeScript", () => {
        expect(publication).toContain("tasks-plan-review-{YYYYMMDD}-{HHMMSS}.jsonl");
        expect(publication).toContain("strictly reads the supplied complete Plan task source");
        for (const forbidden of ["jq -nc", "TASKS_FILE=", "TASK_COUNT=", 'mv -- "$TASKS_TMP"', '>> "$TASKS_TMP"']) {
            expect(`${output}\n${publication}`, forbidden).not.toContain(forbidden);
        }
    });

    test("stages standalone design tasks through the shared Plan writer", () => {
        const design = genTasksSectionEmit("plan-design-review");
        expect(design).toContain('"surfacedBy": "plan-design-review — specific finding text"');
        expect(design).toContain('"effortHuman": "~2h"');
        expect(design).toContain('"effortCc": "~45min"');
        expect(design).toContain("Human effort: ~2h");
        expect(design).toContain("Claude Code effort: ~45min");
        expect(design).toContain("No new tasks from plan-design-review.");
        expect(design).toContain('parax-plan.ts replace-tasks \\\n  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT"');
        expect(design).toContain("stage exactly one fixed node");
        expect(design).not.toContain("parax-phase-tasks.ts publish");
        expect(design.replace(/\s+/g, " ")).toContain("Task priorities describe implementation work: P1 must be resolved before release, P2 should land on this branch, and P3 is a follow-up TODO. Design Review itself remains informational and does not become a Ship gate.");
    });

    test("publishes the design Plan node and strictly reads the returned artifact before cleanup", () => {
        const design = genPhaseTasksPublish("plan-design-review");
        expect(design).toContain(
            "parax-phase-tasks.ts publish 'plan-design-review' \"$PLAN_FILE\" \"$PLAN_FILE\"",
        );
        expect(design).toContain('parax-phase-tasks.ts read "$PHASE_TASKS_FILE") || exit $?');
        expect(design.indexOf('read "$PHASE_TASKS_FILE"'))
            .toBeLessThan(design.indexOf('remove IMPLEMENTATION_TASKS_INPUT'));
        expect(design).toContain("Display the exact task artifact path");
    });

    test.each(["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"])("describes reuse of the latest matching artifact for %s", (phase) => {
        const output = genPhaseTasksPublish(phase);
        expect(output).toContain("Only the latest artifact for the same Plan and phase can be reused");
        expect(output).toContain("full commit, branch, and complete task contents match");
        expect(output).toContain("phase, Plan, commit, current branch, and task count appear once in the file-level record");
        expect(output).toContain("even when its contents match an older artifact");
        expect(output).not.toContain("Multiple identical publication results stop with the shared publisher error.");
    });

    test.each(["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"])("%s describes source validation before filtering and real zero-task completion", (phase) => {
        const output = genPhaseTasksPublish(phase);
        expect(output).toContain("validates every `Surfaced by` source as a supported planning phase");
        expect(output).toContain("selects only this phase's tasks. Other valid phases are not rejected");
        expect(output).toContain("a filtered empty result\nis not proof that the phase actually finished with zero tasks");
        expect(output).toContain("Invalid planning sources are rejected");
    });

    test("supports the four planning review phases", () => {
        expect(genPhaseTasksPublish("plan-review")).toContain("publish 'plan-review'");
        expect(genPhaseTasksPublish("plan-design-review")).toContain("publish 'plan-design-review'");
        expect(genPhaseTasksPublish("plan-case-review")).toContain("publish 'plan-case-review'");
        expect(genPhaseTasksPublish("plan-case-review")).toContain('read "$PHASE_TASKS_FILE"');
        expect(genTasksSectionEmit("plan-case-review")).toContain("No new tasks from plan-case-review.");
        expect(() => genTasksSectionEmit()).toThrow();
        expect(() => genTasksSectionEmit("plan-ceo-review")).toThrow();
        expect(() => genPhaseTasksPublish("plan-ceo-review")).toThrow();
    });

    test("keeps Plan publication before deferred phase publication", () => {
        const template = readFileSync(
            join(ROOT, "skills", "plan-review", "sections", "review-sections.md.tmpl"),
            "utf8",
        );
        const generated = readFileSync(
            join(ROOT, "skills", "plan-review", "sections", "review-sections.md"),
            "utf8",
        );
        expect(template.indexOf("{{TASKS_SECTION_EMIT:plan-review}}"))
            .toBeLessThan(template.indexOf('publish-revision "$PLAN_FILE"'));
        expect(generated.indexOf('publish-revision "$PLAN_FILE"'))
            .toBeLessThan(generated.indexOf("parax-phase-tasks.ts publish 'plan-review'"));
    });
});

describe("TASKS_SECTION_AGGREGATE generator", () => {
    const output = genTasksSectionAggregate();

    test("publishes and reads current applicable phases before aggregation", () => {
        expect(output).toContain("AUTOPLAN_PHASES=(plan-review plan-case-review plan-eng-review)");
        expect(output).toContain("AUTOPLAN_PHASES=(plan-review plan-design-review plan-case-review plan-eng-review)");
        expect(output).toContain('if [ "$UI_SCOPE" = "yes" ]; then');
        expect(output).toContain('for PHASE in "${AUTOPLAN_PHASES[@]}"');
        expect(output).toContain('replace-tasks "$PLAN_TEMP" "$PHASE_INPUT"');
        expect(output).toContain('publish "$PHASE" "$PLAN_FILE" "$PLAN_TEMP"');
        expect(output).toContain('read "$PHASE_TASKS_FILE" || exit $?');
        expect(output).toContain('aggregate-staged "$PLAN_FILE" "$PLAN_TEMP" "${AUTOPLAN_PHASES[@]}"');
        expect(output.indexOf("ERROR: missing current phase input")).toBeLessThan(output.indexOf("parax-phase-tasks.ts publish"));
        expect(output).toContain("DESIGN_REVIEW_TASKS_INPUT=none");
    });

    test("leaves JSONL discovery parsing and Plan rendering to TypeScript", () => {
        for (const forbidden of [
            "find \"$TASKS_DIR\"",
            "jq -R",
            "grep -c",
            "awk '",
            "sed '",
            "TASK_FILES=",
            "COMMITS_RECENT=",
            "AGG=$(",
            "AUTOPLAN_TASKS_INPUT",
        ]) {
            expect(output, forbidden).not.toContain(forbidden);
        }
    });

    test("keeps failed publication and aggregation diagnostic inputs", () => {
        const normalized = output.replace(/\s+/g, " ");
        expect(normalized).toContain("reads the published phase JSONL family");
        expect(normalized).toContain("leaves every retained semantic input and `PLAN_TEMP` available");
        expect(normalized).toContain("does not construct JSONL or Markdown in shell");
    });
});
