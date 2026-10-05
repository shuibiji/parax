/**
 * @fileoverview 验证可重复提问登记表的查询规则
 */
import {describe, expect, test} from "bun:test";

import {getQuestion, listQuestions} from "../scripts/question-registry.ts";

describe("question registry", () => {
    test("returns a registered question by id", () => {
        const question = getQuestion("plan-publication-approve");
        expect(question?.skill).toBe("plan");
        expect(question?.category).toBe("approval");
        expect(question?.door_type).toBe("two-way");
        expect(question?.options).toEqual(["accept", "revise", "restart"]);
    });

    test("returns nothing for unknown and prototype names", () => {
        expect(getQuestion("missing-question")).toBeUndefined();
        expect(getQuestion("constructor")).toBeUndefined();
        expect(getQuestion("__proto__")).toBeUndefined();
    });

    test("lists every entry under its own id", () => {
        const questions = listQuestions();
        expect(questions.length).toBeGreaterThan(0);
        for (const question of questions) {
            expect(getQuestion(question.id)).toBe(question);
        }
    });
});
