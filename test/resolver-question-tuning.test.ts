/**
 * @fileoverview 验证提问调优的宿主分发和 Codex 安全 Skill 接线
 *
 * Tier: gate. Cost: free. Method: invoke the resolver, render host products,
 * and execute the generated event-id command.
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genQuestionTuning} from "../scripts/resolvers/preamble/gen-question-tuning.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites, rewriteCrossSkillPaths} from "../scripts/host-docs.ts";
import {getHostConfig} from "../hosts";

const ROOT = join(import.meta.dir, "..");
const BIN = "${PARAX_ROOT}/bin/";
/**
 * 生成 Claude 宿主的提问调优内容
 * @returns 提问调优内容
 */
const claude = (): string => genQuestionTuning("plan-tune", BIN, "claude");

/**
 * 生成 Codex 宿主的提问调优内容
 * @returns 提问调优内容
 */
const codex = (): string => genQuestionTuning("plan-tune", BIN, "codex");

/**
 * 压平散文换行以便断言
 * @param text 原始散文
 * @returns 压平后的散文
 */
const flat = (text: string): string => text.replace(/\s+/g, " ");

/**
 * 两个宿主都必须有的**真实命令**。codex 上没有钩子,这几条就是全部执法手段;
 * 少一条,那一环在 codex 上就彻底不存在。
 */
const REAL_COMMANDS = [
    "parax-question-preference.ts --check",
    "parax-question-log.ts",
    "parax-question-preference.ts --write",
    "tune: never-ask",
];

/**
 * 只有装了钩子才成立的**指令**。判据取具体机制名,不取 AUTO_DECIDE 这类词——
 * 提问格式段落里也会提到它(解释 `(recommended)` 标签为什么必须留),那是说明不是承诺,
 * 拿词当判据会把无辜的段落一起判死。
 */
const HOOK_ONLY = [
    "PostToolUse hook",
    "PreToolUse enforcement hook",
    // claude 侧钩子是已答问题的唯一写入方;codex 没有钩子,这条反过来就是"没人写日志"。
    "do NOT log answered questions yourself",
];

describe("question tuning host distribution", () => {
    test("Claude output keeps real commands and Hook instructions", () => {
        const out = claude();
        for (const phrase of [...REAL_COMMANDS, ...HOOK_ONLY]) {
            expect(out, `Claude output is missing ${phrase}`).toContain(phrase);
        }
    });

    test("Codex output keeps every real command", () => {
        // 没有 Hook 兜底时，模型必须显式运行这些命令
        const out = codex();
        for (const phrase of REAL_COMMANDS) {
            expect(out, `Codex output is missing ${phrase}`).toContain(phrase);
        }
    });

    test("Codex output removes Hook-dependent instructions", () => {
        const out = codex();
        for (const phrase of HOOK_ONLY) {
            expect(out, `Codex output still contains ${phrase}`).not.toContain(phrase);
        }
    });

    test("Codex output states that question commands run explicitly", () => {
        const out = flat(codex());
        expect(out).toContain("no Question Tuning hooks on this host");
        expect(out, "The explicit command requirement is missing").toContain("run them yourself");
    });

    test("Codex output keeps stable ids without promising automatic backfill", () => {
        const out = codex();
        expect(out).not.toContain("session transcript is imported");
        expect(out).toContain("<parax-qid:{question_id}>");
        expect(out).toContain("parax-codex-session-import.ts");
        expect(out).toContain("not automatic");
    });

    test("Codex output shares one event id across direct and imported records", () => {
        const out = codex();
        expect(out).toContain("<parax-qevent:{question_event_id}>");
        expect(out).toContain('"question_event_id":"<same event id>"');
        expect(out).toContain("same question_event_id");
        expect(claude()).not.toContain("parax-qevent");
    });

    test("the generated event-id command produces a UUID", () => {
        const command = codex().split("\n").find((line) => line.includes("crypto.randomUUID()"));
        expect(command, "The Codex event-id command is missing").toBeDefined();
        const result = Bun.spawnSync(["bash", "-c", command!], {
            cwd: ROOT,
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
    });

    test("an unspecified host defaults to Claude", () => {
        expect(genQuestionTuning("plan-tune", BIN)).toBe(claude());
    });
});

describe("Codex Skill exclusions", () => {
    const skipped = getHostConfig("codex").generation?.skipSkills ?? [];

    test("plan-tune ships because Codex can run its commands", () => {
        expect(skipped, "plan-tune was unexpectedly excluded").not.toContain("plan-tune");
    });

    test("careful freeze and unfreeze ship with the Codex safety Hooks", () => {
        for (const skill of ["careful", "freeze", "unfreeze"]) {
            expect(skipped, `${skill} was omitted from Codex`).not.toContain(skill);
        }
    });

    test("codex stays excluded to prevent recursive self-invocation", () => {
        expect(skipped).toContain("codex");
    });
});

describe("generated Codex host products", () => {
    // 只验生成器不够:它经 preamble 注入,而 preamble 是否注入、技能是否被整个跳过,
    // 都决定这段最终有没有进产物。要按真实渲染链核。
    const codexHost = getHostConfig("codex");
    const skipped = new Set(codexHost.generation?.skipSkills ?? []);
    const templates = [...new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})]
        .filter((rel) => !skipped.has(rel.split("/")[1]!));

    /**
     * 渲染包含提问调优段的 Codex Skill
     * @returns Skill 名称和正文
     */
    function withSection(): Array<{skill: string; body: string}> {
        const out: Array<{skill: string; body: string}> = [];
        for (const rel of templates) {
            const skill = rel.split("/")[1]!;
            let body = renderTemplate(readFileSync(join(ROOT, rel), "utf8"), skill, codexHost);
            body = rewriteCrossSkillPaths(body, codexHost);
            body = applyPathRewrites(body, codexHost);
            if (body.includes("## Question Tuning")) {
                out.push({skill, body});
            }
        }
        return out;
    }

    test("at least one generated Skill contains question tuning", () => {
        expect(withSection().length).toBeGreaterThan(0);
    });

    test("plan-tune is included in generated Codex products", () => {
        expect(templates.map((rel) => rel.split("/")[1]!)).toContain("plan-tune");
    });

    test("generated products keep commands and remove Hook-only instructions", () => {
        for (const {skill, body} of withSection()) {
            for (const phrase of REAL_COMMANDS) {
                expect(body, `${skill} is missing ${phrase}`).toContain(phrase);
            }
            for (const phrase of HOOK_ONLY) {
                expect(body, `${skill} still contains ${phrase}`).not.toContain(phrase);
            }
        }
    });

    test("generated command paths use the Codex runtime root", () => {
        // 命令写错路径 = 每次调用都失败,而失败是静默的(|| true),功能悄悄归零。
        for (const {skill, body} of withSection()) {
            const line = body.split("\n").find((l) => l.includes("parax-question-preference.ts --check"));
            expect(line, `${skill} is missing the --check command`).toBeDefined();
            expect(line!, `${skill} did not rewrite the command path`).toContain("PARAX_ROOT:-$HOME/.codex/parax");
        }
    });
});

