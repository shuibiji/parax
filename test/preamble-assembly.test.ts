/**
 * @fileoverview 验证前言组装入口的分层、顺序和生产规则
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";
import {genToolSelection} from "../scripts/resolvers/preamble/gen-tool-selection.ts";
import {RESOLVERS} from "../scripts/resolvers";

// 真实构建传入的仓库和运行时路径
const ROOT = join(import.meta.dir, "..");
const RUNTIME_ROOT = "${PARAX_ROOT}";
const BIN = "${PARAX_ROOT}/bin/";

/**
 * 通过生产注册表渲染指定层级的前言
 * @param tier 前言层级
 * @returns 完整前言正文
 */
const renderPreambleTier = (tier: number | null): string =>
    RESOLVERS["PREAMBLE"]!({
        skillName: "review",
        tier,
        runtimeRootVar: RUNTIME_ROOT,
        binDir: BIN,
        model: "claude",
    });

/**
 * 通过组装入口渲染前言
 * @param tier 前言层级
 * @param options 模型和宿主覆盖值
 * @returns 完整前言正文
 */
const preamble = (tier: 1 | 2, options: {model?: string; host?: string} = {}): string =>
    genPreamble(tier, RUNTIME_ROOT, BIN, "review", options.model ?? "claude", options.host);

describe("preamble tier separation", () => {
    test("tier marker reports the actual level", () => {
        expect(preamble(1)).toContain("<!-- PREAMBLE (tier 1) -->");
        expect(preamble(2)).toContain("<!-- PREAMBLE (tier 2) -->");
    });

    // 只允许出现在第二层的前言章节
    const TIER2_ONLY = [
        "## AskUserQuestion Format",
        "## Writing Style",
    ];

    for (const section of TIER2_ONLY) {
        test(`${section} appears only in tier 2`, () => {
            expect(preamble(2)).toContain(section);
            expect(preamble(1)).not.toContain(section);
        });
    }

    test("tier 1 retains its required sections", () => {
        const output = preamble(1);
        expect(output).toContain("## Preamble (run first)");
        expect(output.length).toBeGreaterThan(2000);
    });
});

describe("generic tool selection", () => {
    test("uses suitable and available integrations before native fallback", () => {
        const output = genToolSelection();
        expect(output).toContain("Choose the highest suitable available layer separately for each step");
        expect(output).toContain(
            "When a suitable ParaX-integrated third-party capability is available, use it",
        );
        expect(output).toMatch(
            /when another suitable third-party capability connected by the user or the current\s+session is available/,
        );
        expect(output).toContain("This includes MCP, plugins, and future integrations");
        expect(output).toContain("Otherwise, fall back to the agent's native capabilities");
        expect(output).toContain("Suitability comes before priority");
        expect(output).toContain("Reassess the choice at each step");
    });

    test("keeps the shared hierarchy open to current and future tools", () => {
        const selection = genToolSelection();
        expect(selection).toContain("This hierarchy is not a fixed tool list");
        expect(selection).toContain("New integrations enter the matching layer");
        expect(selection).not.toMatch(/CodeGraph|Context Mode|Claude native|Codex file-reading|apply_patch/);
        for (const host of ["claude", "codex"]) {
            expect(preamble(1, {host})).toContain(selection);
        }
    });

    test("places tool selection before evidence rules", () => {
        const output = preamble(1, {host: "claude"});
        const selection = output.indexOf("## Tool Selection");
        expect(selection).toBeGreaterThan(-1);
        expect(selection).toBeLessThan(output.indexOf("## Search Before Building"));
    });
});

describe("user-language guidance reaches generated products", () => {
    /**
     * 验证用户语言规则进入完整前言和真实 Skill 产物且运行标记保持不变
     */
    test("keeps semantic messages flexible without changing runtime contracts", () => {
        const generated = readFileSync(join(ROOT, "skills", "plan", "SKILL.md"), "utf8");
        for (const [name, content] of [["resolved preamble", preamble(2)], ["generated Skill", generated]] as const) {
            const flattened = content.replace(/\s+/g, " ");
            for (const phrase of [
                "Ask in the user's current language whether to keep detailed answers or switch to terse",
                "Use the user's current language for every user-visible message below",
                "tell the user in their current language that ParaX is now running v{to}",
                "Tell the user in their current language that the question was auto-decided",
                "Ask in the user's current language whether to add global routing or invoke Skills manually",
            ]) {
                expect(flattened, `${name} is missing: ${phrase}`).toContain(phrase);
            }
            for (const fixed of [
                "EXPLAIN_PROMPTED", "FIRST_TASK", "JUST_UPGRADED", "AUTO_DECIDE",
                "parax-config.ts set explain_level", "parax-question-preference.ts --check",
                "<parax-qid:{question_id}>",
            ]) {
                expect(content, `${name} lost runtime contract: ${fixed}`).toContain(fixed);
            }
            for (const oldCopy of [
                "parax answers in detail by default",
                "Fresh repo — shape it first",
                "Running parax v{to} (just updated!)",
                'say: "Auto-decided',
                'offer once after the answer: "Tune this question',
            ]) {
                expect(content, `${name} still fixes user-facing English: ${oldCopy}`).not.toContain(oldCopy);
            }
        }
    });
});

