/**
 * @fileoverview 验证 Plan 消费者只使用严格解析后的完整内容和节点数据
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CONSUMERS = [
    ["plan-case-review", "## Read the sources and actual CASE", "latest **complete** `read-revision` result",
        "`failureModes`, `engFailureModes`, `implementationTasks`", "Absent optional sources contribute nothing"],
    ["implement", "**Formal Plan and task scope**", "Read all of `PLAN_SNAPSHOT.body`",
        "`PLAN_SNAPSHOT.failureModes` describes requirement failures", "`PLAN_SNAPSHOT.engFailureModes` is the engineering evidence",
        "Use `PLAN_SNAPSHOT.implementationTasks` with the full Plan", "Optional nodes are not presence gates"],
    ["review", "### Current implementation and planning inputs", "use `PLAN_SNAPSHOT.body` in full",
        "`failureModes` for requirement failures", "`engFailureModes` for engineering failures",
        "`implementationTasks` for implementation", "Optional nodes can be absent"],
] as const;

describe("typed Plan consumer contract", () => {
    for (const [skill, heading, ...requirements] of CONSUMERS) {
        test(`${skill} consumes the full snapshot and distinguishes absent nodes from read failures`, () => {
            const product = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            const section = product.split(heading)[1]!.split(/\n#{2,3} |\n2\. \*\*/)[0]!;
            for (const requirement of requirements) {
                expect(section).toContain(requirement);
            }
            expect(product.replace(/\s+/g, " ")).toContain("Discard partial references from a failed project query and malformed content. Do not relabel errors as `NO_PLAN`");
            expect(product).not.toMatch(/\b(?:grep|awk|sed)\b[^\n]*(?:Failure Modes|Implementation Tasks)/);
        });
    }
});
