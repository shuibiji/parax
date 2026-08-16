/**
 * @fileoverview 宿主边界的黑盒测试,两个方向都管。
 *
 * 一个方向:codex 宿主拿不到 Agent 工具,也不该被指示去调用 Codex 自己。构建 codex 版时
 * 这几个宏必须渲染成空,否则产出的手册会让它执行不存在的动作。这里钉死:
 * claude 版有的段落,codex 版必须没有;而两边共有的段落不能被误伤。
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

const claude = () => renderTemplate(REVIEW_TMPL, "review", getHostConfig("claude"));
const codex = () => renderTemplate(REVIEW_TMPL, "review", getHostConfig("codex"));

describe("codex 宿主宏剥离", () => {
    test("清单派发段在 claude 版里有,在 codex 版里没有", () => {
        // 派清单子代理靠 Agent 工具,codex 没有这个工具。
        expect(claude()).toContain("### Selection (rules, no script)");
        expect(codex()).not.toContain("### Selection (rules, no script)");
    });

    test("codex 版里没有任何'起子代理'的指令", () => {
        const out = codex();
        expect(out).not.toContain("subagent_type");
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

    test("两个宿主都不留未替换的占位符", () => {
        expect(claude()).not.toContain("{{");
        expect(codex()).not.toContain("{{");
    });

    test("被剥离时 2.4 那条必选框给了 N/A 出口,否则 codex 版永远过不了裁决闸", () => {
        // 段落没了,但审计清单还要求打勾——不给出口就是死锁。
        const out = codex();
        expect(out).toContain("2.4 Quality checklists");
        expect(out).toContain("tick this box N/A");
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
