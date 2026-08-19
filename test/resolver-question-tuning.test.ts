/**
 * @fileoverview 提问调优段落的宿主分发,以及哪些技能整个不发给 codex。
 *
 * 两件事共用同一条判据:**钩子拿走之后还剩什么**。
 * - plan-tune 底下是命令行(bin/parax-question-preference.ts、bin/parax-question-log.ts),
 *   模型自己就能调。钩子的作用是"模型忘了也照样执行"。没钩子 = 打折,不归零 → 发。
 * - careful / freeze / unfreeze 的执法点是拦住模型自己的动作。让模型自己拦自己等于没拦,
 *   而 codex 既没有钩子机制、frontmatter 又只保留 name/description。没钩子 = 归零 → 不发。
 *
 * Tier: gate. Cost: free. Method: 直接调生成器 + 按真实渲染链核产物 + 抽事件编号命令真跑。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genQuestionTuning} from "../scripts/resolvers/preamble/gen-question-tuning.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites, rewriteCrossSkillPaths} from "../scripts/host-docs.ts";
import {getHostConfig} from "../hosts/index.ts";

const ROOT = join(import.meta.dir, "..");
const BIN = "${PARAX_ROOT}/bin/";
const claude = (): string => genQuestionTuning("plan-tune", BIN, "claude");
const codex = (): string => genQuestionTuning("plan-tune", BIN, "codex");
/** 散文断言前压平换行:整段是折行排版的,逐字串会被行尾切开。 */
const flat = (s: string): string => s.replace(/\s+/g, " ");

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

