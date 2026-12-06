/**
 * @fileoverview 验证长会话的进度小结、原地打转时停下和不改 Git 状态
 */
import {describe, expect, test} from "bun:test";

import {genContextHealth} from "../scripts/resolvers/preamble/gen-context-health.ts";

const OUTPUT = genContextHealth("review");

describe("genContextHealth", () => {
    test("writes periodic progress summaries with three items", () => {
        expect(OUTPUT).toStartWith("## Context Health (soft directive)\n");
        expect(OUTPUT).toContain("During long-running skill sessions, periodically write a brief `[PROGRESS]` summary: done, next, surprises.");
    });

    test("stops when looping and offers handing off or saving progress", () => {
        expect(OUTPUT).toContain("If you are looping on the same diagnostic, same file, or failed fix variants, STOP and reassess.");
        expect(OUTPUT).toContain("Consider handing the decision to the user or to the session that started this task, or saving progress with `/parax-context-save`.");
    });

    test("context-save keeps progress and handoff without suggesting itself", () => {
        expect(genContextHealth("context-save")).toBe(OUTPUT.replace(", or saving progress with `/parax-context-save`", ""));
    });

    test("progress summaries never change Git state", () => {
        expect(OUTPUT).toContain("Progress summaries must NEVER mutate git state.");
    });
});
