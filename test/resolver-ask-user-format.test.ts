/**
 * @fileoverview 验证提问格式生成器、决定记录命令及其消费方合同
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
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
        expect(flattened).toContain("the branch from the preamble's BRANCH line");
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
        const options = out.split("Pros / cons:\n")[1]!.split("\nNet:")[0]!.split(/^B\) /m);
        for (const option of options) {
            expect(option.match(/^  ✅ /gm)).toHaveLength(2);
            expect(option.match(/^  ❌ /gm)).toHaveLength(1);
        }
        expect(out).toMatch(/Minimum 2 pros and 1 con/);
        expect(out).toMatch(/Minimum 40 characters per bullet/);
    });

    test("allows the hard-stop escape only for one-way stops and destructive confirmations", () => {
        expect(out).toContain("For a question classified as one-way by `${PARAX_ROOT}/scripts/question-registry.ts`, or a confirmation of a destructive action, only the stop option may use `✅ No cons — this is a hard-stop choice`.");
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
            .toContain("replace the entire `Completeness:` line with `Note: options differ in kind, not coverage — no completeness score.`");
    });

    test("requires tool use except for the documented failure fallback", () => {
        expect(out).toMatch(/must be sent as tool_use, not prose — unless the\s+documented failure fallback/);
        expect(out).toMatch(/use the tool unless the interactive prose fallback\s+above applies/);
    });

    test("includes every required self-check item", () => {
        expect(out).toContain("### Self-check before emitting");
        for (const item of [
            "D<N> header present",
            "The ELI10 explains the stakes. Tool questions also include the separate stakes line.",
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

describe("accepted shortcuts", () => {
    test("records an accepted shortcut with accepted decision values", () => {
        expect(out).toContain("when the user selects an option that is BOTH Completeness ≤ 7 AND a durable-scope call (architecture or scope cut, never a turn-level choice), record it right away");
        expect(out).toContain("\"rationale\":\"<how far this choice goes, what it leaves out, and when to upgrade to the complete option>\"");
        expect(out).toContain("If the write fails, report the actual error, do not claim it was saved");
        expect(out).toContain("| bun \"${PARAX_ROOT}/bin/parax-decision.ts\" write");
        expect(out).toContain("| bun \"${PARAX_ROOT}/bin/parax-decision.ts\" supersede \"<id>\"");
        expect(out).toContain("\"scope\":\"repo\",\"source\":\"user\"");
    });

    test("saves and supersedes decisions from runtime paths containing spaces", () => {
        const commands = [...out.matchAll(/`([^`]*\/bin\/parax-decision\.ts[^`]*)`/g)]
            .map((match) => match[1]!);
        expect(commands).toHaveLength(2);
        const sandbox = mkdtempSync(join(tmpdir(), "parax-question-decision-"));
        try {
            const home = join(sandbox, "home");
            const runtime = join(sandbox, "parax runtime");
            mkdirSync(home);
            symlinkSync(ROOT, runtime);
            const env = {
                ...process.env,
                HOME: home,
                PARAX_ROOT: runtime,
                PARAX_STATE_ROOT: join(sandbox, "state"),
                PARAX_PROJECT_SLUG: "question-decision-test",
            };
            let previousId = "";
            for (const [index, example] of commands.entries()) {
                const input = {
                    decision: `Use cache option ${index + 1}`,
                    rationale: "Keep the cache in process until shared access is needed",
                    scope: "repo",
                    source: "user",
                };
                const command = example.replace("<id>", previousId);
                const saved = Bun.spawnSync(["bash", "-c", command], {
                    cwd: sandbox,
                    env: {...env, DECISION_JSON: JSON.stringify(input)},
                    stdout: "pipe",
                    stderr: "pipe",
                });
                expect(saved.exitCode, saved.stderr.toString()).toBe(0);
                const event = JSON.parse(saved.stdout.toString());
                expect(event).toMatchObject(input);
                expect(event.id).toEqual(expect.any(String));
                previousId = event.id;
                const read = Bun.spawnSync(["bun", `${ROOT}/bin/parax-decision.ts`, "read-active"], {
                    cwd: sandbox, env, stdout: "pipe", stderr: "pipe",
                });
                expect(read.exitCode, read.stderr.toString()).toBe(0);
                expect(JSON.parse(read.stdout.toString())).toEqual([event]);
            }
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });

    test("marks each cut corner in code with the returned decision id", () => {
        expect(out).toContain("mark each cut corner in code with `parax-shortcut(<decision id>): <how far it goes>, upgrade when <trigger>` in the language's comment syntax");
        expect(out).toContain("in the same edit and without another question");
        expect(out).toContain("add no marker without a returned decision id");
        expect(out).toContain("Record only the user's explicit choice, never on your own initiative.");
    });
});

describe("splitting more than four options", () => {
    test("states the four-option limit without dropping choices", () => {
        expect(out).toMatch(/AskUserQuestion caps at 4 options/);
        expect(out).toMatch(/do\s+NOT drop or merge them/);
    });

    test("keeps the required exit within the four-option limit", () => {
        const guide = readFileSync(join(ROOT, "docs/askuserquestion-split.md"), "utf8");
        for (const text of [out, guide]) {
            const flattened = text.replace(/\s+/g, " ");
            expect(flattened).toContain("Show every real option first");
            expect(flattened).toContain("Offer up to four options per call, including any end/stop choice the caller requires");
            expect(flattened).toContain("Ask about the remaining alternatives only if none of the current ones fits");
        }
    });

    test("names all four action buckets", () => {
        for (const bucket of ["**A) Include**", "**B) Defer**", "**C) Cut**", "**D) Hold**"]) {
            expect(out, `Action bucket is missing: ${bucket}`).toContain(bucket);
        }
        expect(out).toContain("**D) Hold** (stop chain, discuss)");
    });

    test("defines child and final numbering", () => {
        expect(out).toContain("D<N>.k");
        expect(out).toContain("D<N>.final");
        expect(out).toContain("D<N>.revise-");
        expect(out).toContain("For a split chain with more than six items, ask `D<N>.0` first (proceed / narrow / batch).");
        const flat = out.replace(/\s+/g, " ");
        expect(flat).toContain("ask about the conflict on its own before confirming the set");
        expect(flat).toContain("ask the user to confirm the set");
        expect(flat).toContain("confirm the updated set without rerunning the chain");
        expect(out).toContain("If you split, you checked dependencies between options before firing the chain");
    });

    test("split questions always get a normal ask, whatever the saved preference", () => {
        const guide = readFileSync(join(ROOT, "docs/askuserquestion-split.md"), "utf8");
        expect(out).toContain("parax-question-preference.ts");
        expect(out.replace(/\s+/g, " ")).toContain("always returns a normal ask for any `*-split-*` id: neither `never-ask` nor `ask-only-for-one-way` can skip a split question");
        expect(out).toMatch(/the user's option set is sacred/);
        expect(guide.replace(/\s+/g, " ")).toContain("even when a `never-ask` or `ask-only-for-one-way` preference exists for that exact id");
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
    test("prefers a host MCP AskUserQuestion variant over the native tool", () => {
        expect(out).toContain("**Rule:** if any `mcp__*__AskUserQuestion` variant is in your tool list, prefer it.");
        expect(out).toContain("Otherwise, use the native AskUserQuestion tool if it is listed.");
    });

    test("does not treat preference auto-selection as a failure", () => {
        expect(out).toContain("[plan-tune auto-decide]");
        expect(out).toMatch(/NOT a failure/);
        expect(out).toMatch(/Do NOT retry, do NOT fall back to prose/);
    });

    test("keeps a possibly shown question waiting before any retry", () => {
        const pending = out.indexOf("If the question may already have been shown");
        const retry = out.indexOf("retry the SAME call **once**");
        const branch = out.indexOf("branch on `SESSION_KIND`");
        expect(pending).toBeGreaterThan(-1);
        expect(retry).toBeGreaterThan(pending);
        expect(out.replace(/\s+/g, " ")).toContain("the call returned an error or no result, and you know the question was not shown, retry the SAME call **once**");
        expect(branch).toBeGreaterThan(retry);
        expect(out).toMatch(/keep it pending and wait: do not retry and\s+do not send a prose question/);
        expect(out).toMatch(/Only when the tool is absent, or the retry also failed without showing the\s+question/);
    });

    test("branches by session kind and defaults to interactive", () => {
        expect(out).toContain("SESSION_KIND");
        expect(out).toMatch(/`spawned` -> auto-choose the recommended option/);
        expect(out).toMatch(/`interactive` -> \*\*prose fallback\*\*/);
        expect(out).not.toContain("headless");
        expect(out, "The absent-session fallback is missing")
            .toMatch(/empty\/absent ⇒ `interactive`/);
    });

    test("spawned sessions always take the recommended option", () => {
        expect(out).not.toContain("parent session");
        expect(out).not.toMatch(/do NOT auto-choose/);
    });

    test("prose fallback includes its required decision context", () => {
        expect(out).toMatch(/A clear ELI10 of the issue itself/);
        const fallback = out.slice(out.indexOf("**Prose fallback —"), out.indexOf("### Format")).replace(/\s+/g, " ");
        expect(fallback).toContain("If the options differ in coverage, give each choice a `Completeness: X/10` score");
        expect(fallback).toContain("If they differ in kind, use the fixed no-score note from Format instead");
        expect(fallback).toContain("Mark only the recommended choice");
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
        const flat = out.replace(/\s+/g, " ");
        expect(flat).toContain("follow the caller's requirement for the user's own answer");
        expect(flat).toContain("ask the user to type the exact option letter or word");
        expect(flat).toContain("keep the choice unconfirmed and ask which option the user meant");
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

    test("the current mapping has 21 consumers and no exceptions", () => {
        const tier2 = allSkills.filter((skill) => tierOf(skill) === 2);
        expect(
            tier2.length,
            `Tier-2 Skill count changed to ${tier2.length}: ${tier2.join(", ")}. ` +
            "Confirm that the change is intentional, then update this count.",
        ).toBe(21);
        expect(tier2).toContain("case-review");
        expect(tier2.filter(hasSection)).toHaveLength(21);
    });
});
