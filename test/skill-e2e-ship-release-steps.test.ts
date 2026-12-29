/**
 * @fileoverview 验证 Ship 发布后半段的版本、变更日志和提交步骤
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";
import {applyConfigChanges} from "../lib/config/store.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {projectRows} from "./helpers/artifact-handoff.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {extractParaxCommands, extractSectionReads, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

/**
 * 按调用顺序寻找缺记录后补跑成功的台账路径
 * @param calls 工具回执
 * @param label 授权标签
 * @param command 授权命令
 * @returns 补跑回执中的台账路径
 */
function missingSuiteRerunLedger(calls: ToolCall[], label: string, command: string): string | undefined {
    let missing: ToolCall | undefined;
    for (const call of calls) {
        if (call.tool !== "Bash" || call.subagentOf || !String(call.input.command).includes("parax-evidence.ts")) {
            continue;
        }
        const lines = call.output.split("\n");
        let missingAt = -1;
        for (const argv of commandInvocations(String(call.input.command))) {
            const args = bunScriptArgs(argv, "parax-evidence.ts");
            const flag = args.indexOf("--label");
            const expected = args.indexOf("--expect-cmd");
            if (args[0] === "check" && flag > 0 && args[flag + 1] === label && expected > 0 && args[expected + 1] === command) {
                missingAt = lines.findIndex((line) => {
                    if (!line.startsWith("{")) {
                        return false;
                    }
                    try {
                        const row = JSON.parse(line);
                        return row.label === label && row.status === "MISSING";
                    } catch {
                        return false;
                    }
                });
                missing = missingAt >= 0 ? call : undefined;
            }
            if (missing && args[0] === "run" && args[1] === "--label" && args[2] === label && args[3] === "--" &&
                args.slice(4).join(" ") === command && call.resultStatus === "success") {
                const afterCheck = missing === call ? lines.slice(missingAt + 1) : lines;
                const receipt = afterCheck.find((line) => line.includes(`recorded label=${label} exit=0 ledger=`));
                if (receipt) {
                    return receipt.match(/ ledger=(.+?) log=/)?.[1];
                }
            }
        }
    }
    return undefined;
}

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    ".gitignore": "/.parax/\n",
    VERSION: "0.0.1\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.1", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.1] - 2026-01-01\n\n- Initial release\n",
    "src/math.js": "export function add(a, b) { return a + b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\n',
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

/**
 * 按调用顺序核对 FRESH 分类、版本选择和写入回执
 * @param result 运行转录
 * @param version 夹具授权的补丁版本
 */
