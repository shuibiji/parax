/**
 * @fileoverview 验证长会话进度小结和原地打转时停下的规则
 */
import {describe, expect, test} from "bun:test";

import {genContextHealth} from "../scripts/resolvers/preamble/gen-context-health.ts";

const OUTPUT = genContextHealth();

describe("genContextHealth", () => {
    test("writes periodic progress summaries", () => {
        expect(OUTPUT).toContain("periodically write a brief `[PROGRESS]` summary: done, next, surprises.");
    });

    test("stops and reassesses when looping", () => {
        expect(OUTPUT).toContain("If you are looping on the same diagnostic, same file, or failed fix variants, STOP and reassess.");
    });

    test("progress summaries never change Git state", () => {
        expect(OUTPUT).toContain("Progress summaries must NEVER mutate git state.");
    });
});
