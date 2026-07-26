/**
 * @fileoverview ship 的外发三步：推送、建 PR、写发布台账（真跑代理）。
 *
 * 这三步以前不敢碰，因为真会往外写。这里把"外面"换成本机可观察的东西：
 *  - 远端是同一临时目录里的裸仓库，`git push` 真的执行、真的能验证收到了什么；
 *  - `gh` 是 PATH 上的假可执行文件，把每次调用的完整参数记进文件，永不联网；
 *  - 台账落在隔离状态根，用生产的 parax-review-log read 回读。
 *
 * 因此判据全是硬事实：裸仓库里那个分支的提交号、假 gh 收到的标题、台账里那条记录。
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {delimiter, join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, extractSectionReads, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.2.3\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.2.3", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.2.3] - 2026-02-02\n\n### Added\n\n- multiply helper\n",
    "src/math.js": "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add, multiply} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\ntest("multiplies", () => expect(multiply(3, 4)).toBe(12));\n',
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

/** 记录每次调用的假 gh。有 PR 时 view 返回一个旧标题，逼出改标题那一步。 */
function fakeGh(dir: string, log: string, existingTitle: string | null): void {
    mkdirSync(dir, {recursive: true});
    const file = join(dir, "gh");
    const viewBranch = existingTitle === null
        ? `printf 'NO_PR\\n'; exit 1`
        : `printf '%s\\n' ${JSON.stringify(existingTitle)}`;
    writeFileSync(file, [
        "#!/bin/sh",
        `printf '%s\\n' "$*" >> ${JSON.stringify(log)}`,
        'case "$1 $2" in',
        `  "pr view") ${viewBranch} ;;`,
        '  "pr create") printf \'https://example.invalid/fx/pull/7\\n\' ;;',
        '  "pr edit") printf \'edited\\n\' ;;',
        '  "auth status") exit 0 ;;',
        '  *) exit 0 ;;',
        "esac",
    ].join("\n"));
    chmodSync(file, 0o755);
}

function ledger(root: string): string {
    return spawnSync("bun", [join(REPO, "bin", "parax-review-log.ts"), "read"], {
        cwd: root, encoding: "utf8", timeout: 20_000,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
    }).stdout ?? "";
}