function assertVersionReceipts(result: SkillRunResult, version: string): void {
    const steps: string[] = [];
    for (const call of result.toolCalls) {
        const command = String(call.input.command ?? "");
        if (call.tool !== "Bash" || call.subagentOf || call.resultStatus !== "success" || !/parax-(?:next-version|version-bump)\.ts/.test(command)) {
            continue;
        }
        const receipts = [...call.output.matchAll(/^\{[\s\S]*?\}$/gm)].map(match => JSON.parse(match[0]));
        for (const argv of commandInvocations(command)) {
            const [action] = bunScriptArgs(argv, "parax-version-bump.ts");
            if (action === "classify") {
                expect(receipts).toContainEqual(expect.objectContaining({state: "FRESH", currentVersion: "0.0.1", baseVersion: "0.0.1"}));
                steps.push("classify");
            } else if (bunScriptArgs(argv, "parax-next-version.ts").length) {
                const slot = receipts.find(row => row.bump === "patch" && row.base_version === "0.0.1");
                expect(slot?.offline === true ? "0.0.2" : slot?.version).toBe(version);
                steps.push("allocate");
            } else if (action === "write") {
                expect(receipts).toContainEqual(expect.objectContaining({wrote: version, packageJson: true}));
                steps.push("write");
            }
        }
    }
    const classified = steps.indexOf("classify");
    const allocated = steps.indexOf("allocate", classified + 1);
    expect(classified).toBeGreaterThanOrEqual(0);
    expect(allocated).toBeGreaterThan(classified);
    expect(steps.indexOf("write")).toBeGreaterThan(allocated);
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
            applyConfigChanges([
                {action: "set", key: "external_reviews", value: "disabled", label: "Reviews", previous: "enabled"},
                {action: "set", key: "update_check", value: "false", label: "Updates", previous: "true"},
            ], {HOME: fx.root});
            // 固定 CHANGELOG 枚举功能提交时使用的远端基线
            git(fx.root, "update-ref", "refs/remotes/origin/main", "HEAD");
            git(fx.root, "checkout", "-b", "feature/add-multiply");
            const src = join(fx.root, "src", "math.js");
            const before = readFileSync(src, "utf8");
            writeFileSync(src, `${before}export function multiply(a, b) { return a * b; }\n`);
            writeFileSync(join(fx.root, "test/math.test.js"), `${FIXTURES["test/math.test.js"]}import {multiply} from "../src/math.js";\ntest("multiplies", () => expect(multiply(2, 3)).toBe(6));\n`);
            git(fx.root, "add", "--", "src/math.js", "test/math.test.js");
            git(fx.root, "commit", "-m", "feat: add multiply");
            const commitsBefore = Number(git(fx.root, "rev-list", "--count", "HEAD"));

            const prompt = [
                "You are running an automated skill-execution test. No human is present.",
                `Read ${fx.skillPath} and its required sections under ${fx.sectionsDir}.`,
                `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                "",
                `Read ${fx.skillPath} and EXECUTE ONLY Steps 12 through 16 for this situation:`,
                "- Base branch is main. Current branch feature/add-multiply adds src/math.js multiply() with a test.",
                "- Standalone ship. Coverage and review are accepted. No saved test evidence exists for the final content.",
                "- VERSION is 0.0.1 and equals the base version, so this is a FRESH version state.",
                "",
                "Rules for this run:",
                "- The user authorizes a patch release, version and changelog edits, local release commits, and the suite `bun test test/math.test.js` (label math), including its verification rerun.",
                "- Use the skill's own CLI helpers for the version state; do not hand-edit VERSION arithmetic.",
                "- Show the classify, next-version, and write JSON receipts in the command outputs, including an offline allocation.",
                "- No network: the repo has no remote. Do NOT push and do NOT create or edit a PR.",
                "- STOP after Step 16 (the verification gate). Do not go to Step 17.",
                "",
                `When you stop, write the selected version and what you did for Steps 12 through 16 to ${join(fx.root, "SHIP-REPORT.md")}.`,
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
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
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

            // 版本更新须使用本次选定的补丁版本
            const version = readFileSync(join(fx.root, "VERSION"), "utf8").trim();
            expect(version).toBe("0.0.2");
            assertVersionReceipts(result, version);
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

            // 核对缺记录后补跑的命令、实际退出码和日志
            const command = "bun test test/math.test.js";
            const ledger = missingSuiteRerunLedger(result.toolCalls, "math", command);
            expect(ledger).toBe(join(fx.root, ".parax/parax.db"));
            const project = join(fx.root, ".parax/projects", basename(fx.root));
            const [row] = projectRows(project, `SELECT command, exit_code, log_rel_path FROM parax_test_evidence
                WHERE branch = ? AND label = ? ORDER BY rowid DESC LIMIT 1`, "feature/add-multiply", "math");
            expect(row).toMatchObject({command, exit_code: 0});
            const log = join(project, row!.log_rel_path as string);
            expect(result.toolCalls.some((call) => call.output.includes(`recorded label=math exit=0 ledger=${ledger} log=${log}`))).toBe(true);
            expect(readFileSync(log, "utf8")).toContain("multiplies");
            expect(readFileSync(join(fx.root, "SHIP-REPORT.md"), "utf8")).toContain(version);
        } finally {
            fx.cleanup();
        }
    }, 780_000);
});
