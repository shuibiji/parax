/**
 * @fileoverview 验证完整计划的并行建议和宿主边界
 */
import {describe, expect, test} from "bun:test";

import type {BuildContext} from "../scripts/resolvers/index.ts";
import {genImplementationParallelismAdvisory} from "../scripts/resolvers/gen-implementation-parallelism-advisory.ts";

/**
 * 构造指定宿主的最小构建上下文
 * @param hostName 宿主名称
 */
function context(hostName?: string): BuildContext {
    return {skillName: "plan-eng-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", hostName};
}

describe("genImplementationParallelismAdvisory", () => {
    test("all hosts analyze the complete current Plan", () => {
        for (const host of ["claude", "codex", "agy"]) {
            const output = genImplementationParallelismAdvisory(context(host));
            expect(output).toContain("Analyze the complete current Plan's implementation steps");
        }
    });

    test("Claude may suggest worktree isolation", () => {
        expect(genImplementationParallelismAdvisory(context("claude"))).toContain("`isolation: \"worktree\"`");
        expect(genImplementationParallelismAdvisory(context())).toBe(genImplementationParallelismAdvisory(context("claude")));
    });

    test("Codex neither mentions the Agent tool nor dispatches work", () => {
        const output = genImplementationParallelismAdvisory(context("codex"));
        expect(output).toContain("split the build work across separate git worktrees or parallel workspaces");
        expect(output).not.toContain("Agent tool");
        expect(output).toContain("do NOT dispatch work");
    });

    test("AGY suggests native subagents without dispatching them", () => {
        const output = genImplementationParallelismAdvisory(context("agy"));
        expect(output).toContain("parallel workspaces");
        expect(output).toContain("`invoke_subagent`");
        expect(output).toContain("do NOT dispatch work");
        expect(output).not.toMatch(/Agent tool|isolation:/);
    });

    test("all hosts keep the advice out of the Plan", () => {
        for (const host of ["claude", "codex", "agy"]) {
            const output = genImplementationParallelismAdvisory(context(host)).replace(/\s+/g, " ");
            expect(output).toMatch(/\badvisory only\W+present it in the review output\b/i);
            expect(output).toMatch(/do NOT (?:dispatch work or )?write it into `## Implementation Tasks` or any other section of the selected Plan/);
            expect(output).toContain("/parax-autoplan rewrites `## Implementation Tasks`");
            expect(output).toContain("/parax-ship reads that section to identify work due on this branch.");
            expect(output).not.toContain("/parax-ship extracts that section's checkboxes as deliverables");
        }
    });
});