describe("Claude question-tuning constraints", () => {
    const flat = genQuestionTuning("review", "${PARAX_ROOT}/bin/", "claude")
        .replace(/\s+/g, " ");

    test("the Hook is the only writer for answered-question logs", () => {
        // 日志去重按 (source, tool_use_id) 判，模型自己再写一条会带上不同的 source，
        // 两条都落盘，统计翻倍。这条只对装了钩子的宿主成立。
        expect(flat, "missing the prohibition on duplicate answered-question logs")
            .toContain("do NOT log answered questions yourself");
        expect(flat, "missing the reason for single-writer logging")
            .toContain("the hook is the single writer for asked questions");
    });

    test("AUTO_DECIDE records auto-decided outcomes when no Hook runs", () => {
        // 这一支工具压根没被调用，没有钩子会触发。不补的话，被自动答掉的问题
        // 在统计里完全不存在 —— 而那正是最该被看见的一类。
        expect(flat, "missing the explicit auto-decision logging rule")
            .toContain("no hook fires — log the auto-decision yourself");
        expect(flat, "auto-decision record is missing source:auto-decided").toContain('"source":"auto-decided"');
    });

    test("registered logs use registry keys instead of display letters", () => {
        const outputs = [
            genQuestionTuning("plan", BIN, "claude"),
            genQuestionTuning("plan", BIN, "codex"),
        ].map((output) => output.replace(/\s+/g, " "));
        for (const output of outputs) {
            expect(output).toContain(
                "For a registered question, both `user_choice` and `recommended` use the matching option key",
            );
            expect(output).toContain(
                "`plan-premises-confirm`: `accept`, `revise`, `reject`",
            );
        }
    });

    test("--check includes the question summary for the classifier", () => {
        // 注册表里没有的 id 靠这句摘要做关键词单向判定，挡住「撤不回的问题被自动答掉」。
        // 少了摘要，那道闸对所有临时 id 静默失效。
        expect(flat, "--check does not require a summary")
            .toContain('--check "<question_id>" "<one-line question summary>"');
        expect(flat, "missing the summary classifier explanation")
            .toContain("it feeds the keyword one-way classifier, which blocks auto-decide on destructive questions");
    });

    test("temporary ids have stable characters and length on both hosts", () => {
        // 不写死的话，同一道题在不同会话里会拿到形状不同的 id，
        // 偏好是按 id 存的，存了也永远命不中。
        expect(flat, "temporary ids lack character or length constraints").toContain("kebab-case ASCII, ≤64 chars");
        // codex 侧的 id 完全由模型自己产，更容易漂。
        expect(codex(), "Codex output lacks temporary-id constraints").toContain("kebab-case ASCII, ≤64 chars");
    });
});
