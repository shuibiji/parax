/**
 * @fileoverview 验证 Ship 发布后半段的版本、变更日志和提交步骤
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

/**
 * 在隔离仓库运行 Git 命令
 * @param root 仓库根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 15_000});
    return (result.stdout ?? "").trim();
}

/**
 * 合并运行中的 Bash 命令
 * @param result Skill 运行结果
 * @returns Bash 命令正文
 */
function bashCommands(result: SkillRunResult): string {
    return result.toolCalls
        .filter((call) => call.tool === "Bash")
        .map((call) => String(call.input["command"] ?? ""))
        .join("\n");
}

describeE2E("Ship release steps through a real agent", () => {
    test("version, changelog, and commit boundaries reach disk without publishing", async () => {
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
                `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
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
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40,
                timeout: 720_000,
                model: evalsModel(),
                testName: "ship-release-steps",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });

            process.stderr.write(
                `\n  [measured:ship-release] model=${result.model} turns=${result.turnsUsed} ` +
                `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n` +
                `  [measured] sections=${JSON.stringify(extractSectionReads(result))} ` +
                `commands=${JSON.stringify(extractParaxCommands(result))}\n`,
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
            expect(version).toMatch(/^\d+\.\d+\.\d+$/);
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
