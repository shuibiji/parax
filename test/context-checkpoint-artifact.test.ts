/**
 * @fileoverview 验证上下文检查点的文件名、前言和 Markdown 节点闭集
 */

import {describe, expect, test} from "bun:test";

import {
    isContextCheckpointFilename,
    parseContextCheckpoint,
} from "../lib/context-checkpoint.ts";

const VALID_PATH = "/state/projects/project/checkpoints/20260812-120000-0001-auth-refactor.md";

/**
 * 生成有效的上下文检查点
 * @returns 检查点 Markdown
 */
function validCheckpoint(): string {
    return `---
branch: feature/auth
head: ${"a".repeat(40)}
dirty: no
source_skill: implement
---

## Working on: Authentication refactor

### Summary

The implementation is ready for review.

### Decisions Made

- Keep the existing session boundary.

### Remaining Work

1. Run the focused review.

### Notes

- None.
`;
}

describe("context checkpoint artifact", () => {
    test("accepts the exact filename and fixed Markdown structure", () => {
        expect(isContextCheckpointFilename(VALID_PATH)).toBe(true);
        const parsed = parseContextCheckpoint(validCheckpoint(), VALID_PATH);
        expect(parsed).toMatchObject({
            branch: "feature/auth",
            head: "a".repeat(40),
            dirty: "no",
            source_skill: "implement",
            title: "Authentication refactor",
            summary: "The implementation is ready for review.",
            decisions_made: "- Keep the existing session boundary.",
            remaining_work: "1. Run the focused review.",
            notes: "- None.",
        });
    });

    test("rejects invalid timestamp sequence and title filenames", () => {
        const invalid = [
            "20261312-120000-0001-auth.md",
            "20260230-120000-0001-auth.md",
            "20260812-250000-0001-auth.md",
            "20260812-120000-0000-auth.md",
            "20260812-120000-00001-auth.md",
            "20260812-120000-0001-Auth.md",
            `20260812-120000-0001-${"a".repeat(61)}.md`,
            "checkpoint.md",
        ];
        const accepted = invalid.filter((name) => (
            isContextCheckpointFilename(`/state/checkpoints/${name}`)
        ));
        expect(accepted).toEqual([]);
    });

    test("rejects open reordered duplicated and empty fixed nodes", () => {
        const source = validCheckpoint();
        const mutations = [
            source.replace("branch: feature/auth", "project: feature/auth"),
            source.replace(
                `head: ${"a".repeat(40)}\ndirty: no`,
                `dirty: no\nhead: ${"a".repeat(40)}`,
            ),
            source.replace("dirty: no", "dirty: unknown"),
            source.replace(`head: ${"a".repeat(40)}`, "head: abc"),
            source.replace("source_skill: implement", "source_skill: /implement"),
            source.replace("source_skill: implement", "source_skill: implement\nextra: value"),
            source.replace("### Decisions Made", "### Decision Log"),
            source.replace(
                "### Remaining Work",
                "### Summary\n\nDuplicate.\n\n### Remaining Work",
            ),
            source.replace("### Notes", "## Extra\n\nExtra.\n\n### Notes"),
            source.replace("### Notes\n\n- None.\n", "### Notes\n\n"),
            source.slice(0, -1),
            source.replaceAll("\n", "\r\n"),
            source.replace("- None.\n", "```text\nunclosed\n"),
            source.replace("Authentication refactor", "Authentication\0refactor"),
        ];
        const accepted: number[] = [];
        for (const [index, content] of mutations.entries()) {
            expect(content, `mutation ${index} did not change the checkpoint`).not.toBe(source);
            try {
                parseContextCheckpoint(content, VALID_PATH);
                accepted.push(index);
            } catch {
                // 无效检查点被拒绝即符合预期
            }
        }
        expect(accepted).toEqual([]);
    });

    test("ignores fixed-heading text inside a balanced code fence", () => {
        const content = validCheckpoint().replace(
            "The implementation is ready for review.",
            "The implementation is ready for review.\n\n```markdown\n### Notes\n```",
        );
        expect(parseContextCheckpoint(content, VALID_PATH).summary)
            .toContain("### Notes");
    });
});