describe("提问调优段落按宿主分发", () => {
    test("claude 版:真命令与钩子指令都在", () => {
        const out = claude();
        for (const phrase of [...REAL_COMMANDS, ...HOOK_ONLY]) {
            expect(out, `claude 版缺少 ${phrase}`).toContain(phrase);
        }
    });

    test("codex 版:真命令一条不少", () => {
        // 没有钩子兜底,模型不跑这几条就等于整个功能不存在。
        const out = codex();
        for (const phrase of REAL_COMMANDS) {
            expect(out, `codex 版缺少 ${phrase}`).toContain(phrase);
        }
    });

    test("codex 版剥掉所有依赖钩子的指令", () => {
        const out = codex();
        for (const phrase of HOOK_ONLY) {
            expect(out, `codex 版仍留着 ${phrase}`).not.toContain(phrase);
        }
    });

    test("codex 版明说这台宿主没有钩子、命令得自己跑", () => {
        // 不写清楚的话,模型会以为背后有东西兜底,漏跑一次也不当回事。
        const out = flat(codex());
        expect(out).toContain("no hooks on this host");
        expect(out, "没写明命令要模型自己跑").toContain("run them yourself");
    });

    test("codex 版不承诺自动回填,但保留补录所需的稳定编号", () => {
        const out = codex();
        expect(out).not.toContain("session transcript is imported");
        expect(out).toContain("<parax-qid:{question_id}>");
        expect(out).toContain("parax-codex-session-import.ts");
        expect(out).toContain("not automatic");
    });

    test("codex 版为每次真实提问生成独立事件编号并交给直记和补录共用", () => {
        const out = codex();
        expect(out).toContain("<parax-qevent:{question_event_id}>");
        expect(out).toContain('"question_event_id":"<same event id>"');
        expect(out).toContain("same question_event_id");
        expect(claude()).not.toContain("parax-qevent");
    });

    test("codex 版写出的事件编号生成命令能真实产出 UUID", () => {
        const command = codex().split("\n").find((line) => line.includes("crypto.randomUUID()"));
        expect(command, "codex 版没有事件编号生成命令").toBeDefined();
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

    test("未指定宿主时按 claude 处理", () => {
        expect(genQuestionTuning("plan-tune", BIN)).toBe(claude());
    });
});

describe("哪些技能整个不发给 codex", () => {
    const skipped = getHostConfig("codex").generation?.skipSkills ?? [];

    test("plan-tune 必须发 —— 它靠命令行干活,codex 跑得动", () => {
        expect(skipped, "plan-tune 又被排除了").not.toContain("plan-tune");
    });

    test("careful / freeze / unfreeze 必须继续跳过 —— 它们靠钩子拦人", () => {
        // 这三个的执法全在 PreToolUse 拦截上,而 codex 生成时 frontmatter 只保留
        // name/description,钩子声明整段被剥,codex 本身也没有钩子机制。
        // 发过去就是一个写着"我会拦住 rm -rf"、实际什么都不做的技能。
        for (const skill of ["careful", "freeze", "unfreeze"]) {
            expect(skipped, `${skill} 被放出去了 —— 它在 codex 上一行都执行不了`).toContain(skill);
        }
    });

    test("codex 这个壳继续跳过 —— 装进 codex 就成了自己调自己", () => {
        expect(skipped).toContain("codex");
    });
});

describe("codex 宿主的真实产物", () => {
    // 只验生成器不够:它经 preamble 注入,而 preamble 是否注入、技能是否被整个跳过,
    // 都决定这段最终有没有进产物。要按真实渲染链核。
    const codexHost = getHostConfig("codex");
    const skipped = new Set(codexHost.generation?.skipSkills ?? []);
    const templates = [...new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})]
        .filter((rel) => !skipped.has(rel.split("/")[1]!));

    /**
     * codex 版里实际带这一段的技能产物。三步与 gen-skill-docs.ts:184-186 同序:
     * 渲染 → 跨技能路径改写 → 宿主路径改写。少最后一步,断言看到的就不是落盘的那份。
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

    test("有技能真的带上了这一段——防改了生成器而产物里一行都没有", () => {
        expect(withSection().length).toBeGreaterThan(0);
    });

    test("plan-tune 自己也进了 codex 产物 —— 否则偏好设了没有界面去看", () => {
        expect(templates.map((rel) => rel.split("/")[1]!)).toContain("plan-tune");
    });

    test("带这一段的产物都有真命令,且不留依赖钩子的指令", () => {
        for (const {skill, body} of withSection()) {
            for (const phrase of REAL_COMMANDS) {
                expect(body, `${skill} 缺少 ${phrase}`).toContain(phrase);
            }
            for (const phrase of HOOK_ONLY) {
                expect(body, `${skill} 仍留着 ${phrase}`).not.toContain(phrase);
            }
        }
    });

    test("产物里的命令路径经宿主改写,不留裸 ${PARAX_ROOT}", () => {
        // 命令写错路径 = 每次调用都失败,而失败是静默的(|| true),功能悄悄归零。
        for (const {skill, body} of withSection()) {
            const line = body.split("\n").find((l) => l.includes("parax-question-preference.ts --check"));
            expect(line, `${skill} 找不到 --check 那一行`).toBeDefined();
            expect(line!, `${skill} 的命令路径没被宿主改写`).toContain("PARAX_ROOT:-$HOME/.codex/skills/parax");
        }
    });
});

describe("claude 版的四条硬约束", () => {
    const flat = genQuestionTuning("review", "${PARAX_ROOT}/bin/", "claude")
        .replace(/\s+/g, " ");

    test("钩子是已答问题日志的唯一写入方", () => {
        // 日志去重按 (source, tool_use_id) 判，模型自己再写一条会带上不同的 source，
        // 两条都落盘，统计翻倍。这条只对装了钩子的宿主成立。
        expect(flat, "没写「不许自己记已答问题」")
            .toContain("do NOT log answered questions yourself");
        expect(flat, "没说清为什么 —— 少了理由，下一个人会以为这是漏写")
            .toContain("the hook is the single writer for asked questions");
    });

    test("AUTO_DECIDE 跳过工具调用时，模型要自己补一条 auto-decided 记录", () => {
        // 这一支工具压根没被调用，没有钩子会触发。不补的话，被自动答掉的问题
        // 在统计里完全不存在 —— 而那正是最该被看见的一类。
        expect(flat, "没写自动决定这一支要自己补日志")
            .toContain("no hook fires — log the auto-decision yourself");
        expect(flat, "补的记录没标 source:auto-decided").toContain('"source":"auto-decided"');
    });

    test("注册问题日志使用注册表键，不使用界面字母", () => {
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

    test("--check 必须带问题摘要，喂给单向闸分类器", () => {
        // 注册表里没有的 id 靠这句摘要做关键词单向判定，挡住「撤不回的问题被自动答掉」。
        // 少了摘要，那道闸对所有临时 id 静默失效。
        expect(flat, "--check 没要求带摘要")
            .toContain('--check "<question_id>" "<one-line question summary>"');
        expect(flat, "没说清摘要是干什么用的")
            .toContain("it feeds the keyword one-way classifier, which blocks auto-decide on destructive questions");
    });

    test("临时 id 的字符集与长度写死，两个宿主都要", () => {
        // 不写死的话，同一道题在不同会话里会拿到形状不同的 id，
        // 偏好是按 id 存的，存了也永远命不中。
        expect(flat, "临时 id 没有字符集/长度约束").toContain("kebab-case ASCII, ≤64 chars");
        // codex 侧的 id 完全由模型自己产，更容易漂。
        expect(codex(), "codex 版没有临时 id 约束").toContain("kebab-case ASCII, ≤64 chars");
    });
});
