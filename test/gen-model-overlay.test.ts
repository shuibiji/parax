/**
 * @fileoverview 验证模型补充规则的读取、继承和优先级说明
 */
import {describe, expect, test} from "bun:test";
import {spawnSync, type SpawnSyncReturns} from "node:child_process";
import {chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {pathToFileURL} from "node:url";
import {join} from "node:path";

import {ALL_MODEL_NAMES} from "../scripts/models.ts";
import {genModelOverlay} from "../scripts/resolvers/preamble/gen-model-overlay.ts";

const ROOT = join(import.meta.dir, "..");
// 一般模型类别的优先级说明
const ORDINARY_NOTE = "the skill wins. Treat these as preferences, not rules.";
// gpt-5.6-sol 专用的优先级说明
const SOL_NOTE = "Never use this patch to skip a concrete requirement.";
// 各模型类别自己的补充规则里与合同内容逐项对应的句子，第一句是这一类独有的标题
const RULES: Record<string, string[]> = {
    "claude": [
        "**Todo-list discipline.**",
        "mark each task complete individually as you finish it. Do not batch-complete at the end.",
        "mark it skipped with a one-line reason.",
        "Prefer Read, Edit, Write, Glob, Grep over shell equivalents (cat, sed, find, grep).",
    ],
    "opus-4-7": [
        "**Pace questions to the skill.**",
        "Use the question tool, stop, and wait for the user's response",
        "Complete them quickly and move on. Reserve extended thinking for genuinely hard subproblems",
        "If a step in the skill's workflow tells you to `STOP. AskUserQuestion`, ask one question per turn",
        "Do not batch. A finding with an \"obvious fix\" is still a finding and still needs user approval",
        "Only batch clarifying questions upfront when the workflow has no such step and you need multiple unrelated clarifications",
        "When in doubt, ask one question per turn.",
        "Do what the user explicitly asked, and deliver the full scope of it.",
        "clarify it once at the pace set by the workflow. Then carry out the full request.",
    ],
    "opus-4-8": [
        "**Pace questions to the skill.**",
        "Complete them quickly and move on. Reserve extended thinking for genuinely hard subproblems",
        "If a step in the skill's workflow tells you to `STOP. AskUserQuestion`, ask one question per turn",
        "Do not batch. A finding with an \"obvious fix\" is still a finding and still needs user approval",
        "Only batch clarifying questions upfront when the workflow has no such step and you need multiple unrelated clarifications",
        "When in doubt, ask one question per turn.",
        "Do what the user explicitly asked, and deliver the full scope of it.",
        "clarify it once at the pace set by the workflow. Then carry out the full request.",
    ],
    "fable-5": [
        "**Act when you have enough to act.**",
        "Do not re-derive facts already established in the conversation, re-litigate a decision the user has already made",
        "or narrate options you will not pursue in user-facing messages.",
        "Give a recommendation, not an exhaustive survey. This does not apply to thinking blocks.",
        "check each claim against a tool result from this session. Report only work you can point to; if something is not yet verified, say so.",
        "If tests fail, say so with the output; if a step was skipped, say that; when something is done and verified, state it plainly without hedging.",
        "the deliverable is your assessment: report findings and stop. Don't apply a change until they ask.",
        "Before a state-changing command (restart, delete, config edit), confirm the evidence supports that specific action.",
        "hand them to sub-agents and keep working while they run",
        "Intervene if a sub-agent goes off track or is missing context.",
    ],
    "sonnet-5": [
        "**Instructions are read literally.**",
        "Do not silently generalize an instruction from one item to the next; when something should apply broadly, say so.",
        "Keep the work to what was asked. If reasoning looks shallow on a genuinely complex task, raise the thinking effort.",
        "Shorter on lookups, longer on open-ended analysis. When a specific length or format is required, follow the explicit request and any example given.",
    ],
    "gpt": [
        "**Completion bias.**",
        "Do not end your turn with a partial solution when the full solution is reachable.",
        "If something is ambiguous, make your best judgment and proceed; ask only when you are genuinely blocked.",
        "pick the best option yourself, execute it, and report the result.",
        "Skip \"Great question!\", \"Let me help with that\", and restating the user's request.",
        "If the skill includes an AskUserQuestion Format section, follow it for both tool calls and prose questions.",
        "Completion bias never overrides STOP points or question gates.",
    ],
    "gpt-5.4": [
        "**Anti-verbosity.**",
        "Status updates: one line, not a paragraph.",
        "Code explanations: only when the user asked for one, or when the code is genuinely surprising.",
        "Do not narrate what you are about to do. Just do it.",
        "Do not repeat the user's request back to them.",
        "show the changed lines with minimal surrounding context.",
        "Use Markdown headings only when the answer has structure.",
        "Cap answers at the shortest form that contains the answer.",
    ],
    "gpt-5.6-sol": [
        "**The explicit task is the boundary.**",
        "Interpret \"complete,\" \"full,\" \"exhaustive,\" \"every,\" and \"100%\" as complete within that boundary, never as permission to widen it.",
        "Related but unnecessary refactors, extra defenses, migrations, cleanup, and pre-existing issues are findings, not implementation work. Mention them briefly at handoff",
        "stop widening the search unless a concrete contradiction or failed acceptance criterion requires more evidence.",
        "run one clean relevant verification pass. If it passes, stop and report.",
        "Do not repeat passing checks, reopen settled questions, or harden hypothetical failure modes",
        "Do not use the boundary to skip a required workflow step, safety gate, relevant regression test, edge case, or error path.",
        "The boundary does not compress questions",
        "If the skill includes an AskUserQuestion Format section, follow it for both tool calls and prose questions.",
        "When a skill workflow says STOP or asks via AskUserQuestion, that gate wins",
    ],
    "gemini": [
        "**Conciseness.**",
        "Aim for under 3 lines of non-code text in routine responses unless the user explicitly asks for detail. Code blocks and command output do not count toward that target.",
        "Run commands and show results rather than explaining what commands you would run.",
        "Tables, bullet points, and code blocks beat prose for lists of things.",
    ],
    "o-series": [
        "**Conclusion plus evidence.**",
        "Do not expose chain-of-thought in outputs unless the user asks to see your reasoning. Surface the conclusion and its evidence",
        "Present analysis, options, and comparisons as tables or bullet points",
        "Do not stop with a partial solution when the full one is reachable, but STOP points, AskUserQuestion gates, and review gates always win.",
    ],
};
// 被测的隔离输入：补充规则文件、模型类别和期望结尾
type IsolatedCase = {name: string; files: Record<string, string>; model: string; expected: string};

/**
 * 把连续空白换成一个空格，检查不受换行位置影响
 * @param value 生成的文字
 */
function flat(value: string): string {
    return value.replace(/\s+/g, " ");
}

/**
 * 把真实模块复制到临时目录，用指定的补充规则文件运行
 * @param files 补充规则文件名和内容
 * @param run 拿到隔离模块后的回调
 */
async function withIsolatedOverlays(
    files: Record<string, string>,
    run: (module: typeof import("../scripts/resolvers/preamble/gen-model-overlay.ts"), overlays: string) => void,
): Promise<void> {
    const root = mkdtempSync(join(tmpdir(), "parax-overlay-"));
    try {
        const moduleDir = join(root, "scripts", "resolvers", "preamble");
        const overlays = join(root, "model-overlays");
        mkdirSync(moduleDir, {recursive: true});
        mkdirSync(overlays);
        const modulePath = join(moduleDir, "gen-model-overlay.ts");
        copyFileSync(join(ROOT, "scripts/resolvers/preamble/gen-model-overlay.ts"), modulePath);
        for (const [name, body] of Object.entries(files)) {
            writeFileSync(join(overlays, `${name}.md`), body);
        }
        run(await import(pathToFileURL(modulePath).href), overlays);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
}

/**
 * 在独立进程里生成补充规则，收集输出、错误和退出状态
 * @param overlays 隔离的补充规则目录
 * @param model 模型类别
 */
function runOverlay(overlays: string, model: string): SpawnSyncReturns<string> {
    const modulePath = join(overlays, "../scripts/resolvers/preamble/gen-model-overlay.ts");
    const script = `import {genModelOverlay} from ${JSON.stringify(pathToFileURL(modulePath).href)};
console.log(JSON.stringify(genModelOverlay(${JSON.stringify(model)})));
console.log("INDEPENDENT_STEP");`;
    return spawnSync(process.execPath, ["-e", script], {encoding: "utf8"});
}

describe("genModelOverlay", () => {
    test("returns nothing without a model", () => {
        expect(genModelOverlay()).toBe("");
    });

    test("every model category has its contract rules under the heading and the precedence note", () => {
        for (const model of ALL_MODEL_NAMES) {
            const output = genModelOverlay(model);
            expect(output.startsWith(`## Model-Specific Behavioral Patch (${model})\n\n`), model).toBe(true);
            expect(flat(output), model).toContain(model === "gpt-5.6-sol" ? SOL_NOTE : ORDINARY_NOTE);
            for (const rule of RULES[model]!) {
                expect(flat(output), model).toContain(rule);
            }
            if (model === "claude") {
                expect(flat(output), model).toMatch(/For complex operations(?: \([^)]*\))?, briefly state your approach before executing/);
            }
            if (model === "opus-4-7") {
                expect(output, model).not.toContain("**Batch your questions.**");
            }
            expect(output).not.toContain("{{INHERIT:");
        }
    });

    test("ordinary categories subordinate the rules to the skill", () => {
        const output = genModelOverlay("claude");
        expect(flat(output)).toContain("**subordinate** to skill workflow, STOP points, AskUserQuestion gates, plan-mode safety, and review gates.");
        expect(flat(output)).toContain(ORDINARY_NOTE);
        expect(output).toContain(readFileSync(join(ROOT, "model-overlays", "claude.md"), "utf8").trim());
    });

    test("Sol rules only scope completeness words and when to stop, and concrete requirements still win", () => {
        const output = genModelOverlay("gpt-5.6-sol");
        expect(flat(output)).toContain("They govern ambiguous completeness words such as `complete`, `full`, `every`, `exhaustive`, and `100%`, and when to stop iterating on work the user did not ask for.");
        expect(flat(output)).toContain("Concrete skill workflow steps, STOP points, AskUserQuestion gates, plan-mode safety, required tests, skill-mandated re-verification and re-review loops, and review gates still win. Never use this patch to skip a concrete requirement.");
        expect(output).not.toContain("Treat these as preferences");
    });

    test("child categories carry their parent's rules first", () => {
        const claude = readFileSync(join(ROOT, "model-overlays", "claude.md"), "utf8").trim();
        const gpt = readFileSync(join(ROOT, "model-overlays", "gpt.md"), "utf8").trim();
        for (const model of ["opus-4-7", "opus-4-8", "fable-5", "sonnet-5"]) {
            expect(genModelOverlay(model)).toContain(`\n\n${claude}\n\n`);
        }
        expect(genModelOverlay("gpt-5.4")).toContain(`\n\n${gpt}\n\n`);
        expect(genModelOverlay("gpt-5.6-sol")).not.toContain(gpt);
    });

    test("the parent categories do not carry their children's rules", () => {
        for (const child of ["opus-4-7", "fable-5", "sonnet-5"]) {
            expect(genModelOverlay("claude"), child).not.toContain(RULES[child]![0]!);
        }
        expect(genModelOverlay("gpt")).not.toContain(RULES["gpt-5.4"]![0]!);
    });

    test("a category without a rules file returns nothing", async () => {
        await withIsolatedOverlays({}, (_module, overlays) => {
            const result = runOverlay(overlays, "claude");
            expect(result.status).toBe(0);
            expect(result.stdout).toBe('""\nINDEPENDENT_STEP\n');
            expect(result.stderr).toBe("");
        });
    });

    test.each([
        {name: "an unreadable file", model: "base", target: "base.md", errorFile: "base.md", expected: ""},
        {name: "an unreadable parent", model: "child", target: "base.md", errorFile: "base.md", expected: "Child policy"},
        {name: "an inaccessible directory", model: "child", target: ".", errorFile: "child.md", expected: ""},
    ])("continues after $name with a visible error", async ({model, target, errorFile, expected}) => {
        await withIsolatedOverlays({base: "Base policy", child: "{{INHERIT:base}}\nChild policy"}, (module, overlays) => {
            const blockedPath = join(overlays, target);
            chmodSync(blockedPath, 0o000);
            try {
                const result = runOverlay(overlays, model);
                expect(result.status).toBe(0);
                const [body, continuation] = result.stdout.trimEnd().split("\n");
                const output = JSON.parse(body!);
                if (expected === "") {
                    expect(output).toBe("");
                } else {
                    expect(output).toContain(expected);
                    expect(output).not.toContain("Base policy");
                }
                expect(continuation).toBe("INDEPENDENT_STEP");
                expect(result.stderr).toContain(`cannot read model overlay ${join(overlays, errorFile)}:`);
                expect(result.stderr).toContain("EACCES");
            } finally {
                chmodSync(blockedPath, target === "." ? 0o755 : 0o644);
            }
            const restored = module.genModelOverlay(model);
            expect(restored).toContain("Base policy");
            if (model === "child") {
                expect(restored).toContain("Child policy");
            }
        });
    });
});

describe("isolated model overlay inputs", () => {
    test.each<IsolatedCase>([
        {name: "inheritance from a dotted model name with a suffix", files: {"gpt-5.6-sol": "Base policy", "gpt-5.4": "{{INHERIT:gpt-5.6-sol}}\nChild policy"}, model: "gpt-5.4", expected: "Base policy\n\nChild policy"},
        {name: "missing parent", files: {"child": "{{INHERIT:missing}}\nChild policy"}, model: "child", expected: "Child policy"},
        {name: "cycle", files: {"alpha": "{{INHERIT:beta}}\nAlpha policy", "beta": "{{INHERIT:alpha}}\nBeta policy"}, model: "alpha", expected: "Beta policy\n\nAlpha policy"},
        {name: "empty file", files: {"empty": "  \n"}, model: "empty", expected: ""},
    ])("handles $name without touching the project rules", async ({files, model, expected}) => {
        await withIsolatedOverlays(files, (module) => {
            const output = module.genModelOverlay(model);
            if (expected === "") {
                expect(output).toBe("");
            } else {
                expect(output.endsWith(expected)).toBe(true);
                expect(output).not.toContain("{{INHERIT:");
            }
        });
    });
});
