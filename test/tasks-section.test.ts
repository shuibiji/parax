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
    const output = genTasksSectionEmit("plan-eng-review");
    const publication = genPhaseTasksPublish("plan-eng-review");

    test("stages closed semantic tasks and publishes the parsed durable node", () => {
        expect(output).toContain('"tasks": [');
        expect(output).toContain('"surfacedBy": "plan-eng-review — specific finding text"');
        expect(output).toContain("parax-plan.ts replace-tasks");
        expect(output).not.toContain("parax-phase-tasks.ts publish");
        expect(publication).toContain("parax-phase-tasks.ts publish 'plan-eng-review' \"$PLAN_FILE\"");
    });

    test("leaves the JSONL path fields locking and publication to TypeScript", () => {
        expect(publication).toContain("tasks-plan-eng-review-{YYYYMMDD}-{HHMMSS}.jsonl");
        expect(publication).toContain("strictly re-reads the exact durable Plan");
        for (const forbidden of ["jq -nc", "TASKS_FILE=", "TASK_COUNT=", 'mv -- "$TASKS_TMP"', '>> "$TASKS_TMP"']) {
            expect(`${output}\n${publication}`, forbidden).not.toContain(forbidden);
        }
    });

    test("supports only the three existing review phases", () => {
        expect(genPhaseTasksPublish("plan-review")).toContain("publish 'plan-review'");
        expect(genPhaseTasksPublish("design-review")).toContain("publish 'design-review'");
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

    test("combines retained task records through one supported Plan command", () => {
        expect(output).toContain("AUTOPLAN_TASKS_INPUT");
        expect(output).toContain('parax-plan.ts replace-tasks \\\n  "$PLAN_TEMP" "$AUTOPLAN_TASKS_INPUT"');
        expect(output).toContain("same task shape as the three phase inputs");
        expect(output).toContain("Include each actionable task once");
    });

    test("does not parse or construct the durable family in shell", () => {
        for (const forbidden of [
            "find \"$TASKS_DIR\"",
            "jq -R",
            "grep -c",
            "awk '",
            "sed '",
            "TASK_FILES=",
            "COMMITS_RECENT=",
            "AGG=$(",
        ]) {
            expect(output, forbidden).not.toContain(forbidden);
        }
    });

    test("states empty-task and strict-write behavior", () => {
        const normalized = output.replace(/\s+/g, " ");
        expect(normalized).toContain('{"tasks":[],"placeholder":"No new tasks from planning reviews."}');
        expect(normalized).toContain("strictly parses the closed input");
        expect(normalized).toContain("Any strict-read or staged-write failure stops Autoplan");
    });
});