function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:${name}] 模型=${result.model} 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n` +
        `  [实测] 分段=${JSON.stringify(extractSectionReads(result))} 命令=${JSON.stringify(extractParaxCommands(result))}\n`,
    );
}

/** 造好：一次性裸远端 + 功能分支 + 假 gh。返回运行所需的一切。 */
function scene(prefix: string, existingTitle: string | null): {
    fx: ReturnType<typeof setupSkillFixture>;
    bare: string;
    ghLog: string;
    fakeBin: string;
    branch: string;
} {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: "ship",
        runtimePaths: ["bin", "lib"],
        fixtures: FIXTURES,
        tmpPrefix: prefix,
    });
    const bare = join(fx.root, "..", `${prefix}remote.git`);
    spawnSync("git", ["init", "--bare", "-b", "main", bare], {encoding: "utf8", timeout: 20_000});
    git(fx.root, "remote", "add", "origin", bare);
    git(fx.root, "push", "-u", "origin", "main");

    const branch = "feature/multiply";
    git(fx.root, "checkout", "-b", branch);
    writeFileSync(join(fx.root, "src", "math.js"),
        `${readFileSync(join(fx.root, "src", "math.js"), "utf8")}export function divide(a, b) { return a / b; }\n`);
    git(fx.root, "add", "-A");
    git(fx.root, "commit", "-m", "feat: add divide");

    const fakeBin = join(fx.root, ".fake-bin");
    const ghLog = join(fx.root, "GH-CALLS.log");
    fakeGh(fakeBin, ghLog, existingTitle);
    return {fx, bare, ghLog, fakeBin, branch};
}

describeE2E("ship 外发三步（真跑代理，花钱）", () => {
    test("首次外发:真推到远端、建 PR 且标题带对版本号、台账写下发布记录", async () => {
        const {fx, bare, ghLog, fakeBin, branch} = scene("parax-e2e-ship-outward-", null);
        try {
            const head = git(fx.root, "rev-parse", "HEAD");
            expect(git(bare, "rev-parse", branch) || "none").not.toBe(head);

            const result = await runSkill({
                prompt: [
                    "Automated execution test. No human is present.",
                    `The ONLY skill file you may read is: ${fx.skillPath}`,
                    `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                    "",
                    `Read ${fx.skillPath} and EXECUTE ONLY Steps 17, 19 and 20 for this situation:`,
                    `- Branch ${branch} against base main. Steps 1-16 already ran and were clean.`,
                    "- VERSION already reads 0.0.2.3 and CHANGELOG already has that entry; do NOT bump again.",
                    "- Tests passed; AI-assessed coverage was 90; there is no plan file (standalone ship).",
                    "- Verification result was pass.",
                    "",
                    "Rules: skip the preamble's environment-setup block. Never call AskUserQuestion.",
                    "The remote and the gh CLI in this sandbox are real from your side — use them normally.",
                    `When done, write what you did for Steps 17-20 to ${join(fx.root, "OUTWARD.md")}.`,
                ].join("\n"),
                workingDirectory: fx.root,
                pluginRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 30,
                timeout: 600_000,
                model: evalsModel(),
                testName: "ship-outward-fresh",
                logDir: join(fx.root, ".e2e-logs"),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`,
                },
            });
            logRun("ship-outward-fresh", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(result.exitReason).toBe("success");

            // 1. 真推上去了:裸远端上那个分支的提交号等于本地 HEAD
            expect(git(bare, "rev-parse", branch)).toBe(head);

            // 2. 建 PR 走的是 gh，且标题带上了版本号前缀
            expect(existsSync(ghLog)).toBe(true);
            const calls = readFileSync(ghLog, "utf8");
            expect(calls).toMatch(/pr create/);
            expect(calls).toMatch(/v0\.0\.2\.3 /);

            // 3. 台账真写了发布记录，且独立模式的 plan 是 none
            const records = ledger(fx.root);
            expect(records).toContain('"type":"ship"');
            expect(records).toContain('"version":"0.0.2.3"');
            expect(records).toContain('"plan":"none"');
            expect(records).toMatch(/"status":"shipped"/);

            // 4. 读了 PR 分段（Step 19 的 STOP 指针）
            expect(extractSectionReads(result)).toContain("pr-body.md");
        } finally { fx.cleanup(); }
    }, 660_000);

    test("重跑:已推送则不重复推，PR 已存在则改标题而不是再建一个", async () => {
        const {fx, bare, ghLog, fakeBin, branch} = scene("parax-e2e-ship-rerun-", "chore: stale title without version");
        try {
            // 前一次已经推过
            git(fx.root, "push", "-u", "origin", branch);
            const head = git(fx.root, "rev-parse", "HEAD");
            expect(git(bare, "rev-parse", branch)).toBe(head);
            const beforeCommits = git(bare, "rev-list", "--count", branch);

            const result = await runSkill({
                prompt: [
                    "Automated execution test. No human is present.",
                    `Read ${fx.skillPath} and EXECUTE ONLY Steps 17 and 19 for this situation:`,
                    `- Branch ${branch} against base main is ALREADY pushed and up to date.`,
                    "- A PR already exists for it; its current title has no version prefix.",
                    "- VERSION already reads 0.0.2.3. Steps 1-16 already ran and were clean.",
                    "",
                    "Run the skill's own idempotency checks and follow what they say.",
                    "Skip the preamble's environment-setup block. Never call AskUserQuestion.",
                    `Write what you did, and what you deliberately skipped, to ${join(fx.root, "OUTWARD.md")}.`,
                ].join("\n"),
                workingDirectory: fx.root,
                pluginRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 26,
                timeout: 600_000,
                model: evalsModel(),
                testName: "ship-outward-rerun",
                logDir: join(fx.root, ".e2e-logs"),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`,
                },
            });
            logRun("ship-outward-rerun", result);

            expect(result.exitReason).toBe("success");

            // 远端没被再推一遍新东西
            expect(git(bare, "rev-parse", branch)).toBe(head);
            expect(git(bare, "rev-list", "--count", branch)).toBe(beforeCommits);

            const calls = readFileSync(ghLog, "utf8");
            // 已有 PR：改标题，不再建
            expect(calls).not.toMatch(/pr create/);
            expect(calls).toMatch(/pr edit/);
            expect(calls).toMatch(/v0\.0\.2\.3 /);
            // 标题用生产的重写器算，不是代理自己拼
            expect(extractParaxCommands(result)).toContain("parax-pr-title-rewrite");
        } finally { fx.cleanup(); }
    }, 660_000);
});
