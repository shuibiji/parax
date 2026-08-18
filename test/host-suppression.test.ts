/**
 * @fileoverview 宿主边界的黑盒测试,两个方向都管。
 *
 * 一个方向：Codex 宿主不能把本地 Codex 冒充外部声音。代码 diff 中调用 Codex
 * 自身的对抗步骤必须删除；规划复核必须保留，但生成明确的 single-host 版本。同模型的
 * 并行清单仍要生成，并使用 Codex 原生代理参数。这里分别验证删除、保留和代理语法。
 *
 * 另一个方向:生成器同时服务两个宿主,只改一边很容易漏到另一边。落盘的 claude 产物
 * 里不许出现任何 codex 侧的路径或措辞 —— 那种漏出去不会报错,只会让 claude 用户
 * 拿到一份指向不存在路径的手册。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {getHostConfig} from "../hosts/index.ts";

const ROOT = join(import.meta.dir, "..");
const REVIEW_TMPL = readFileSync(join(ROOT, "skills/review/SKILL.md.tmpl"), "utf8");
const PLAN_REVIEW_TMPL = readFileSync(
    join(ROOT, "skills/plan-review/sections/review-sections.md.tmpl"),
    "utf8",
);

const claude = () => renderTemplate(REVIEW_TMPL, "review", getHostConfig("claude"));
const codex = () => renderTemplate(REVIEW_TMPL, "review", getHostConfig("codex"));
const codexPlanReview = () =>
    renderTemplate(PLAN_REVIEW_TMPL, "plan-review", getHostConfig("codex"));

describe("codex 宿主宏剥离", () => {
    test("清单派发段按宿主生成各自支持的代理语法", () => {
        const claudeOut = claude();
        const codexOut = codex();
        expect(claudeOut).toContain("### Selection (rules, no script)");
        expect(claudeOut).toContain('subagent_type: "general-purpose"');
        expect(codexOut).toContain("### Selection (rules, no script)");
        expect(codexOut).toContain("spawn_agent");
        expect(codexOut).toContain("wait_agent");
        expect(codexOut).toContain("fork_context: false");
    });

    test("codex 清单段没有 Claude 的代理参数", () => {
        const out = codex();
        expect(out).not.toContain("subagent_type");
        expect(out).not.toContain("run_in_background");
        expect(out).not.toContain('isolation: "worktree"');
        expect(out).not.toContain("Agent tool call");
    });

    test("对抗步在 codex 版里剥掉——不能让 Codex 调用 Codex", () => {
        // 锚点必须是这段宏**真正产出的文字**。拿 token 名("REVIEW_ADVERSARIAL_STEP")
        // 去断言是假的:占位符在构建时早被替换掉了,两个构建里都是 0 次,断言永远为真——
        // 哪怕 codex 版真把"调用 Codex"整段留着,那种测试也照样绿。
        // parax-codex.ts probe 是对抗步调 Codex 的入口,只有它在才说明这段没被剥。
        expect(claude()).toContain("parax-codex.ts probe");
        expect(codex()).not.toContain("parax-codex.ts probe");
    });

    test("规划复核在 codex 版里保留为 single-host review", () => {
        expect(getHostConfig("codex").suppressedResolvers).not.toContain("OUTSIDE_VOICE");
        const output = codexPlanReview();
        expect(output).toContain("[external-claude-unavailable]");
        expect(output).toContain("Cross-model: N/A");
        expect(output).toContain("single-host review");
        expect(output).not.toContain("Agent tool");
        expect(output).not.toContain("parax-codex.ts run");
    });

    test("两个宿主都不留未替换的占位符", () => {
        expect(claude()).not.toContain("{{");
        expect(codex()).not.toContain("{{");
    });

    test("并行清单不再列入 codex 的 suppressedResolvers", () => {
        expect(getHostConfig("codex").suppressedResolvers)
            .not.toContain("REVIEW_PARALLEL_CHECKLISTS");
    });

    test("非清单类的段落不被误伤:范围漂移、完成度审计、跨轮去重都还在", () => {
        const out = codex();
        expect(out).toContain("Scope Drift Detection");
        expect(out).toContain("Completion Audit");
        expect(out).toContain("Cross-review dedup");
    });
});

describe("落盘的 claude 产物不许沾 codex 侧内容", () => {
    const claudeDocs = [...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT})]
        .map((rel) => ({skill: rel.split("/")[1]!, body: readFileSync(join(ROOT, rel), "utf8")}));

    /** codex 专属的路径与措辞。逐字登记,不认改写 —— 语义变体交评审。 */
    const CODEX_ONLY = [
        ".agents/skills",
        "PARAX_ROOT:-$HOME/.codex",
        "PARAX_SKILLS_ROOT:-$HOME/.codex",
        // codex 版提问调优段落独有的开场白
        "no hooks on this host",
    ];

    test("有产物可查 —— 防 glob 写错时整个 describe 空转成绿", () => {
        expect(claudeDocs.length).toBeGreaterThan(15);
    });

    test("每份 claude 产物都不含 codex 的路径或措辞", () => {
        for (const {skill, body} of claudeDocs) {
            for (const phrase of CODEX_ONLY) {
                expect(body, `${skill} 混进了 codex 侧的「${phrase}」`).not.toContain(phrase);
            }
        }
    });

    test("claude 侧依赖钩子的指令还在 —— 防改 codex 时把两边一起削了", () => {
        // 上一条只证明"没多出东西"。这条证明"该有的没被顺手删掉":
        // 两条一起才拦得住"把 claude 分支也改成 codex 那套"这种漏改。
        const withTuning = claudeDocs.filter(({body}) => body.includes("## Question Tuning"));
        expect(withTuning.length, "claude 侧一份带提问调优的产物都没有").toBeGreaterThan(0);
        for (const {skill, body} of withTuning) {
            expect(body, `${skill} 的钩子执法指令没了`).toContain("PostToolUse hook");
        }
    });
});
