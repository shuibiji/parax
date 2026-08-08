/**
 * @fileoverview 提问调优段落的宿主分发。
 *
 * 这段里其实是两件事:一件依赖 Claude 的钩子(查偏好、替用户答、自动记账),
 * 另一件不依赖(在问题文本里埋编号标记)。codex 没有钩子,所以前者必须剥干净——
 * 发过去只剩"钩子会自动答"的空头支票;后者必须留下——codex 会话事后要靠这个
 * 标记被回填进提问日志,没有它就只剩内容 hash 编号,内容一改编号就变,
 * 用户永远没法说"这题以后别问了"。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genQuestionTuning} from "../scripts/resolvers/preamble/gen-question-tuning.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {getHostConfig} from "../hosts/index.ts";

const ROOT = join(import.meta.dir, "..");
const BIN = "${PARAX_ROOT}/bin/";
const claude = (): string => genQuestionTuning("plan-tune", BIN, "claude");
const codex = (): string => genQuestionTuning("plan-tune", BIN, "codex");

/**
 * 只有在有钩子时才成立的**指令**。判据取具体命令与钩子名,不取 AUTO_DECIDE 这类词——
 * 提问格式段落里也会提到它(解释 `(recommended)` 标签为什么必须留),那是说明不是承诺,
 * 拿词当判据会把无辜的段落一起判死。
 */
const HOOK_ONLY = [
    "parax-question-preference.ts --check",
    "parax-question-log.ts",
    "PostToolUse hook",
    "PreToolUse enforcement hook",
    "tune: never-ask",
];

describe("提问调优段落按宿主分发", () => {
    test("claude 版两半都在", () => {
        const out = claude();
        expect(out).toContain("<parax-qid:{question_id}>");
        for (const phrase of HOOK_ONLY) {
            expect(out, `claude 版缺少 ${phrase}`).toContain(phrase);
        }
    });

    test("codex 版留下埋编号标记那一节", () => {
        const out = codex();
        expect(out).toContain("<parax-qid:{question_id}>");
        // 标记要能被回填工具认出来,得跟着问题一起出现在渲染文本里
        expect(out).toContain("question text");
    });

    test("codex 版剥掉所有依赖钩子的承诺", () => {
        const out = codex();
        for (const phrase of HOOK_ONLY) {
            expect(out, `codex 版仍留着 ${phrase}`).not.toContain(phrase);
        }
    });

    test("codex 版明说标记只用于事后回填,不承诺当场生效", () => {
        // 不写清楚的话,读到"埋个标记"的模型会以为埋了就会被自动处理。
        expect(codex()).toContain("no hooks");
    });

    test("未指定宿主时按 claude 处理", () => {
        expect(genQuestionTuning("plan-tune", BIN)).toBe(claude());
    });
});

describe("codex 宿主的真实产物", () => {
    // 只验生成器不够:它经 preamble 注入,而 preamble 是否注入、技能是否被整个跳过,
    // 都决定这段最终有没有进产物。要按真实渲染链核。
    const codexHost = getHostConfig("codex");
    const skipped = new Set(codexHost.generation?.skipSkills ?? []);
    const templates = [...new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})]
        .filter((rel) => !skipped.has(rel.split("/")[1]!));

    /** codex 版里实际带这一段的技能产物。 */
    function withSection(): Array<{skill: string; body: string}> {
        const out: Array<{skill: string; body: string}> = [];
        for (const rel of templates) {
            const skill = rel.split("/")[1]!;
            const body = renderTemplate(readFileSync(join(ROOT, rel), "utf8"), skill, codexHost);
            if (body.includes("## Question Tuning")) {
                out.push({skill, body});
            }
        }
        return out;
    }

    test("有技能真的带上了这一段——防改了生成器而产物里一行都没有", () => {
        expect(withSection().length).toBeGreaterThan(0);
    });

    test("带这一段的产物都有埋标记指示,且不留依赖钩子的指令", () => {
        for (const {skill, body} of withSection()) {
            expect(body, `${skill} 缺埋标记指示`).toContain("<parax-qid:");
            for (const phrase of HOOK_ONLY) {
                expect(body, `${skill} 仍留着 ${phrase}`).not.toContain(phrase);
            }
        }
    });
});

/*
 * 与上游 gstack 比对（2026-08-06）查出：下面四处 parax 比 gstack `question-tuning.ts`
 * 严，而当时一条守卫都没有。gstack 那边没有它们，所以下次「向上游看齐」时
 * 它们是最先被当成多余删掉的 —— **下面这个 describe 就是拦这个的**，已经补上了。
 */
describe("★ 比 gstack 多出来的四条约束，不许被「对齐上游」删掉", () => {
    const flat = genQuestionTuning("review", "${PARAX_ROOT}/bin/", "claude")
        .replace(/\s+/g, " ");

    test("★ 钩子是日志的唯一写入方，模型不许自己记已答问题", () => {
        // gstack 让模型和钩子都写，靠 (source, tool_use_id) 去重。
        // parax 的去重接不住第二次写入 —— 两条都留下，统计直接翻倍。
        expect(flat, "没写「不许自己记已答问题」")
            .toContain("do NOT log answered questions yourself");
        expect(flat, "没说清为什么 —— 少了理由，下一个人会以为这是漏写")
            .toContain("the hook is the single writer for asked questions");
    });

    test("★ AUTO_DECIDE 跳过工具调用时，要自己补一条 auto-decided 记录", () => {
        // 这一支没有钩子会触发（工具压根没被调用）。不补的话，
        // 被自动答掉的问题在统计里完全不存在 —— 而那正是最该被看见的一类。
        expect(flat, "没写自动决定这一支要自己补日志")
            .toContain("no hook fires — log the auto-decision yourself");
        expect(flat, "补的记录没标 source:auto-decided").toContain('"source":"auto-decided"');
    });

    test("★ --check 必须带问题摘要，喂给单向闸分类器", () => {
        // gstack 只传 id。parax 多传一句摘要：注册表里没有的 id 靠它做关键词
        // 单向判定，挡住「撤不回的问题被自动答掉」。少了摘要，那道闸对所有
        // 临时 id 静默失效。
        expect(flat, "--check 没要求带摘要")
            .toContain('--check "<question_id>" "<one-line question summary>"');
        expect(flat, "没说清摘要是干什么用的")
            .toContain("it feeds the keyword one-way classifier, which blocks auto-decide on destructive questions");
    });

    test("★ 临时 id 的字符集与长度写死", () => {
        // 不写死的话，同一道题在不同会话里会拿到形状不同的 id，
        // 偏好是按 id 存的，存了也永远命不中。
        expect(flat, "临时 id 没有字符集/长度约束").toContain("kebab-case ASCII, ≤64 chars");
    });

    test("★ 非 claude 宿主留标记的理由要写明，不能只留一句「留着」", () => {
        // 剥掉标记的话，事后回填时问题只剩内容 hash 当 id —— 文字一改 id 就变，
        // 用户永远没法说「这题以后别问了」。理由不写，下一个人会顺手把它一起剥掉。
        const codex = genQuestionTuning("review", "$PARAX_ROOT/bin/", "codex").replace(/\s+/g, " ");
        expect(codex, "没写清标记是让 id 跨会话保持一致的那个东西")
            .toContain("the marker is what lets a question keep the same id across runs");
        expect(codex, "没写清剥掉之后会退化成什么")
            .toContain("the imported question gets a content hash instead");
    });
});
