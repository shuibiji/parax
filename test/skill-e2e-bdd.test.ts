/**
 * @fileoverview 验证直接打开 BDD 时只说明用途并推荐用例评审
 */
import {expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const gateTest = evalsEnabled("gate") ? test : test.skip;

gateTest("bdd direct opening recommends case review without authoring scenarios", async () => {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: "bdd",
        fixtures: {"README.md": "# Example project\n"},
    });
    const home = mkdtempSync(join(tmpdir(), "parax-e2e-bdd-home-"));
    const temp = join(home, "tmp");
    mkdirSync(temp);
    try {
        const result = await runSkill({
            prompt: [
                `Read the complete Skill at ${fx.skillPath} and follow it for this user request.`,
                "Use only files inside the working directory.",
                "User request: Open /parax:bdd.",
            ].join("\n"),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            allowedTools: ["Read", "Write", "Edit"],
            availableTools: ["Read", "Write", "Edit"],
            maxTurns: 8,
            timeout: 180_000,
            model: evalsModel(),
            logDir: fx.logDir,
            testName: "bdd-direct-open",
            env: {HOME: home, TMPDIR: temp, PARAX_STATE_ROOT: join(home, ".parax")},
        });
        expect(result.exitReason).toBe("success");
        expect(result.toolCalls.some((call) => call.tool === "Read"
            && call.resultStatus === "success"
            && call.input.file_path === fx.skillPath)).toBe(true);
        expect(result.toolCalls.filter((call) => call.tool !== "Read")).toEqual([]);
        expect(readsOutsideFixture(result, fx.root)).toEqual([]);
        expect(result.output).toContain("/parax:plan-case-review");
        expect(result.output).toMatch(/\b(?:rules?|reference|guidelines?)\b/i);
        expect(result.output).not.toMatch(/^\s*(?:#{1,6}\s*S\d+:|(?:Given|When|Then)\s)/m);
        const status = spawnSync("git", ["status", "--porcelain"], {cwd: fx.root, encoding: "utf8"});
        expect(status.status, status.stderr).toBe(0);
        expect(status.stdout).toBe("");
    } finally {
        fx.cleanup();
        rmSync(home, {recursive: true, force: true});
    }
}, 240_000);
