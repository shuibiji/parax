/**
 * @fileoverview 验证检查点的固定字段、文件名、正文结构和原文保留
 */
import {describe, expect, test} from "bun:test";
import {parseContextCheckpoint, parseContextCheckpointInput, renderContextCheckpoint, type ContextCheckpointInput} from "../lib/context-checkpoint.ts";

const VALID_PATH = "/state/projects/project/checkpoints/20260812-120000-authentication-refactor.md";

/**
 * 生成固定结构的检查点
 */
function validCheckpoint(): string {
    return `---
status: in-progress
branch: "feature/auth"
timestamp: "2026-08-12T12:00:00.000Z"
files_modified: []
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

/**
 * 返回保存入口所需的字段
 */
function input(): ContextCheckpointInput {
    return {
        title: "Authentication refactor",
        branch: "feature/auth",
        files_modified: [],
        summary: "The implementation is ready for review.",
        decisions_made: "- Keep the existing session boundary.",
        remaining_work: "1. Run the focused review.",
        notes: "- None.",
    };
}

describe("context checkpoint artifact", () => {
    test("accepts the fixed fields and base or collision filename", () => {
        const parsed = parseContextCheckpoint(validCheckpoint(), VALID_PATH);
        expect(parsed).toEqual({...input(), status: "in-progress", timestamp: "2026-08-12T12:00:00.000Z"});
        expect(renderContextCheckpoint(parsed)).toBe(validCheckpoint());
        expect(parseContextCheckpoint(validCheckpoint(), VALID_PATH.replace(".md", "-a1z9.md"))).toEqual(parsed);
        expect(parseContextCheckpoint(validCheckpoint().replace("status: in-progress", "status: completed"), VALID_PATH).status).toBe("completed");
    });

    test("preserves optional duration and escaped paths", () => {
        const parsed = parseContextCheckpoint(validCheckpoint(), VALID_PATH);
        const checkpoint = {...parsed, session_duration_s: 0, files_modified: ['a "quote".ts', "line\nname.ts", "return\rname.ts"]};
        const content = renderContextCheckpoint(checkpoint);
        expect(content).toContain("session_duration_s: 0\nfiles_modified:\n");
        expect(content).not.toContain("return\rname");
        expect(parseContextCheckpoint(content, VALID_PATH)).toEqual(checkpoint);
        expect(parsed).not.toHaveProperty("session_duration_s");
    });

    test("rejects filenames that disagree with their saved time or title", () => {
        for (const name of [
            "20261312-120000-authentication-refactor.md",
            "20260230-120000-authentication-refactor.md",
            "20260812-250000-authentication-refactor.md",
            "20260812-120001-authentication-refactor.md",
            "20260812-120000-other-title.md",
            "20260812-120000-authentication-refactor-ABC1.md",
            "20260812-120000-authentication-refactor-abc.md",
            "20260812-120000-0001-authentication-refactor.md",
            "checkpoint.md",
        ]) {
            expect(() => parseContextCheckpoint(validCheckpoint(), `/state/checkpoints/${name}`)).toThrow();
        }
    });

    test("rejects missing extra invalid and structurally ambiguous fields", () => {
        const source = validCheckpoint();
        const mutations = [
            source.replace("status: in-progress", "status: unknown"),
            source.replace("status: in-progress", "status: in-progress\nhead: obsolete"),
            source.replace('branch: "feature/auth"', 'branch: ""'),
            source.replace('timestamp: "2026-08-12T12:00:00.000Z"', 'timestamp: "2026-02-30T12:00:00.000Z"'),
            source.replace("files_modified: []", "files_modified: null"),
            source.replace("files_modified: []", "session_duration_s: -1\nfiles_modified: []"),
            source.replace("files_modified: []", "session_duration_s: 1.5\nfiles_modified: []"),
            source.replace("### Decisions Made", "### Decision Log"),
            source.replace("### Remaining Work", "### Summary\n\nDuplicate.\n\n### Remaining Work"),
            source.replace("### Notes", "## Extra\n\nExtra.\n\n### Notes"),
            ...[" ", "  ", "   "].map((indent) => source.replace(
                "The implementation is ready for review.",
                `The implementation is ready for review.\n\n${indent}### Notes\n\nExtra.`,
            )),
            source.replace("### Notes\n\n- None.\n", "### Notes\n\n"),
            source.slice(0, -1),
            `${source}\n`,
            source.replaceAll("\n", "\r\n"),
            source.replace("- None.\n", "```text\nunclosed\n"),
            source.replace("Authentication refactor", "Authentication\0refactor"),
        ];
        for (const [index, content] of mutations.entries()) {
            expect(content, `Mutation ${index} did not change the checkpoint`).not.toBe(source);
            expect(() => parseContextCheckpoint(content, VALID_PATH)).toThrow();
        }
    });

    test("rejects fixed-level ATX headings in inputs and saved files", () => {
        for (const body of ["#", "##", "###", "### \t", "  ###", "<div>\n### Notes\n</div>"]) {
            for (const field of ["summary", "decisions_made", "remaining_work", "notes"] as const) {
                const value = {...input(), [field]: body};
                expect(() => parseContextCheckpointInput(value)).toThrow("extra fixed-level heading");
                const content = renderContextCheckpoint({...value, status: "in-progress", timestamp: "2026-08-12T12:00:00.000Z"});
                expect(() => parseContextCheckpoint(content, VALID_PATH)).toThrow("five fixed headings");
            }
        }
    });

    test("rejects Setext headings in inputs and saved files", () => {
        for (const body of [
            "Additional context\n---", "Additional context\n===",
            "Additional context\n---\nFurther details.", "**Additional** context\n---",
        ]) {
            for (const field of ["summary", "decisions_made", "remaining_work", "notes"] as const) {
                const value = {...input(), [field]: body};
                expect(() => parseContextCheckpointInput(value)).toThrow("extra fixed-level heading");
                const content = renderContextCheckpoint({...value, status: "in-progress", timestamp: "2026-08-12T12:00:00.000Z"});
                expect(() => parseContextCheckpoint(content, VALID_PATH)).toThrow("extra fixed-level heading");
            }
        }
    });

    test("preserves separators lists fences subordinate headings and HTML in every body", () => {
        for (const body of [
            "A paragraph.\n\n---\n\nAnother paragraph.",
            "- First item.\n\n---\n\nAnother paragraph.",
            "- First item\n  ordinary continuation.\n- Second item",
            "```markdown\nAdditional context\n---\n```",
            "#### Detail\n\nA paragraph.",
            "<div>\nOrdinary text.\n</div>",
        ]) {
            for (const field of ["summary", "decisions_made", "remaining_work", "notes"] as const) {
                const value = {...input(), [field]: body};
                expect(parseContextCheckpointInput(value)).toEqual(value);
                const checkpoint = {...value, status: "in-progress" as const, timestamp: "2026-08-12T12:00:00.000Z"};
                expect(parseContextCheckpoint(renderContextCheckpoint(checkpoint), VALID_PATH)).toEqual(checkpoint);
            }
        }
    });

    test("preserves user text and permits subordinate headings and closed fences", () => {
        const value = parseContextCheckpointInput({...input(), title: "  认证流程  ", summary: "A summary.\n\n#### Detail\n\n```markdown\n### Notes\n```"});
        const content = renderContextCheckpoint({...value, status: "in-progress", timestamp: "2026-08-12T12:00:00.000Z"});
        const parsed = parseContextCheckpoint(content);
        expect(parsed.title).toBe("  认证流程  ");
        expect(parsed.summary).toBe(value.summary);
    });

    test("validates the seven inputs and optional duration without accepting retired fields", () => {
        expect(parseContextCheckpointInput(input())).toEqual(input());
        expect(parseContextCheckpointInput({...input(), session_duration_s: 125})).toHaveProperty("session_duration_s", 125);
        for (const body of [
            {...input(), source_skill: "implement"}, {...input(), head: "obsolete"},
            {...input(), branch: "bad\nbranch"}, {...input(), title: "x".repeat(241)},
            {...input(), files_modified: ["bad\0path"]}, {...input(), files_modified: ["/outside"]},
            {...input(), files_modified: ["../outside"]}, {...input(), summary: "x".repeat(65537)},
            {...input(), session_duration_s: null}, {...input(), session_duration_s: -1},
        ]) {
            expect(() => parseContextCheckpointInput(body)).toThrow();
        }
    });
});
