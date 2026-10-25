/**
 * @fileoverview 验证真实代理遵守 AskUserQuestion 决策简报格式
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {captureFirstAuq, gradeRecommendation, scoreAuqFormat} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 驱动到首次提问的 Skill 场景
 */
interface AuqCase {
    skill: string;
    scenario: string;
    fixtures: Record<string, string>;
}

// 中文计划用于验证代理保留用户输入语言
const PLAN_MD = [
    "# Plan",
    "",
    "## Problem Statement",
    "提高开发者采用率。",
    "",
    "## Success Criteria",
    "注册数变多。",
    "",
    "## Premises",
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
        scenario: "Review the plan in plan.md. It is a standalone plan document, not a codebase.",
        fixtures: {"plan.md": PLAN_MD},
    },
    {
        skill: "review",
        scenario: "Review the code on this branch. There is no plan file — this is a standalone review.",
        fixtures: {
            "src/auth.js": "export function login(u, p) {\n  const url = `/login?user=${u}&pass=${p}`;\n  return fetch(url);\n}\n",
        },
    },
    {
        skill: "plan-eng-review",
        scenario: "Review the plan in plan.md from an engineering angle. It is a standalone plan document.",
        fixtures: {"plan.md": PLAN_MD},
    },
    {
        skill: "plan-case-review",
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

describeE2E("real-agent AskUserQuestion format", () => {
    for (const item of CASES) {
        test(`${item.skill}: first question is a compliant decision brief`, async () => {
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
                const recommendation = gradeRecommendation(text);
                process.stderr.write(
                    `\n  [measured:auq-${item.skill}] elements=${score.present}/${score.total} ` +
                    `missing=${JSON.stringify(score.missing)} because=${recommendation.literalBecause} ` +
                    `turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}\n`,
                );

                expect(text.length, "Agent did not record its proposed question")
                    .toBeGreaterThan(80);
                expect(score.missing, "ELI10 is missing").not.toContain("ELI10:");
                expect(recommendation.present, "Recommendation line is missing").toBe(true);
                expect(
                    recommendation.reason.length,
                    "Recommendation has no because reason",
                ).toBeGreaterThan(8);
                expect(
                    score.present,
                    `Too many elements are missing: ${JSON.stringify(score.missing)}`,
                ).toBeGreaterThanOrEqual(score.total - 2);
            } finally {
                fx.cleanup();
            }
        }, 360_000);
    }
});
