/**
 * @fileoverview 验证需求梳理阶段的提问规则
 */
import {describe, expect, test} from "bun:test";

import {genPlanQuestionFormat} from "../scripts/resolvers/gen-plan-question-format.ts";

const OUTPUT = genPlanQuestionFormat();

describe("genPlanQuestionFormat", () => {
    test("asks nothing when evidence is enough and never repeats settled questions", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("Use the request, earlier answers, repository evidence, tests, and documentation before asking anything.");
        expect(OUTPUT).toContain("Never ask again for information that is already settled.");
        expect(OUTPUT).toContain("If the evidence is sufficient to compare\napproaches without guessing, ask nothing.");
    });

    test("asks one question at a time about four things", () => {
        expect(OUTPUT).toContain("Resolve only missing or contradictory information that could materially change one of these:");
        for (const item of [
            "1. The behavior that must change.",
            "2. The behavior that must remain unchanged.",
            "3. The included boundary and explicit non-goals.",
            "4. The evidence that will prove completion.",
        ]) {
            expect(OUTPUT).toContain(item);
        }
        expect(OUTPUT).toContain("After each question, STOP and wait for the user's answer before asking\nanother.");
        const flat = OUTPUT.replace(/\s+/g, " ");
        expect(flat).toContain("Ask one unresolved decision at a time through AskUserQuestion, show what is already known, and explain which part of the Plan depends on the answer.");
        expect(flat).toContain("Do not turn repository facts into preference questions or ask the user to choose implementation details before the approach comparison.");
    });

    test("parks non-blocking unknowns and stops only when comparison would be guesswork", () => {
        expect(OUTPUT).toContain("A non-blocking unknown belongs in `openQuestions`.");
        const flat = OUTPUT.replace(/\s+/g, " ");
        expect(flat).toContain("If the user declines further clarification, move every non-blocking unknown there.");
        expect(flat).toContain("Stop only when a remaining unknown would make the approach comparison guesswork, and state exactly what is still required.");
    });
});
