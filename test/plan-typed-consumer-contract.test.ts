/**
 * @fileoverview 验证 Plan 消费者只使用严格解析后的完整内容和节点数据
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const NODE_CONSUMERS = ["plan-case-review", "implement", "review"] as const;

/**
 * 读取 Skill 模板
 * @param skill Skill 名称
 * @returns 模板正文
 */
function skillTemplate(skill: string): string {
    return readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8");
}

describe("typed Plan consumer contract", () => {
    test("shared selection returns one complete typed durable Plan snapshot", () => {
        const resolver = readFileSync(
            join(ROOT, "scripts", "resolvers", "gen-plan-selection-policy.ts"),
            "utf8",
        );
        const normalized = resolver.replace(/\s+/g, " ");
        expect(resolver).toContain('read-published "$PLAN_FILE"');
        expect(normalized).toContain("Retain that complete object as \\`PLAN_SNAPSHOT\\`");
        expect(normalized).toContain("\\`planBase\\`, \\`failureModes\\`, \\`engFailureModes\\`, \\`implementationTasks\\`");
        expect(normalized).toContain("use only its \\`body\\` and typed fields for this run");
        expect(normalized).toContain(
            "Do not reopen the durable file, call a second node parser, rescan after selection",
        );
    });

    test("business consumers use typed nodes from the same Plan snapshot", () => {
        for (const skill of NODE_CONSUMERS) {
            const template = skillTemplate(skill);
            expect(template, skill).toContain("PLAN_SNAPSHOT.failureModes");
            expect(template, skill).toContain("PLAN_SNAPSHOT.implementationTasks");
            expect(template, skill).not.toMatch(
                /\b(?:grep|awk|sed)\b[^\n]*(?:Failure Modes|Implementation Tasks)/,
            );
        }
    });

    test("consumers distinguish absent snapshot fields from parser failure", () => {
        for (const skill of NODE_CONSUMERS) {
            const template = skillTemplate(skill);
            expect(template, skill).toMatch(/`null` means the\s*optional\s*node is absent/);
            expect(template, skill).toMatch(/Selection already\s*rejected malformed complete bytes/);
            expect(template, skill).not.toContain("NO_FAILURE_MODES");
            expect(template, skill).not.toContain("NO_IMPLEMENTATION_TASKS");
        }
    });
});
