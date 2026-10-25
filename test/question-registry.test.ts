/**
 * @fileoverview 验证提问登记表的完整定义和查询规则
 */
import {describe, expect, test} from "bun:test";

import {getQuestion, listQuestions} from "../scripts/question-registry.ts";

// 合同登记表：编号对应所属 Skill、类别、单双向、选项键和信号键
const REGISTERED: Record<string, [string, string, string, string[] | undefined, string | undefined]> = {
    "plan-publication-approve": ["plan", "approval", "two-way", ["accept", "revise", "restart"], undefined],
    "plan-search-permission": ["plan", "approval", "one-way", ["accept", "skip"], undefined],
    "plan-premise-confirm": ["plan", "approval", "two-way", ["accept", "reject"], undefined],
    "plan-independent-review": ["plan", "approval", "two-way", ["accept", "skip"], undefined],
    "plan-approach-choose": ["plan", "routing", "two-way", ["minimal", "ideal", "creative"], "scope-appetite"],
    "plan-review-mode": ["plan-review", "routing", "two-way", ["expand", "selective", "hold", "reduce"], "scope-appetite"],
    "plan-review-expansion-proposal": ["plan-review", "cherry-pick", "two-way", ["accept", "defer", "skip"], "scope-appetite"],
    "plan-review-premise-revise": ["plan-review", "approval", "one-way", ["revise", "hold"], undefined],
    "plan-eng-review-scope-reduce": ["plan-eng-review", "routing", "two-way", ["reduce", "hold"], "scope-appetite"],
    "plan-eng-review-arch-finding": ["plan-eng-review", "approval", "one-way", ["fix-now", "defer", "accept-risk"], "architecture-care"],
    "plan-eng-review-test-gap": ["plan-eng-review", "approval", "two-way", ["add-test", "defer", "skip"], "test-discipline"],
    "plan-eng-review-todo-add": ["plan-eng-review", "cherry-pick", "two-way", ["accept", "skip", "build-now"], undefined],
    "plan-design-review-fix": ["plan-design-review", "approval", "two-way", ["fix-now", "defer", "skip"], "design-care"],
    "review-finding-fix": ["review", "approval", "two-way", ["fix-now"], "code-quality-care"],
    "review-sql-safety": ["review", "approval", "one-way", undefined, undefined],
    "review-llm-trust-boundary": ["review", "approval", "one-way", undefined, undefined],
    "review-security-finding": ["review", "approval", "one-way", undefined, undefined],
    "review-pr-comment-valid": ["review", "approval", "two-way", ["fix-now", "acknowledge", "false-positive"], "code-quality-care"],
    "review-pr-comment-false-positive": ["review", "approval", "two-way", ["reply", "fix-anyway", "ignore"], undefined],
    "ship-release-pipeline-missing": ["ship", "approval", "two-way", ["accept", "defer", "skip"], "distribution-care"],
    "ship-pre-landing-review-fix": ["ship", "approval", "two-way", ["fix-now", "skip"], "code-quality-care"],
    "ship-pr-comment-valid": ["ship", "approval", "two-way", ["fix-now", "ack-and-ship", "false-positive"], "code-quality-care"],
    "ship-test-failure-triage": ["ship", "approval", "one-way", ["fix-now", "add-p0-todo", "ack-and-ship"], "test-discipline"],
    "ship-todos-create": ["ship", "approval", "two-way", ["create", "skip"], undefined],
    "ship-todos-reorganize": ["ship", "approval", "two-way", ["reorganize", "keep"], "detail-preference"],
    "ship-version-bump-tier": ["ship", "routing", "two-way", ["major", "minor", "patch"], undefined],
    "qa-bug-fix-scope": ["qa", "approval", "two-way", ["fix-now", "defer"], "code-quality-care"],
    "qa-side-effect-permission": ["qa", "approval", "one-way", undefined, undefined],
    "autoplan-user-challenge": ["autoplan", "approval", "one-way", ["accept", "reject"], undefined],
    "upgrade-inline": ["upgrade", "approval", "two-way", ["yes-upgrade", "always-auto", "not-now", "never-ask"], undefined],
    "plan-tune-enable-setup": ["plan-tune", "approval", "two-way", ["enable-setup", "enable-only", "cancel"], undefined],
    "plan-tune-declared-dimension": ["plan-tune", "clarification", "two-way", ["low", "balanced", "high"], undefined],
    "plan-tune-confirm-mutation": ["plan-tune", "approval", "two-way", ["accept", "reject"], undefined],
    "plan-tune-distill-authorize": ["plan-tune", "approval", "one-way", undefined, undefined],
    "learn-prune-remove": ["learn", "approval", "one-way", ["remove", "keep", "update"], undefined],
    "learn-export-overwrite": ["learn", "approval", "one-way", ["append", "replace"], undefined],
    "preamble-routing-injection": ["preamble", "approval", "two-way", ["accept", "decline"], undefined],
    "preamble-cross-project-learnings": ["preamble", "approval", "two-way", ["accept", "reject"], undefined],
};

