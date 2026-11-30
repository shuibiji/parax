/**
 * @fileoverview 验证双宿主的提问格式、等答规则和前言使用范围
 */
import {describe, expect, test} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";

const ROOT = join(import.meta.dir, "..");
const claude = genAskUserFormat();
const codex = genAskUserFormat("codex");

describe("host question formats", () => {
    test("Claude is the default and prefers a listed MCP variant over native", () => {
        expect(claude).toBe(genAskUserFormat("claude"));
        expect(claude).toMatch(/Prefer a listed `mcp__\*__AskUserQuestion` tool; otherwise use native AskUserQuestion if listed/);
        expect(claude).not.toContain("request_user_input");
        expect(codex).not.toContain("mcp__*__AskUserQuestion");
    });

    test("the Claude example gives each option two benefits and a drawback", () => {
        const options = claude.split("Pros / cons:\n")[1]!.split("\nNet:")[0]!.split(/^B\) /m);
        expect(options).toHaveLength(2);
        for (const option of options) {
            expect(option.match(/^  ✅ /gm)).toHaveLength(2);
            expect(option.match(/^  ❌ /gm)).toHaveLength(1);
        }
        expect(claude).toContain("at least 40 characters per bullet");
        expect(claude).toMatch(/only the stop option may use\s+`✅ No cons — this is a hard-stop choice`/);
        expect(claude).toMatch(/matter of taste, mark the default `\(recommended\)`/);
        expect(claude).toContain("the branch from the preamble's BRANCH line");
    });

    test("Claude batches alternatives without losing the stop choice or the remaining options", () => {
        expect(claude).toMatch(/five or more, show every real option first/i);
        expect(claude).toMatch(/up to four per batch, including any required stop choice/i);
        expect(claude).toMatch(/if none fits; ask about the remaining alternatives only then/);
        expect(codex).not.toContain("up to four per batch");
    });

    test("Codex explains ordinary choices in chat and collects one answer in the same turn", () => {
        expect(codex).toMatch(/explain the decision, the stakes and the tradeoffs in chat/i);
        expect(codex).toMatch(/two or three choices, use `request_user_input` in the same turn if it can present the question as intended/i);
    });

    test("interactive Codex chooses chat before opening an unavailable or undersized picker", () => {
        const format = codex.slice(0, codex.indexOf("Start at `D1`"));
        expect(format).toMatch(/Choose the format before showing the question/);
        expect(format).toMatch(/Use the chat format below in an interactive session if the picker is missing, unavailable in this mode, or cannot show all the choices/);
        expect(format).toMatch(/four or more mutually exclusive choices, present one numbered chat question with every option, including any stop option/);
        expect(format).toContain("For other independent questions, ask one at a time with the skill's own options.");
        expect(format).toContain("In a spawned session, follow the session rule below instead of asking in chat.");
        expect(format).toContain("For independent scope items, show the current item's four scope actions.");
    });
});

