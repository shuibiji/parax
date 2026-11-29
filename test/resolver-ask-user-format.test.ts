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
        expect(codex).toMatch(/two or three choices with a suitable picker,[^`]+then use\s+`request_user_input` in the same turn/i);
    });

    test("interactive Codex chooses chat before opening an unavailable or undersized picker", () => {
        const format = codex.slice(0, codex.indexOf("Start at `D1`"));
        expect(format).toMatch(/before showing the question\. In an interactive session, ask the full question\s+in chat and wait/);
        expect(format).toMatch(/tool is missing, unavailable in the current mode, or cannot show every\s+choice/);
        expect(format).toMatch(/four or more alternatives together, including any stop choice/);
        expect(format).toContain("all four actions for the current independent item");
    });
});

for (const [host, output] of [["claude", claude], ["codex", codex]] as const) {
    const text = output.replace(/\s+/g, " ");
    describe(`${host} shared decisions`, () => {
        test("grounds numbered questions in the user's language and compares effort and coverage", () => {
            expect(output.startsWith("## AskUserQuestion Format\n")).toBe(true);
            expect(text).toContain("Start at `D1` for each skill invocation");
            expect(text).toContain("in the user's current language");
            expect(text).toContain("10 = complete, 7 = happy path, 3 = shortcut");
            expect(text).toContain("Note: options differ in kind, not coverage — no completeness score.");
            expect(text).toContain("(human: ~2 days / AI: ~15 min)");
            expect(text).toContain("directly in UTF-8, using only the escapes JSON requires");
        });

        test("a neutral upgrade has no default and requires an answer before taking action", () => {
            expect(text).toMatch(/\*\*Upgrade now\*\*, \*\*Not now\*\* and \*\*Never ask again\*\* as equal choices/);
            expect(text).toContain("Omit scores, recommendations and defaults");
            expect(text).toContain("requires a neutral question and the picker would force a recommendation, use the session rule below before opening it");
            expect(text).toContain("Without an explicit answer, do not install anything or save a preference");
        });

        test("pending questions wait and only a known undisplayed failure permits one retry", () => {
            expect(text).toMatch(/may have shown the question, wait for its answer; do not retry or ask again in chat/);
            expect(text).toMatch(/without showing the question and the skill calls for a text question, follow the session rule now\. Otherwise retry the same call once if not already retried/);
            expect(text).toContain("Use its answer; if the retry may have shown the question, wait");
        });

        test("spawned recommendations stay within authority and leave approval pending", () => {
            expect(text).toMatch(/`spawned`: take the recommended option within the authority the user gave you/);
            expect(text).toMatch(/requires the user's own approval, leave it pending, even if approval is recommended/);
            expect(text).toContain("Do not send a text question");
        });

        test("interactive text explains the choices, waits, and preserves free input", () => {
            expect(text).toContain("`interactive` (also when `SESSION_KIND` is empty or absent)");
            expect(text).toContain("D-number and title, explain the issue and stakes");
            expect(text).toContain("one paragraph per choice");
            expect(text).toContain("applicable coverage score per choice or the no-score note");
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
            expect(text).toContain("supersede the old ID if replacing an active decision");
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
