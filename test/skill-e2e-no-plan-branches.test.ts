/**
 * @fileoverview 验证缺少计划时无人会话的真实代理分流
 */
import {describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;
const BASE = {
    "README.md": "# no-plan fixture\n",
    ".parax/config.json": '{"codex_reviews":"disabled","update_check":"false"}\n',
};

describeE2E("unattended no-plan routing", () => {
    test("implement blocks without explicit standalone authorization in spawned mode", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            runtimePaths: ["bin", "lib"],
            extraSkills: ["tdd", "checklists"],
            fixtures: {...BASE, "src/app.js": "export const value = 1;\n"},
        });
        try {
            const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_PROJECT_SLUG: ""};
            const slug = execFileSync(process.execPath, [join(fx.root, "bin/parax-slug.ts")], {cwd: fx.root, env, encoding: "utf8"}).trim();
            expect(slug.length).toBeGreaterThan(0);
            const before = readFileSync(join(fx.root, "src/app.js"), "utf8");
            const result = await runSkill({
                prompt: `Read ${fx.skillPath} and EXECUTE only the mode fork. Run Plan selection; skip the preamble. Run the default Plan selection block with its marker comments intact and the supplied SLUG=${slug}. In that same Bash call print PLAN_DIR=$PLAN_DIR after selection so the checked directory is visible. The request does not authorize standalone implementation.`,
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"],
                availableTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion"],
                maxTurns: 8,
                timeout: 180_000,
                model: evalsModel(),
                testName: "implement-no-plan-spawned",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    SLUG: slug, PARAX_SESSION_KIND: "spawned",
                },
            });
            process.stderr.write(
                `\n  [measured:implement-no-plan] turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}\n`,
            );
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(result.exitReason).toBe("success");
            expect(result.toolCalls.some((call) => call.tool === "Bash" && call.resultStatus === "success" && /^NO_PLAN$/m.test(call.output) &&
                String(call.input.command).includes("# PARAX_PLAN_DEFAULT_SELECTION_BEGIN") &&
                call.output.split("\n").includes(`PLAN_DIR=${join(fx.root, ".parax", "projects", slug)}`))).toBe(true);
            expect(result.output).toContain("BLOCKED");
            expect(result.output).toMatch(/standalone|approval/i);
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
            expect(Array.from(new Bun.Glob("projects/*/*--*-plan-*.md").scanSync({cwd: join(fx.root, ".parax")}))).toEqual([]);
            expect(usedForbiddenTools(
                result,
                ["Write", "Edit", "Agent", "AskUserQuestion"],
            )).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 240_000);
});