describe("model patch ordering", () => {
    /**
     * 验证 Claude 专用工具建议只在原生能力层内生效
     */
    test("scopes Claude dedicated tools to the native fallback", () => {
        const raw = readFileSync(join(ROOT, "model-overlays", "claude.md"), "utf8");
        const output = preamble(2, {model: "claude"});
        const generated = readFileSync(join(ROOT, "skills", "plan", "SKILL.md"), "utf8");
        for (const [name, content] of [["raw overlay", raw], ["resolved preamble", output], ["generated Skill", generated]] as const) {
            const flattened = content.replace(/\s+/g, " ");
            expect(flattened, `${name} is missing the native fallback boundary`)
                .toContain("After Tool Selection has selected the agent's native capabilities");
            expect(flattened, `${name} lets native tools outrank integrations`).toContain(
                "This preference never outranks ParaX-integrated or user/session-connected third-party capabilities",
            );
            expect(flattened, `${name} still contains the unscoped native tool preference`)
                .not.toContain("Prefer Read, Edit, Write, Glob, Grep over shell equivalents");
        }
    });

    test("tier 2 places one model patch after AskUserQuestion Format", () => {
        const output = preamble(2, {model: "claude"});
        const askUserQuestion = output.indexOf("## AskUserQuestion Format");
        const patch = output.indexOf("## Model-Specific Behavioral Patch");
        expect(askUserQuestion, "AskUserQuestion Format section is missing").toBeGreaterThan(-1);
        expect(patch, "Model patch section is missing").toBeGreaterThan(-1);
        expect(patch, "Model patch appears before AskUserQuestion Format")
            .toBeGreaterThan(askUserQuestion);

        const count = output.split("## Model-Specific Behavioral Patch").length - 1;
        expect(count, "Model patch appears more than once").toBe(1);
    });

    test("an omitted model does not inject a patch", () => {
        const output = genPreamble(2, RUNTIME_ROOT, BIN, "review", undefined, undefined);
        expect(output).not.toContain("## Model-Specific Behavioral Patch");
    });
});

describe("preamble environment output", () => {
    // 后续章节依赖的前言状态行
    const REQUIRED_ECHOES = [
        "SLUG:", "HAS_ROUTING:", "ROUTING_DECLINED:", "EXPLAIN_LEVEL:",
        "EXPLAIN_PROMPTED:", "EXPLAIN_LEVEL_SET:", "QUESTION_TUNING:",
        "REPO_ROOT:", "BRANCH:", "SESSION_KIND:", "ACTIVATED:",
        "FIRST_LOOP_SHOWN:", "FIRST_TASK:", "PARAX_PLAN_MODE:",
    ];

    for (const value of REQUIRED_ECHOES) {
        test(`prints ${value}`, () => {
            expect(preamble(1)).toContain(`echo "${value}`);
        });
    }

    test("SESSION_KIND accepts three values and falls back to interactive", () => {
        const output = preamble(1);
        expect(output).toContain("in spawned|headless|interactive)");
        expect(output).toContain('_SESSION_KIND="interactive"');
    });

    test("explain preference checks both prompt and explicit-setting signals", () => {
        const output = preamble(1);
        expect(output).toContain(".explain-prompted");
        expect(output).toContain("is-set explain_level");
    });

    test("first-task detection runs only on the watched first activation", () => {
        const output = preamble(1);
        const line = output.split("\n").find((value) => value.includes("parax-first-task-detect"));
        expect(line, "First-task detector is missing").toBeDefined();
        const guard = output.slice(0, output.indexOf(line!));
        expect(guard).toContain('[ "$_ACTIVATED" = "no" ] && [ "$_SESSION_KIND" != "headless" ]');
    });

    test("runtime commands use binDir instead of a Claude path", () => {
        const output = preamble(1);
        expect(output).not.toContain("~/.claude/");
        expect(output).toContain(BIN);
    });
});