for (const [host, output] of [["claude", claude], ["codex", codex]] as const) {
    const text = output.replace(/\s+/g, " ");
    describe(`${host} shared decisions`, () => {
        test("grounds numbered questions in the user's language and compares effort and coverage", () => {
            expect(output.startsWith("## AskUserQuestion Format\n")).toBe(true);
            expect(text).toContain("Start at `D1` for each skill invocation");
            expect(text).toContain("in the user's current language");
            expect(text).toContain("Do not invent scores or expand the task to raise one.");
            expect(text).toContain("10 = complete, 7 = happy path, 3 = shortcut");
            expect(text).toContain("Note: options differ in kind, not coverage — no completeness score.");
            expect(text).toContain("(human: ~2 days / AI: ~15 min)");
            expect(text).toContain("directly in UTF-8, using only the escapes JSON requires");
        });

        test("a neutral question follows the skill before a picker can force a recommendation", () => {
            expect(text).not.toContain("Upgrade now");
            expect(text).not.toContain("Never ask again");
            expect(text).toContain("calls for a neutral question and the picker would force a recommendation, use the session rule before showing it");
            expect(text).toContain("Follow the skill’s own instructions for presenting the choices.");
        });

        test("pending questions wait and only a known undisplayed failure permits one retry", () => {
            expect(text).toMatch(/If the user cancels, stop that question. If it may already be on screen, wait for the original answer without retrying or asking again in chat/);
            expect(text).toMatch(/If it was never shown and the skill tells you to stop or ask in text, follow that instruction\. For an ordinary failure before display, retry the same call at most once/);
            expect(text).toContain("Use any answer it returns. If delivery is uncertain, wait for the original answer. If the retry definitely failed before display, use the session rule below.");
        });

        test("spawned recommendations stay within authority and leave approval pending", () => {
            expect(text).toMatch(/`spawned`: take a recommended option only within the authority the user gave you/);
            expect(text).toMatch(/Leave personal approval pending/);
            expect(text).toContain("Do not ask in chat");
        });

        test("interactive text explains the choices, waits, and preserves free input", () => {
            expect(text).toContain("`interactive` (also when `SESSION_KIND` is empty or absent)");
            expect(text).toContain("D-number and title, explain the issue and stakes");
            expect(text).toContain("give each choice its own paragraph with two to four sentences about the tradeoffs");
            expect(text).toContain("applicable score or no-score note");
            expect(text).toContain("`Recommendation: <choice> because <reason>`");
            expect(text).toContain("`Net:`, ask for the option letter or key, and wait");
            expect(text).toContain("For free text, accept the user's wording");
        });

        test("ambiguous replies stay pending and irreversible actions need an exact choice", () => {
            expect(text).toContain("A bare letter answers the one pending question; if several are open, ask which one it answers");
            expect(text).toMatch(/explain what cannot be undone and ask for the exact option letter or word/);
            expect(text).toContain("A vague reply leaves that action unconfirmed");
        });

        test("independent items keep their four actions, dependencies and confirmation sequence", () => {
            expect(text).toMatch(/more than six items ask `D<N>\.0` first/i);
            expect(text).toMatch(/dependency in the item's `D<N>\.k`/);
            expect(text).toContain("**A) Include**, **B) Defer**, **C) Cut**, **D) Hold**");
            expect(text).toMatch(/On Hold, stop and discuss; resume only when the user asks to continue or names the next item/);
            expect(text).toMatch(/Resolve conflicts separately, then use `D<N>\.final` to confirm the set and any consequences the user explicitly accepted/);
            expect(text).toContain("`D<N>.revise-<k>` and confirm the updated set without rerunning the chain");
        });

        test("only an explicit lasting shortcut earns a marker with the returned ID, scope and trigger", () => {
            expect(text).toMatch(/user explicitly accepts a lasting architecture or scope cut rated 7\/10 or lower, record it immediately/);
            expect(text).toContain("`scope=repo` and `source=user`");
            expect(text).toContain("what it leaves out and when to finish it");
            expect(text).toContain("to replace an active decision, use `supersede` with its exact ID");
            expect(text).toContain("On success, use the returned ID to mark each shortcut in the same code edit");
            expect(text).toContain("`parax-shortcut(<decision id>): <how far it goes>, upgrade when <trigger>`");
            expect(text).toContain("On failure, report the actual error and add no marker");
        });
    });
}

describe("preamble tier determines consumers", () => {
    /**
     * 读取指定 Skill 的前言层级
     * @param skill Skill 名称
     * @returns 前言层级或空值
     */
    const tierOf = (skill: string): number | null => {
        try {
            const match = readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8")
                .match(/^preamble-tier:\s*(\d+)/m);
            return match ? Number(match[1]) : null;
        } catch {
            return null;
        }
    };

    /**
     * 检查指定 Skill 是否包含提问格式章节
     * @param skill Skill 名称
     * @returns 是否包含章节
     */
    const hasSection = (skill: string): boolean => {
        try {
            return readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8")
                .includes("## AskUserQuestion Format");
        } catch {
            return false;
        }
    };

    const allSkills = readdirSync(join(ROOT, "skills"), {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);

    test("every tier-2 Skill includes the section", () => {
        const missing = allSkills.filter((skill) => tierOf(skill) === 2 && !hasSection(skill));
        expect(missing, "Some tier-2 Skills lack the question-format section").toEqual([]);
    });

    test("non-tier-2 Skills omit the section", () => {
        const leaked = allSkills.filter((skill) => tierOf(skill) !== 2 && hasSection(skill));
        expect(leaked, "Some non-tier-2 Skills include the question-format section").toEqual([]);
    });

    test("the current mapping has 20 consumers and no exceptions", () => {
        const tier2 = allSkills.filter((skill) => tierOf(skill) === 2);
        expect(
            tier2.length,
            `Tier-2 Skill count changed to ${tier2.length}: ${tier2.join(", ")}. ` +
            "Confirm that the change is intentional, then update this count.",
        ).toBe(20);
        expect(tier2).toContain("case-review");
        expect(tier2.filter(hasSection)).toHaveLength(20);
    });
});
