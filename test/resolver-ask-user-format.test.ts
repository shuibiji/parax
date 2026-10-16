/**
 * @fileoverview 验证提问格式生成器及其消费方合同
 */
import {describe, expect, test} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";

const ROOT = join(import.meta.dir, "..");
const out = genAskUserFormat();

describe("decision brief format", () => {
    test("includes the section heading", () => {
        expect(out).toContain("## AskUserQuestion Format");
    });

    test("defines model-managed D numbering", () => {
        expect(out).toContain("D<N>");
        expect(out).toMatch(/first question in a skill invocation is `D1`/i);
        expect(out, "The model-managed numbering explanation is missing")
            .toMatch(/model-level instruction, not a runtime counter/);
    });

    /**
     * 验证 ELI10 保留固定结构并跟随用户当前语言
     */
    test("requires an ELI10 explanation in the user's language", () => {
        expect(out).toContain("ELI10");
        expect(out).toMatch(/plain, natural language matching the user's current language/);
        expect(out, "The function-name prohibition is missing").toMatch(/not function names/);
        expect(out, "The English-only instruction is still present").not.toContain("plain English");
    });

    /**
     * 验证固定字段保持稳定而语义内容跟随用户语言
     */
    test("keeps fixed labels while matching semantic content to the user", () => {
        const flattened = out.replace(/\s+/g, " ");
        for (const label of ["D<N>", "ELI10:", "Recommendation:", "Completeness:", "Net:"]) {
            expect(out, `Fixed label is missing: ${label}`).toContain(label);
        }
        expect(flattened).toContain(
            "Write titles, explanations, recommendations, tradeoffs, and impacts in the user's current language",
        );
    });

    test("includes the stakes line", () => {
        expect(out).toContain("Stakes if we pick wrong");
    });

    test("always includes a recommendation", () => {
        expect(out).toContain("Recommendation: <choice>");
        expect(out).toMatch(/Recommendation is ALWAYS present/);
    });

    test("requires two pros, one con, and substantial bullets", () => {
        expect(out).toContain("Pros / cons:");
        expect(out).toContain("✅");
        expect(out).toContain("❌");
        expect(out).toMatch(/Minimum 2 pros and 1 con/);
        expect(out).toMatch(/Minimum 40 characters per bullet/);
    });

    test("preserves the literal hard-stop escape hatch", () => {
        expect(out).toMatch(/✅ No cons — this is a hard-stop choice/);
    });

    test("keeps the recommended marker on a neutral default", () => {
        expect(out).toMatch(/taste call/i);
        expect(out).toMatch(/`\(recommended\)` STAYS on the default option/);
        expect(out).toMatch(/AUTO_DECIDE/);
    });

    test("closes the tradeoff with a Net line", () => {
        expect(out).toMatch(/^Net: /m);
        expect(out).toMatch(/Net line closes the tradeoff/);
    });

    test("distinguishes coverage scores from options of different kinds", () => {
        expect(out).toContain("Completeness");
        expect(out).toMatch(/10 = complete, 7 = happy path, 3 = shortcut/);
        expect(out, "The different-kind scoring exception is missing")
            .toMatch(/options differ in kind, not coverage/);
    });

    test("requires tool use except for the documented failure fallback", () => {
        expect(out).toMatch(/sent as tool_use, not prose/);
        expect(out).toMatch(/not writing prose — unless the documented failure\s+fallback applies/);
    });

    test("includes every required self-check item", () => {
        expect(out).toContain("### Self-check before emitting");
        for (const item of [
            "D<N> header present",
            "ELI10 paragraph present",
            "Recommendation line present",
            "Net line closes the decision",
        ]) {
            expect(out, `Self-check item is missing: ${item}`).toContain(item);
        }
    });

    test("shows human and AI effort for time-sensitive choices", () => {
        expect(out).toMatch(/human: ~2 days \/ AI: ~15 min/);
        expect(out).toMatch(/Makes AI compression visible at decision time/);
    });
});

describe("splitting more than four options", () => {
    test("states the four-option limit without dropping choices", () => {
        expect(out).toMatch(/AskUserQuestion caps at 4 options/);
        expect(out).toMatch(/do\s+NOT drop or merge them/);
    });

    test("shows every alternative before grouped selection and preserves a required exit", () => {
        const guide = readFileSync(join(ROOT, "docs/askuserquestion-split.md"), "utf8");
        for (const text of [out, guide]) {
            const flattened = text.replace(/\s+/g, " ");
            expect(flattened).toContain("Show every alternative before asking");
            expect(flattened).toContain("Name every member in each group");
            expect(flattened).toContain("choose a group, then an alternative from that group");
            expect(flattened).toContain("Keep a caller-required end/stop choice in every call");
            expect(flattened).toContain("count it toward the four-option cap");
            expect(flattened).not.toContain("5th surfaced only if");
            expect(flattened).not.toContain("surface the 5th as a follow-up if none");
        }
    });

    test("names all four action buckets", () => {
        for (const bucket of ["**A) Include**", "**B) Defer**", "**C) Cut**", "**D) Hold**"]) {
            expect(out, `Action bucket is missing: ${bucket}`).toContain(bucket);
        }
    });

    test("defines child and final numbering", () => {
        expect(out).toContain("D<N>.k");
        expect(out).toContain("D<N>.final");
        expect(out).toContain("D<N>.revise-");
    });

    test("split chains never enter automatic selection", () => {
        expect(out).toContain("parax-question-preference.ts");
        expect(out).toContain("*-split-*");
        expect(out).toMatch(/never\s+AUTO_DECIDE-eligible/);
        expect(out).toMatch(/the user's option set is sacred/);
    });

    test("links the complete split rules and read trigger", () => {
        expect(out).toContain("docs/askuserquestion-split.md");
        expect(out).toMatch(/on demand when N>4/);
    });

    test("preserves non-ASCII text and links the CJK rules", () => {
        expect(out).toContain("**Non-ASCII characters");
        expect(out).toMatch(/never escape them as/);
        expect(out).toContain("docs/askuserquestion-cjk.md");
    });
});

describe("tool failure fallback", () => {
    test("does not treat preference auto-selection as a failure", () => {
        expect(out).toContain("[plan-tune auto-decide]");
        expect(out).toMatch(/NOT a failure/);
        expect(out).toMatch(/Do NOT retry, do NOT fall back to prose/);
    });

    test("retries a real failure once without double prompting", () => {
        expect(out).toMatch(/retry the SAME call \*\*once\*\*/);
        expect(out).toMatch(/double-prompt/);
    });

    test("branches by session kind and defaults to interactive", () => {
        expect(out).toContain("SESSION_KIND");
        expect(out).toMatch(/`spawned` -> auto-choose the recommended option/);
        expect(out).toMatch(/`headless` -> `BLOCKED/);
        expect(out).toMatch(/`interactive` -> \*\*prose fallback\*\*/);
        expect(out, "The absent-session fallback is missing")
            .toMatch(/empty\/absent ⇒ `interactive`/);
    });

    test("spawned sessions do not decide irreversible choices", () => {
        expect(out).toMatch(/For destructive \/ irreversible choices, do NOT auto-choose/);
        expect(out).toMatch(/report the decision\s+to the parent session/);
    });

    test("prose fallback includes its required decision context", () => {
        expect(out).toMatch(/A clear ELI10 of the issue itself/);
        expect(out).toMatch(/Completeness scores per choice/);
        expect(out).toMatch(/`Completeness: X\/10` on EACH/);
        expect(out).toMatch(/Recommendation: <choice> because <reason>/);
        expect(out).toMatch(/`\(recommended\)` marker on that choice/);
    });

    test("prose fallback uses one paragraph per choice and waits", () => {
        expect(out).toMatch(/ONE\s+paragraph per choice/);
        expect(out).toMatch(/never a bare bullet\s+list/);
        expect(out).toMatch(/reply with a letter/);
        expect(out).toMatch(/STOP and wait/);
    });

    test("ambiguous replies are never guessed", () => {
        expect(out).toMatch(/Continuation — mapping a typed reply back to a brief/);
        expect(out).toMatch(/do NOT guess/);
        expect(out).toMatch(/Never apply a bare letter ambiguously/);
    });

    test("destructive prose fallback requires explicit confirmation", () => {
        expect(out).toMatch(/One-way \/ destructive confirmations in prose/);
        expect(out).toMatch(/prose is a WEAKER gate than the tool/);
        expect(out).toMatch(/NEVER proceed on a vague, partial, or\s+ambiguous reply/);
        expect(out).toMatch(/Treat silence or "ok"\/"sure"/);
    });
});

describe("question-preference prefix remains consistent", () => {
    const PREFIX = "[plan-tune auto-decide]";
    const hookPath = join(ROOT, "hosts", "claude", "hooks", "question-preference-hook.ts");

    test("the hook emits the documented prefix", () => {
        expect(readFileSync(hookPath, "utf8"), `Hook prefix is missing: ${PREFIX}`)
            .toContain(PREFIX);
    });

    test("the generator references the hook prefix", () => {
        const hookSource = readFileSync(hookPath, "utf8");
        expect(
            hookSource.includes(PREFIX) && out.includes(PREFIX),
            "The hook and generator prefixes differ",
        ).toBe(true);
    });
});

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

    test("the current mapping has 18 consumers and no exceptions", () => {
        const tier2 = allSkills.filter((skill) => tierOf(skill) === 2);
        expect(
            tier2.length,
            `Tier-2 Skill count changed to ${tier2.length}: ${tier2.join(", ")}. ` +
            "Confirm that the change is intentional, then update this count and the generator header.",
        ).toBe(18);
        expect(tier2.filter(hasSection)).toHaveLength(18);
    });
});
