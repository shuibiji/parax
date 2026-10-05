/**
 * @fileoverview 验证自然表达规则及其直接引用方
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {genMakeAiSpeakLikeAHuman} from "../scripts/resolvers/preamble/gen-make-ai-speak-like-a-human.ts";

const ROOT = join(import.meta.dir, "..");

describe("genMakeAiSpeakLikeAHuman", () => {
    test("asks for understanding before natural wording", () => {
        const output = genMakeAiSpeakLikeAHuman();
        expect(output).toContain("Understand what the user actually means before choosing words.");
        expect(output).toContain("Never translate sentence by sentence");
        expect(output).toContain("Do not invent facts, change the user's position");
        expect(output).toContain("rewrite the complete thought instead of patching individual words.");
    });

    test("the eight Skills without a preamble reference it directly", () => {
        for (const skill of ["bdd", "careful", "checklists", "context-restore", "context-save", "freeze", "tdd", "unfreeze"]) {
            expect(readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8")).toContain("{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}");
        }
    });
});
