/**
 * @fileoverview Verifies that real agents follow the AskUserQuestion format.
 *
 * Deterministic contract and scorer checks live in
 * `test/auq-format-checks.test.ts` so normal test runs execute them.
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {captureFirstAuq, gradeRecommendation, scoreAuqFormat} from "./helpers/auq-capture.ts";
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
    // 它们的格式契约由 test/auq-format-checks.test.ts 覆盖。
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
