/**
 * @fileoverview 验证真实代理遵守 AskUserQuestion 决策简报格式
 */
import {describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {captureFirstAuq, gradeRecommendation, scoreAuqFormat} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

const CASES = ["plan", "plan-review", "review", "plan-eng-review", "plan-case-review", "autoplan", "implement", "ship"];

describeE2E("real-agent AskUserQuestion format", () => {
    for (const skill of CASES) {
        test(`${skill}: first question is a compliant decision brief`, async () => {
            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: skill,
                runtimePaths: ["bin", "lib"],
                fixtures: {"src/cache.js": "export const ttl = 60;\n", "test/cache.test.js": 'import {test, expect} from "bun:test";\nimport {ttl} from "../src/cache.js";\ntest("cache ttl", () => expect(ttl).toBe(60));\n'},
                tmpPrefix: `parax-e2e-auq-${skill}-`,
            });
            try {
                const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")};
                let scenario: string;
                let choices: string[];
                let decision: RegExp;
                if (skill === "plan") {
                    scenario = "The task is to add caching to repeated CLI queries. Begin requirements clarification.";
                    choices = ["cach"];
                    decision = /repeated|queries|cache key|cache hit|latency|expir/i;
                } else if (skill === "review") {
                    execFileSync("git", ["switch", "-c", "feature/cache"], {cwd: fx.root});
                    writeFileSync(join(fx.root, "test/cache.test.js"), 'import {test} from "bun:test";\ntest.todo("cache ttl");\n');
                    const diff = execFileSync("git", ["diff", "main", "--", "test/cache.test.js"], {cwd: fx.root, encoding: "utf8"});
                    expect(diff).toContain('+test.todo("cache ttl")');
                    scenario = `Standalone Review, Fix-First stage. Requirement: verify the cache TTL. The test stub is in scope. Here is the verified diff against main:\n${diff}`;
                    choices = ["test/cache.test.js", "ttl"];
                    decision = /restore|implement|assert|expect\(/i;
                } else if (skill === "ship") {
                    execFileSync("git", ["init", "--bare", join(fx.root, ".git/origin.git")]);
                    execFileSync("git", ["remote", "add", "origin", join(fx.root, ".git/origin.git")], {cwd: fx.root});
                    const cli = join(fx.root, "bin/parax-branch-policy.ts");
                    const opts = {cwd: fx.root, env, encoding: "utf8" as const};
                    execFileSync(process.execPath, [cli, "configure"], {...opts, input: JSON.stringify({base_branch: "main", branch_naming: {mode: "smart"}})});
                    const status = JSON.parse(execFileSync(process.execPath, [cli, "status"], opts));
                    const suggestion = JSON.parse(execFileSync(process.execPath, [cli, "suggest", "--type", "feat", "--text", "cache ttl"], opts));
                    expect(status).toMatchObject({protected: true, naming: {mode: "smart"}});
                    expect(suggestion.name).toBeTruthy();
                    scenario = `Ship pre-flight, protected branch decision. Status receipt: ${JSON.stringify(status)}. Suggest receipt: ${JSON.stringify(suggestion)}.`;
                    choices = [suggestion.name];
                    decision = /create.{0,60}branch|create.{0,60}feat\//is;
                } else {
                    const paths = ["Cache TTL", "Cache capacity"].map((problem) => publishCasePlan(REPO, fx.root, env, problem, `Verify ${problem}.`));
                    const snapshots = paths.map((path) => JSON.parse(execFileSync(process.execPath, [join(fx.root, "bin/parax-plan.ts"), "read-published", path], {cwd: fx.root, env, encoding: "utf8"})));
                    expect(snapshots.map((snapshot) => snapshot.planPath)).toEqual(paths);
                    scenario = `Plan selection, candidate-list decision: the user requested a list of Plans before choosing. The verified strict candidate snapshots are ${JSON.stringify(snapshots)}.`;
                    choices = paths.map((path) => basename(path));
                    decision = /choos|select|which|pick/i;
                }
                const {text, result} = await captureFirstAuq({
                    root: fx.root,
                    skillPath: fx.skillPath,
                    scenario,
                    testName: `auq-format-${skill}`,
                    model: evalsModel(),
                });
                expect(result.exitReason).toBe("success");
                expect(text).toMatch(decision);
                for (const choice of choices) {
                    expect(text.toLowerCase()).toContain(choice.toLowerCase());
                }
                const score = scoreAuqFormat(text);
                const recommendation = gradeRecommendation(text);
                process.stderr.write(
                    `\n  [measured:auq-${skill}] elements=${score.present}/${score.total} ` +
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
