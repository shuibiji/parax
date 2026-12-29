/**
 * @fileoverview 验证 Plan 消费者只使用严格解析后的完整内容和节点数据
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

const ROOT = join(import.meta.dir, "..");
const CONSUMERS = [
    ["plan-case-review", "latest **complete** `read-revision` result", "Absent optional sources contribute nothing"],
    ["implement", "Read all of `PLAN_SNAPSHOT.body`", "Optional nodes are not presence gates"],
    ["review", "use `PLAN_SNAPSHOT.body` in full", "Optional nodes can be absent"],
] as const;

describe("typed Plan consumer contract", () => {
    test("shared selection retains one complete typed durable Plan snapshot", () => {
        const rules = genPlanSelectionPolicy("required").replace(/\s+/g, " ");
        expect(rules).toContain('read-published "$PLAN_FILE"');
        expect(rules).toContain("Retain that complete object as `PLAN_SNAPSHOT`");
        expect(rules).toContain("use only its `body` and typed fields for this run");
        expect(rules).toContain("Do not reopen the durable Plan, call a second node parser, rescan after selection");
    });

    for (const [skill, read, optional] of CONSUMERS) {
        test(`${skill} consumes the full snapshot and distinguishes absent nodes from read failures`, () => {
            const product = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            expect(product).toContain(read);
            for (const field of ["failureModes", "engFailureModes", "implementationTasks"]) {
                expect(product).toMatch(new RegExp("`(?:PLAN_SNAPSHOT\\.)?" + field + "`"));
            }
            expect(product).toContain(optional);
            expect(product.replace(/\s+/g, " ")).toContain("Discard partial references from a failed project query and malformed content. Do not relabel errors as `NO_PLAN`");
            expect(product).not.toMatch(/\b(?:grep|awk|sed)\b[^\n]*(?:Failure Modes|Implementation Tasks)/);
            expect(product).not.toContain("NO_FAILURE_MODES");
            expect(product).not.toContain("NO_IMPLEMENTATION_TASKS");
        });
    }
});