describe("question registry", () => {
    test("registers exactly the contract's questions", () => {
        expect(listQuestions().map((question) => question.id).sort()).toEqual(Object.keys(REGISTERED).sort());
    });

    test("every registered question carries the contract's skill, category, door, options and signal", () => {
        for (const [id, [skill, category, doorType, options, signalKey]] of Object.entries(REGISTERED)) {
            const question = getQuestion(id)!;
            expect([question.skill, question.category, question.door_type, question.options, question.signal_key], id)
                .toEqual([skill, category, doorType, options, signalKey]);
        }
    });

    test("returns a registered question with its full definition", () => {
        expect(getQuestion("plan-approach-choose")).toEqual({
            id: "plan-approach-choose",
            skill: "plan",
            category: "routing",
            door_type: "two-way",
            options: ["minimal", "ideal", "creative"],
            signal_key: "scope-appetite",
            description: "Choose the Plan approach: the smallest change, the best long-term design, or a reframed problem?",
        });
        expect(getQuestion("review-sql-safety")?.options).toBeUndefined();
        expect(getQuestion("preamble-routing-injection")).toMatchObject({skill: "preamble", options: ["accept", "decline"]});
    });

    test("one-way questions are exactly the contract's twelve", () => {
        expect(listQuestions().filter((question) => question.door_type === "one-way").map((question) => question.id).sort()).toEqual([
            "autoplan-user-challenge", "learn-export-overwrite", "learn-prune-remove", "plan-eng-review-arch-finding",
            "plan-review-premise-revise", "plan-search-permission", "plan-tune-distill-authorize", "qa-side-effect-permission",
            "review-llm-trust-boundary", "review-security-finding", "review-sql-safety", "ship-test-failure-triage",
        ]);
    });

    test("every field stays within the allowed shapes", () => {
        for (const question of listQuestions()) {
            expect(question.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
            expect(question.id.length).toBeLessThanOrEqual(64);
            expect(question.skill).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
            expect(question.id.startsWith(`${question.skill}-`), question.id).toBe(true);
            expect(["approval", "clarification", "routing", "cherry-pick", "feedback-loop"]).toContain(question.category);
            expect(["one-way", "two-way"]).toContain(question.door_type);
            if (question.options !== undefined) {
                expect(question.options.length, question.id).toBeGreaterThan(0);
                for (const option of question.options) {
                    expect(typeof option).toBe("string");
                    expect(option.length).toBeGreaterThan(0);
                }
            }
            expect(question.description.length).toBeGreaterThan(0);
            expect(question.description.length, question.id).toBeLessThanOrEqual(200);
            expect(question.description.includes("\n"), question.id).toBe(false);
        }
    });

    test("returns nothing for unknown and prototype names", () => {
        expect(getQuestion("missing-question")).toBeUndefined();
        expect(getQuestion("constructor")).toBeUndefined();
        expect(getQuestion("__proto__")).toBeUndefined();
    });

    test("lists every entry under its own id", () => {
        for (const question of listQuestions()) {
            expect(getQuestion(question.id)).toBe(question);
        }
    });
});
