/**
 * @fileoverview 验证需求梳理阶段的提问规则
 */
import {describe, expect, test} from "bun:test";

import {genPlanQuestionFormat} from "../scripts/resolvers/gen-plan-question-format.ts";

const OUTPUT = genPlanQuestionFormat().replace(/\s+/g, " ");

describe("genPlanQuestionFormat", () => {
    test("asks nothing when evidence is enough and never repeats settled questions", () => {
        expect(OUTPUT).toContain("Use the request, earlier answers, repository evidence, tests, and documentation before asking anything.");
        expect(OUTPUT).toContain("Never ask again for information that is already settled.");
        expect(OUTPUT).toContain("If the evidence is sufficient to compare approaches without guessing, ask nothing.");
    });

    test("asks one question at a time about four things", () => {
        expect(OUTPUT).toContain("Ask about a gap or contradiction only if the answer is needed to compare approaches and could materially affect one of the following:");
        for (const item of [
            "1. The behavior that must change.",
            "2. The behavior that must remain unchanged.",
            "3. What is in scope and what is explicitly out of scope.",
            "4. The evidence that will prove completion.",
        ]) {
            expect(OUTPUT).toContain(item);
        }
        expect(OUTPUT).toContain("Wait while the question is pending");
        expect(OUTPUT).toContain("is resolved, use the result to decide whether you need to ask");
        expect(OUTPUT).toContain("Ask about one unresolved point at a time using the AskUserQuestion Format. Explain what you already know and which part of the Plan depends on the answer.");
        expect(OUTPUT).toContain("Do not turn repository facts into preference questions or ask the user to choose implementation details before the approach comparison.");
    });

    test("parks non-blocking unknowns and stops only when comparison would be guesswork", () => {
        expect(OUTPUT).toContain("A non-blocking unknown belongs in `openQuestions`.");
        expect(OUTPUT).toContain("If the user declines further clarification, move every non-blocking unknown there.");
        expect(OUTPUT).toContain("Stop only when a remaining unknown would make the approach comparison guesswork, and state exactly what is still required.");
    });
});
