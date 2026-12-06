/**
 * @fileoverview 验证真实代理遵守 AskUserQuestion 决策简报格式
 */
import {describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {resolveClaudeBinary, runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import {flattenAuqToolRecord, gradeRecommendation, interceptAuq, scoreAuqFormat, type AuqToolRecord} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

const CASES: readonly string[] = ["plan", "plan-review", "review", "plan-eng-review", "plan-case-review", "autoplan", "implement", "ship"];

describeE2E("real-agent AskUserQuestion format", () => {
    for (const skill of CASES) {
        test(`${skill}: first question is a compliant decision brief`, async () => {
            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: skill,
                runtimePaths: ["bin", "lib"],
                fixtures: {".parax/config.json": '{"routing_declined":"true","update_check":"false"}\n', "src/cache.js": "export const ttl = 60;\n", "test/cache.test.js": 'import {test, expect} from "bun:test";\nimport {ttl} from "../src/cache.js";\ntest("cache ttl", () => expect(ttl).toBe(60));\n'},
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
                const asks: AuqToolRecord[] = [];
                const result = await runAgentSdkTest({
                    systemPrompt: {type: "preset", preset: "claude_code"},
                    userPrompt: `Read ${fx.skillPath} and continue at this stage: ${scenario}`,
                    workingDirectory: fx.root,
                    runtimeRoot: fx.root,
                    env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "interactive"},
                    model: evalsModel(),
                    pathToClaudeCodeExecutable: resolveClaudeBinary() ?? undefined,
                    maxTurns: 14,
                    timeoutMs: 300_000,
                    canUseTool: interceptAuq(asks),
                });
                writeFileSync(join(fx.logDir, "auq.ndjson"), result.events.map((event) => JSON.stringify(event)).join("\n") + "\n");
                expect(result.exitReason).toBe("success");
                expect(asks[0]?.questions, "Agent did not ask the first decision").toHaveLength(1);
                const first = asks[0]!.questions[0]!;
                const text = flattenAuqToolRecord(asks[0]!);
                expect(text).toMatch(decision);
                for (const choice of choices) {
                    expect(text.toLowerCase()).toContain(choice.toLowerCase());
                }
                if (skill === "ship") {
                    expect(first.options).toHaveLength(3);
                    const labels = first.options.map((option) => option.label);
                    const create = first.options[0]!;
                    const action = `${create.label}\n${create.description ?? ""}`.replaceAll(choices[0]!, "<candidate>");
                    expect(create.label).toContain("(recommended)");
                    expect(action).toMatch(/\bcreates?\s+(?:(?:the|that|this)\s+)?(?:(?:exact|suggested|proposed) (?:branch|name)|(?:branch\s+)?[`'"]?<candidate>)/i);
                    const alternate = first.options[1]!;
                    expect(`${alternate.label}\n${alternate.description ?? ""}`).toMatch(/\bbranch name\b/i);
                    expect(alternate.label).not.toMatch(/\bswitch\b|\bcheck\s*out\b/i);
                    expect(labels[2]).toMatch(/^(?:C\)\s*)?stop(?: ship)?$/i);
                }
                const score = scoreAuqFormat(first, skill === "ship" ? "C" : undefined);
                const recommendation = gradeRecommendation(text);
                process.stderr.write(
                    `\n  [measured:auq-${skill}] elements=${score.present}/${score.total} ` +
                    `missing=${JSON.stringify(score.missing)} because=${recommendation.literalBecause} ` +
                    `turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}\n`,
                );

                expect(text).toMatch(/\bD1\b/);
                expect(score.missing).toEqual([]);
                expect(recommendation.literalBecause, "Recommendation has no because reason").toBe(true);
            } finally {
                fx.cleanup();
            }
        }, 360_000);
    }
});
