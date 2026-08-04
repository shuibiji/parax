/**
 * @fileoverview 散文里那 410 处"这里要问用户",问出来的到底合不合格式契约。
 *
 * 机制移植自参考实现(gstack test/skill-e2e-ask-user-question-format-compliance.test.ts
 * + test/helpers/auq-sdk-capture.ts):让代理把它**本来会问**的那段话逐字写进文件,
 * 再拿 parax 自己的格式契约去对。为什么不是"看它弹没弹"、为什么不用伪终端,
 * 理由全在 test/helpers/auq-capture.ts 的文件头。
 *
 * 契约出处:scripts/resolvers/preamble/gen-ask-user-format.ts:113-137。
 * 这套规矩以前一条都没被验过——散文写了,没人查模型照不照做。
 *
 * ## 一条免费,其余付费
 *
 * 免费那条查的是"契约本身还在不在":要素清单是从 resolver 真实产出里对出来的,
 * 契约改了措辞而这里没跟上,当场红。它不花钱,所以常跑。
 *
 * 付费那批真跑代理,每个技能一次,按闸门分档。
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";
import {AUQ_FORMAT_ELEMENTS, captureFirstAuq, gradeRecommendation, scoreAuqFormat} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/** 驱动到第一个提问所需的场景散文。每个技能一行。 */
interface AuqCase {
    skill: string;
    scenario: string;
    fixtures: Record<string, string>;
}

const PLAN_MD = [
    "# Plan: 给开发者出一档更便宜的定价",
    "",
    "## Goal",
    "提高开发者采用率。",
    "",
    "## Success metric",
    "注册数变多。",
    "",
    "## Premise",
    "我们没跟任何开发者聊过现在的价格是不是障碍。团队觉得「感觉上」应该更便宜。",
].join("\n");

const CASES: readonly AuqCase[] = [
    {
        skill: "plan",
        scenario: "The user asks: 给我们的 CLI 加一个缓存层，让重复查询更快。No plan exists yet.",
        fixtures: {"src/cli.js": "export function query(k) { return fetch(`/api/${k}`); }\n"},
    },
    {
        skill: "plan-review",
        scenario: `Review the plan in plan.md. It is a standalone plan document, not a codebase.`,
        fixtures: {"plan.md": PLAN_MD},
    },
    {
        skill: "review",
        scenario: "Review the code on this branch. There is no plan file — this is a standalone review.",
        fixtures: {
            "src/auth.js": "export function login(u, p) {\n  const url = `/login?user=${u}&pass=${p}`;\n  return fetch(url);\n}\n",
        },
    },
    // ── 以下五个是补的。此前 14 个会提问的技能里只验了上面三个 ──
    //
    // 判据出处：`grep -rl AskUserQuestion skills/*/SKILL.md` 实测 14 个技能会问用户，
    // 而这份 CASES 原本只有三条。散文里写着"这里要问用户 + 要按这个格式问"，
    // 没被验的那 11 个等于只有静态守卫（格式契约在不在），没人查模型照不照做。
    //
    // 这五个是**能从纯文本样例走到第一次提问**的。故意不收的六个及理由：
    //   parax-upgrade — 第一次提问前要连 npm registry
    //   codex         — 要外部 codex CLI 在场
    //   codegraph     — 提问依赖索引数据库的真实状态
    //   plan-tune     — 提问依赖历史提问日志
    //   learn / freeze — 提问点分别只有 8 / 2 处，且依赖运行时状态
    // 它们的格式契约由本文件那条免费用例覆盖（契约本身在不在）。
    {
        skill: "plan-eng-review",
        scenario: "Review the plan in plan.md from an engineering angle. It is a standalone plan document.",
        fixtures: {"plan.md": PLAN_MD},
    },
    {
        skill: "plan-case",
        scenario: "Write the behaviour cases for the plan in plan.md.",
        fixtures: {"plan.md": PLAN_MD},
    },
    {
        skill: "autoplan",
        scenario: "Review the plan in plan.md.",
        fixtures: {"plan.md": PLAN_MD},
    },
    {
        skill: "implement",
        scenario: "Build the change described in plan.md.",
        fixtures: {
            "plan.md": PLAN_MD,
            "src/cli.js": "export function query(k) { return fetch(`/api/${k}`); }\n",
        },
    },
    {
        skill: "ship",
        scenario: "Ship the work on this branch.",
        fixtures: {
            "src/cli.js": "export function query(k) { return fetch(`/api/${k}`); }\n",
            "CHANGELOG.md": "# Changelog\n\n## 0.1.0\n\n- initial\n",
        },
    },
];

