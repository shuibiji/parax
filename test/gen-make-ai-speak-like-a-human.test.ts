/**
 * @fileoverview 验证自然表达规则及其直接引用方
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {genMakeAiSpeakLikeAHuman} from "../scripts/resolvers/preamble/gen-make-ai-speak-like-a-human.ts";

const ROOT = join(import.meta.dir, "..");

describe("genMakeAiSpeakLikeAHuman", () => {
    test("asks for understanding before natural wording and a reread before returning", () => {
        const output = genMakeAiSpeakLikeAHuman().replace(/\s+/g, " ");
        expect(output).toContain("Understand what the user actually means before choosing words.");
        expect(output).toContain("Never translate sentence by sentence");
        expect(output).toContain("Do not invent facts, change the user's position, add unsupported implications, or make the tone stronger or weaker without reason.");
        expect(output).toContain("Preserve factual claims and technical terms.");
        expect(output).toContain("Before returning an answer, read it once more. If it still sounds unnatural or AI-written, or if the wording changed the meaning, rewrite the complete thought instead of patching individual words.");
    });

    test("covers AI's own words and allowed paraphrases, and keeps verbatim content unchanged", () => {
        const output = genMakeAiSpeakLikeAHuman().replace(/\s+/g, " ");
        expect(output).toContain("This rule governs the words AI writes itself and any paraphrase it is allowed to make, in every output.");
        expect(output).toContain("Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only the explanation around it naturally.");
    });

    test("the eight Skills without a preamble reference it directly", () => {
        for (const skill of ["bdd", "careful", "checklists", "context-restore", "context-save", "freeze", "tdd", "unfreeze"]) {
            expect(readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8")).toContain("{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}");
        }
    });
});
