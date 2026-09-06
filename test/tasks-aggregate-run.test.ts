/**
 * @fileoverview 验证阶段任务聚合结果对计划任务节点的合并状态转换
 */

import {describe, expect, test} from "bun:test";

import {
    extractImplementationTasks,
    mergeImplementationTasks,
    replaceImplementationTasks,
} from "../lib/plan-artifact.ts";

const BASE = "# Plan\n\n## Problem Statement\n\nBuild it.\n";
const EXISTING = replaceImplementationTasks(BASE, [{
    checked: false,
    priority: "P2",
    component: "existing",
    title: "Keep existing task",
    surfacedBy: "plan-review — Existing finding",
    effortHuman: "~1h",
    effortCc: "~15min",
    files: ["src/existing.ts"],
    verify: "bun test test/existing.test.ts",
}], null);

describe("phase task aggregate merge", () => {
    test("replaces an existing node when strict aggregation returns tasks", () => {
        const merged = mergeImplementationTasks(EXISTING, [{
            checked: false,
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            surfacedBy: "plan-eng-review — Storage can fail",
            effortHuman: "~2h",
            effortCc: "~45min",
            files: ["src/storage.ts"],
            verify: "bun test test/storage.test.ts",
        }], null);

        expect(extractImplementationTasks(merged)).toEqual({
            tasks: [{
                id: "T1",
                checked: false,
                priority: "P1",
                component: "storage",
                title: "Handle failed writes",
                surfacedBy: "plan-eng-review — Storage can fail",
                effortHuman: "~2h",
                effortCc: "~45min",
                files: ["src/storage.ts"],
                verify: "bun test test/storage.test.ts",
            }],
            placeholder: null,
        });
        expect(merged).not.toContain("Keep existing task");
    });

    test("preserves an existing valid node when strict aggregation is empty", () => {
        const merged = mergeImplementationTasks(
            EXISTING,
            [],
            "No tasks emitted from any review phase for this branch.",
        );

        expect(merged).toBe(EXISTING);
    });

    test("inserts the explicit placeholder when no task node exists", () => {
        const merged = mergeImplementationTasks(
            BASE,
            [],
            "No tasks emitted from any review phase for this branch.",
        );

        expect(extractImplementationTasks(merged)).toEqual({
            tasks: [],
            placeholder: "No tasks emitted from any review phase for this branch.",
        });
    });

    test("validates the empty placeholder before preserving an existing node", () => {
        expect(() => mergeImplementationTasks(EXISTING, [], "bad\nplaceholder"))
            .toThrow("placeholder must be one non-empty plain line");
    });
});