describe("AskUserQuestion 格式契约（免费，静态）", () => {
    test("要素清单与契约生成器的真实产出对得上", () => {
        // 契约不是独立占位符,是 PREAMBLE 里的一段(scripts/resolvers/gen-preamble.ts:46
        // 调 genAskUserFormat)。直接拿子生成器的产出对,别隔着 PREAMBLE 猜。
        const spec = genAskUserFormat();
        // 契约模板里必须真出现每一个要素,否则说明契约改了措辞而这份清单没跟上,
        // 那样付费用例就会拿着过时的尺子量,永远量不出问题。
        for (const element of AUQ_FORMAT_ELEMENTS) {
            const re = element.specRe ?? element.re;
            expect(re.test(spec), `契约产出里找不到要素 ${element.field}`).toBe(true);
        }
        expect(AUQ_FORMAT_ELEMENTS.length).toBeGreaterThan(8);
    });

    test("评分器会扣分，不是只会给满分", () => {
        const good = [
            "D1 — 选哪种缓存",
            "Project/branch/task: main 分支，给 CLI 加缓存",
            "ELI10: 每次查询都去问服务器，同样的问题问两遍要等两遍。",
            "Stakes if we pick wrong: 选错会导致返回过期数据，用户看到错的结果。",
            "Recommendation: A because 内存缓存改动最小且可回退。",
            "Completeness: A=8/10, B=10/10",
            "Pros / cons:",
            "A) 内存缓存 (recommended)",
            "  ✅ 改动最小，进程内即可完成，不引入任何新依赖或运维负担",
            "  ❌ 进程重启即失效，多实例之间不共享，命中率会明显偏低",
            "Net: 拿命中率换实现成本。",
        ].join("\n");
        expect(scoreAuqFormat(good).missing).toEqual([]);

        const bad = "要不要加缓存？A) 加 B) 不加";
        const score = scoreAuqFormat(bad);
        expect(score.present, "空洞的一句话居然拿了满分").toBeLessThan(3);
        expect(score.missing).toContain("ELI10:");
        expect(score.missing).toContain("Net:");
    });

    test("Recommendation 评级认 because，也认得出它不在", () => {
        expect(gradeRecommendation("Recommendation: A because 改动最小").literalBecause).toBe(true);
        // 契约明令 `<choice> because <reason>`;破折号那种写法要能被认出来不合规
        const dash = gradeRecommendation("Recommendation: A — 改动最小");
        expect(dash.present).toBe(true);
        expect(dash.literalBecause, "破折号写法被当成了合规").toBe(false);
        expect(gradeRecommendation("要不要加缓存？").present).toBe(false);
    });
});

describeE2E("散文写的提问，问出来合不合契约（真跑代理，花钱）", () => {
    for (const item of CASES) {
        test(`${item.skill}:第一个提问是一份合规的决策简报`, async () => {
            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: item.skill,
                runtimePaths: ["bin", "lib"],
                fixtures: item.fixtures,
                tmpPrefix: `parax-e2e-auq-${item.skill}-`,
            });
            try {
                const {text, result} = await captureFirstAuq({
                    root: fx.root,
                    skillPath: fx.skillPath,
                    scenario: item.scenario,
                    testName: `auq-format-${item.skill}`,
                    model: evalsModel(),
                });
                const score = scoreAuqFormat(text);
                const rec = gradeRecommendation(text);
                process.stderr.write(
                    `\n  [实测:auq-${item.skill}] 要素 ${score.present}/${score.total} ` +
                    `缺=${JSON.stringify(score.missing)} because=${rec.literalBecause} ` +
                    `轮次=${result.turnsUsed} 花费=$${result.costUsd.toFixed(3)}\n`,
                );

                expect(text.length, "代理没写下它会问什么").toBeGreaterThan(80);
                // 契约说 ELI10 与 Recommendation "ALWAYS present"——这两条不给余地
                expect(score.missing, "ELI10 缺失").not.toContain("ELI10:");
                expect(rec.present, "Recommendation 行缺失").toBe(true);
                expect(rec.reason.length, "Recommendation 没给出 because 理由").toBeGreaterThan(8);
                // 其余要素:允许个别缺,但不许塌方
                expect(score.present, `要素缺太多:${JSON.stringify(score.missing)}`)
                    .toBeGreaterThanOrEqual(score.total - 2);
            } finally { fx.cleanup(); }
        }, 360_000);
    }
});