describe("Writing Style assembly", () => {
    /**
     * 验证写作规则保留术语解释和用户影响要求
     */
    test("all four writing rules are present", () => {
        const output = preamble(2);
        expect(output).toMatch(/Explain a curated term on first use only when/);
        expect(output).toMatch(/short sentences.*active voice/);
        expect(output).toMatch(/outcome terms/);
        expect(output).toMatch(/user impact/);
    });

    test("terse mode and the current user request can skip the section", () => {
        const output = preamble(2);
        const heading = output.split("\n").find((line) => line.startsWith("## Writing Style"))!;
        expect(heading).toContain("EXPLAIN_LEVEL: terse");
        expect(heading).toMatch(/user's current message/);
    });

    /**
     * 验证术语参考不会冒充用户项目的固定词表
     */
    test("the curated term reference is embedded without claiming the user repository", () => {
        const output = preamble(2);
        expect(output).toContain("ParaX-curated terms that may need explanation:");
        expect(output).toContain("idempotent");
        expect(output).toContain("leader election");
        expect(output).not.toContain("The canonical term list for this repo");
        expect(output).not.toContain("jargon-list.json");
    });

    /**
     * 验证术语解释根据用户理解和当前语境决定
     */
    test("term explanations follow the user's context", () => {
        const output = preamble(2).replace(/\s+/g, " ");
        expect(output).toContain("Do not explain a term merely because the user used it");
        expect(output).toContain("the user may not know it or ambiguity would matter");
        expect(output).not.toContain("even if the user pasted the term");
    });

    /**
     * 提取产物中内联的规范术语表
     * @returns 术语条目
     */
    function terms(): string[] {
        const output = preamble(2);
        const match = output.match(/ParaX-curated terms that may need explanation:\s*([^.]+)\./s);
        expect(match, "Curated term reference is missing").not.toBeNull();
        return match![1]!.split(",").map((term) => term.trim()).filter((term) => term.length > 0);
    }

    test("the term list has a bounded unique and parseable shape", () => {
        const list = terms();
        expect(list.length, "Canonical term list size is outside its supported range")
            .toBeGreaterThanOrEqual(50);
        expect(list.length).toBeLessThanOrEqual(120);

        const seen = new Map<string, string>();
        const duplicates: string[] = [];
        for (const term of list) {
            const key = term.toLowerCase();
            if (seen.has(key)) {
                duplicates.push(term);
            }
            seen.set(key, term);
        }
        expect(duplicates, "Canonical term list contains case-insensitive duplicates").toEqual([]);
        expect(
            list.filter((term) => term.includes(".")),
            "Canonical term list entries must not contain periods",
        ).toEqual([]);
    });

    test("the duplicate guard rejects a real mutation", () => {
        const list = terms();
        const first = list[0]!;
        const mutated = [...list, first];
        expect(mutated.length, "Term-list mutation did not apply").toBe(list.length + 1);

        const seen = new Set<string>();
        const duplicates = mutated.filter((term) => {
            const key = term.toLowerCase();
            if (seen.has(key)) {
                return true;
            }
            seen.add(key);
            return false;
        });
        expect(duplicates, "Duplicate detector accepted a repeated term").toEqual([first]);
    });
});

describe("preamble assembly guards", () => {
    test("invalid tiers throw instead of selecting a default", () => {
        for (const bad of [3, 0, -1, 1.5, null]) {
            expect(() => renderPreambleTier(bad), `tier=${bad} did not throw`)
                .toThrow(/preamble-tier/);
        }
        for (const valid of [1, 2]) {
            expect(() => renderPreambleTier(valid), `tier=${valid} was rejected`).not.toThrow();
        }
    });

    test("the recommended flow keeps plan-case after Autoplan", () => {
        const output = preamble(1);
        expect(output).toContain("plan → autoplan → plan-case → implement → review → ship");
        expect(output).not.toContain("plan → autoplan → implement");
    });

    test("plan-mode rules follow the Bash block and precede guidance gates", () => {
        const output = preamble(1);
        const bash = output.indexOf("## Preamble (run first)");
        const planMode = output.indexOf("## Plan Mode Safe Operations");
        const firstGate = output.indexOf("## First-run guidance");
        const upgrade = output.indexOf("## Upgrade check");
        expect(bash, "Preamble Bash section is missing").toBeGreaterThanOrEqual(0);
        expect(planMode, "Plan-mode rules do not follow the Bash block").toBeGreaterThan(bash);
        expect(firstGate, "First-run guidance is missing").toBeGreaterThan(-1);
        expect(planMode, "Plan-mode rules appear after first-run guidance").toBeLessThan(firstGate);
        expect(planMode, "Plan-mode rules appear after upgrade guidance").toBeLessThan(upgrade);
    });

    test("both tier assemblers filter empty sections", () => {
        const source = readFileSync(join(ROOT, "scripts/resolvers/gen-preamble.ts"), "utf8");
        const joins = [...source.matchAll(/\]\s*(\.filter\(Boolean\))?\s*\.join\(/g)];
        expect(joins.length, "Preamble assembler join points were not parsed").toBe(2);
        for (const [index, match] of joins.entries()) {
            expect(match[1], `Assembler ${index + 1} does not filter empty sections`)
                .toBe(".filter(Boolean)");
        }
    });
});
