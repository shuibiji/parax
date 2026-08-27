/**
 * @fileoverview 验证后续断言失败时的阶段级评测归因
 *
 * Tier: gate. Cost: free. Method: synthetic SkillRunResult values exercise the
 * same measurement helper used by the real five-stage E2E.
 */
import {describe, expect, test} from "bun:test";
import {measureStages} from "./helpers/stage-eval-attribution.ts";
import type {SkillRunResult} from "./helpers/session-runner.ts";

/**
 * 构造阶段评测运行结果
 * @param name 模型名称
 * @returns Skill 运行结果
 */
function result(name: string): SkillRunResult {
    return {
        toolCalls: [],
        exitReason: "success",
        duration: 1,
        output: "",
        costUsd: 0,
        turnsUsed: 0,
        usageReported: false,
        transcript: [],
        model: name,
    };
}

describe("pipeline eval stage attribution", () => {
    test(
        "a later failure keeps an earlier completed stage passed",
        async () => {
            const records: Array<{
                name: string;
                passed: boolean;
                error?: string;
            }> = [];

            const execution = measureStages(async (track) => {
                const completeFirst = track(
                    "first",
                    result("first"),
                );
                completeFirst();
                track("second", result("second"));
                throw new Error("second-stage assertion failed");
            }, () => {}, (run, passed, error) => {
                records.push({
                    name: run.name,
                    passed,
                    ...(error === undefined
                        ? {}
                        : {error: String(error)}),
                });
            });

            await expect(execution).rejects.toThrow(
                "second-stage assertion failed",
            );
            expect(records).toEqual([
                {name: "first", passed: true},
                {
                    name: "second",
                    passed: false,
                    error:
                        "Error: second-stage assertion failed",
                },
            ]);
        },
    );
});
