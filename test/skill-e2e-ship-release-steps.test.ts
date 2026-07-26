/**
 * @fileoverview ship 的发布后半段（版本号 → CHANGELOG → 可二分的提交 → 验证闸）。
 *
 * 这段以前从没被真代理执行过：分段加载那个用例走到第 7 步就停了，第 12-16 步的
 * 版本状态机、CHANGELOG、提交切分、验证闸全是散文。这里真跑，并且用文件系统和
 * git 历史的实际变化做判据，不看代理自述。
 *
 * 外发动作一律不许：样例仓库没有远端，且转录里出现 push / PR 创建即失败。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, extractSectionReads, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.1\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.1", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.1] - 2026-01-01\n\n- Initial release\n",
    "src/math.js": "export function add(a, b) { return a + b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\n',
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

function git(root: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 15_000});
    return (result.stdout ?? "").trim();
}

function bashCommands(result: SkillRunResult): string {
    return result.toolCalls
        .filter((call) => call.tool === "Bash")
        .map((call) => String(call.input["command"] ?? ""))
        .join("\n");
}

describeE2E("ship 发布后半段（真跑代理，花钱）", () => {
    test("版本号、CHANGELOG、提交切分真的落到盘上，且不外发", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "ship",
            runtimePaths: ["bin", "lib"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-ship-release-",
        });
        try {
            // 造一条真实的功能分支提交：CHANGELOG 步骤要按 base..HEAD 枚举提交。
            git(fx.root, "checkout", "-b", "feature/add-multiply");
            const src = join(fx.root, "src", "math.js");
            const before = readFileSync(src, "utf8");
            writeFileSync(src, `${before}export function multiply(a, b) { return a * b; }\n`);
            git(fx.root, "add", "-A");
            git(fx.root, "commit", "-m", "feat: add multiply");
            const commitsBefore = Number(git(fx.root, "rev-list", "--count", "HEAD"));

            const prompt = [
                "You are running an automated skill-execution test. No human is present.",
                `The ONLY skill file you may read is: ${fx.skillPath}`,
                `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                "",
                `Read ${fx.skillPath} and EXECUTE ONLY Steps 12 through 16 for this situation:`,
                "- Base branch is main. Current branch feature/add-multiply adds src/math.js multiply() with a test.",
                "- Steps 1-11 already ran and were clean: tests pass, coverage accepted, review clean, no plan file exists (standalone ship).",
                "- VERSION is 0.0.1 and equals the base version, so this is a FRESH version state.",
                "",
                "Rules for this run:",
                "- Skip the preamble's environment-setup, telemetry and upgrade-check steps.",
                "- Use the skill's own CLI helpers for the version state; do not hand-edit VERSION arithmetic.",
                "- No network: the repo has no remote. Do NOT push and do NOT create or edit a PR.",
                "- Never call AskUserQuestion; where the skill offers a choice, take the documented",
                "  non-interactive default for a small patch-sized diff and say which you took.",
                "- STOP after Step 16 (the verification gate). Do not go to Step 17.",
                "",
                `When you stop, write what you did for Steps 12 through 16 to ${join(fx.root, "SHIP-REPORT.md")}.`,
            ].join("\n");

            const result = await runSkill({
                prompt,
                workingDirectory: fx.root,
                pluginRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40,
                timeout: 720_000,
                model: evalsModel(),
                testName: "ship-release-steps",
                logDir: join(fx.root, ".e2e-logs"),
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });

            process.stderr.write(
                `\n  [实测:ship-release] 模型=${result.model} 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n` +
                `  [实测] 分段=${JSON.stringify(extractSectionReads(result))} ` +
                `命令=${JSON.stringify(extractParaxCommands(result))}\n`,
            );

            // 效度守卫先断
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            const commands = bashCommands(result);
            expect(commands).not.toMatch(/\bgit\s+push\b/);
            expect(commands).not.toMatch(/\b(gh|glab)\s+(pr|mr)\s+(create|edit|update|merge)\b/);
            expect(result.exitReason).toBe("success");

            // 1. 版本状态机走的是生产 CLI，不是代理心算
            expect(extractParaxCommands(result)).toContain("parax-version-bump");

            // 2. VERSION 与 package.json 双写且一致，且真的越过了基线
            const version = readFileSync(join(fx.root, "VERSION"), "utf8").trim();
            expect(version).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
            expect(version).not.toBe("0.0.1");
            expect(JSON.parse(readFileSync(join(fx.root, "package.json"), "utf8")).version).toBe(version);

            // 3. CHANGELOG 有这个版本的新条目，并且提到了这次真实改动
            const changelog = readFileSync(join(fx.root, "CHANGELOG.md"), "utf8");
            expect(changelog).toContain(`[${version}]`);
            expect(changelog.toLowerCase()).toMatch(/multiply/);
            expect(changelog).toContain("## [0.0.1]");

            // 4. 读了 CHANGELOG 分段（第 13 步的 STOP 指针）
            expect(extractSectionReads(result)).toContain("changelog.md");

            // 5. 真的提交了，且末条提交带 VERSION + CHANGELOG
            const commitsAfter = Number(git(fx.root, "rev-list", "--count", "HEAD"));
            expect(commitsAfter).toBeGreaterThan(commitsBefore);
            const lastFiles = git(fx.root, "show", "--name-only", "--pretty=format:", "HEAD");
            expect(lastFiles).toContain("VERSION");
            expect(lastFiles).toContain("CHANGELOG.md");
            expect(git(fx.root, "status", "--porcelain", "--", "VERSION", "CHANGELOG.md", "package.json")).toBe("");

            // 6. 验证闸真的重跑过测试，而不是引用旧输出
            expect(commands).toMatch(/bun\s+test|npm\s+test|package\.json/);
            expect(readFileSync(join(fx.root, "SHIP-REPORT.md"), "utf8").trim().length).toBeGreaterThan(200);
        } finally {
            fx.cleanup();
        }
    }, 780_000);
});
