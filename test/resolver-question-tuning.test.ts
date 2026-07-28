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
const BIN = "${CLAUDE_PLUGIN_ROOT}/bin/";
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
