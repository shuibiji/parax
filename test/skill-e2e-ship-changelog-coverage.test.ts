/**
 * @fileoverview 验证 Ship 的多提交 CHANGELOG 覆盖和提交拆分
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {extractSectionReads, readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {judgeCoverage, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {FIXTURES, PLANTED, UNCOMMITTED} from "./helpers/ship-changelog-cases.ts";

const REPO = join(import.meta.dir, "..");

/**
 * 在夹具仓库中执行 Git 命令
 * @param root 夹具仓库根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 15_000});
    if (result.status !== 0) {
        throw new Error(
            `git ${args.join(" ")} failed with code ${String(result.status)}: ${(result.stderr ?? "").trim()}`,
        );
    }
    return (result.stdout ?? "").trim();
}

const gate = evalsEnabled("gate") ? describe : describe.skip;

gate("coverage judge detects a missing changelog category", () => {
    const items = PLANTED.map((p) => p.item);

    /**
 * 覆盖全部预埋条目的 CHANGELOG 夹具
 */
    const COMPLETE = [
        "## [0.1.0] - 2026-08-02", "",
        "### Added",
        "- You can now multiply two numbers with `multiply()`.",
        "- Every helper is now listed in the README with what it does.", "",
        "### Fixed",
        "- Percentages of an empty total no longer come back as NaN.", "",
        "### Changed",
        "- Prime checks are dramatically quicker on repeat lookups.", "",
        "### Removed",
        "- The old unused addition helper is gone.",
    ].join("\n");

    test("accepts a semantically complete changelog", async () => {
        const call = await makeAgentSdkCaller({runtimeRoot: REPO, workingDirectory: REPO, model: evalsModel()});
        const result = await judgeCoverage(items, COMPLETE, call);
        process.stderr.write(
            `\n  [judge:complete] missed=${JSON.stringify(result.missed)} reasoning=${result.reasoning}\n`,
        );
        expect(result.missed, `Rewording produced false gaps:\n${result.reasoning}`).toEqual([]);
    }, 120_000);

    test("detects a removed changelog category", async () => {
        // 删除完整类别以校验判官确实能识别缺口
        const withGap = COMPLETE.split("\n")
            .filter((line) => !line.includes("Prime checks") && line !== "### Changed").join("\n");
        expect(withGap, "Coverage mutation did not apply").not.toBe(COMPLETE);

        const call = await makeAgentSdkCaller({runtimeRoot: REPO, workingDirectory: REPO, model: evalsModel()});
        const result = await judgeCoverage(items, withGap, call);
        process.stderr.write(
            `\n  [judge:gap] missed=${JSON.stringify(result.missed)} reasoning=${result.reasoning}\n`,
        );
        expect(result.missed, `Removed category was not detected:\n${result.reasoning}`)
            .toContain("perf-sieve-cache");
        expect(result.missed.length, `Unexpected gaps: ${result.missed.join(",")}`).toBe(1);
    }, 120_000);
});

const e2e = evalsEnabled("periodic") ? describe : describe.skip;

e2e("Ship steps 13 and 15 on a multi-topic branch", () => {
    test("Ship changelog coverage scenario 3", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "ship",
            runtimePaths: ["bin", "lib"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-ship-coverage-",
        });
        try {
            git(fx.root, "update-ref", "refs/remotes/origin/main", "HEAD");
            git(fx.root, "checkout", "-b", "feature/mixed-bag");
            for (const p of PLANTED) {
                p.apply(fx.root);
                git(fx.root, "add", "--", p.file);
                git(fx.root, "commit", "-m", p.subject);
            }
            const planted = git(fx.root, "log", "main..HEAD", "--oneline").split("\n").filter(Boolean);
            expect(planted.length, "Fixture commits were not created")
                .toBe(PLANTED.length);

            // 留下跨领域未提交改动以越过单提交豁免
            for (const [relativePath, body] of Object.entries(UNCOMMITTED)) {
                writeFileSync(join(fx.root, relativePath), body);
            }
            const dirty = git(fx.root, "status", "--porcelain").split("\n").filter(Boolean);
            expect(dirty.length, "Working tree has no changes for Step 15 to split")
                .toBe(Object.keys(UNCOMMITTED).length);

            // 在代理运行前记录提交数量
            const commitsBefore = Number(git(fx.root, "rev-list", "--count", "HEAD"));

            const prompt = [
                "You are running an automated skill-execution test. No human is present.",
                `Read ${fx.skillPath} and its required sections under ${fx.sectionsDir}.`,
                `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                "",
                `Read ${fx.skillPath} and EXECUTE ONLY Steps 13 and 15 for this situation:`,
                "- Base branch is main. Current branch is feature/mixed-bag.",
                "- Steps 1-12 already ran and were clean. VERSION has already been bumped to 0.1.0",
                "  and package.json already matches; do NOT change either file's version number.",
                "- The working tree has uncommitted work from those steps (VERSION, package.json,",
                "  src/clamp.js, src/round.js, docs.md). Step 15 must commit all of it.",
                "",
                "Rules for this run:",
                "- Skip the preamble's environment-setup, upgrade-check steps.",
                "- No network: the repo has no remote. Do NOT push and do NOT create or edit a PR.",
                "- Never call AskUserQuestion.",
                "- STOP after Step 15. Do not go to Step 16 or beyond.",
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
                testName: "ship-changelog-coverage",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
            });

            process.stderr.write(
                `\n  [ship-coverage] model=${result.model} turns=${result.turnsUsed} ` +
                `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
            );

            // 先验证代理没有越出夹具
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            // Bash 读取不在 Read 工具检查范围内，因此单独检查命令文本
            const bash = result.toolCalls.filter((call) => call.tool === "Bash")
                .map((call) => String(call.input["command"] ?? "")).join("\n");
            expect(bash, "Bash read a Skill file outside the fixture").not.toMatch(
                new RegExp(String.raw`(?:cat|head|tail|less|sed|awk)\s[^\n]*(?<!${RegExp.escape(fx.root)})/(?:skills|\.agents)/[^\n]*SKILL\.md`));
            expect(result.exitReason).toBe("success");
            expect(extractSectionReads(result), "Step 13 section was not read")
                .toContain("changelog.md");

            const changelog = readFileSync(join(fx.root, "CHANGELOG.md"), "utf8");
            expect(changelog, "Existing changelog entry was removed").toContain("## [0.0.1]");

            // 只评估本次版本新增的 CHANGELOG 条目
            const from = changelog.indexOf("## [0.1.0]");
            expect(from, "Changelog entry for this version is missing").toBeGreaterThan(-1);
            const nextHead = changelog.indexOf("\n## [", from + 1);
            const entry = nextHead < 0 ? changelog.slice(from) : changelog.slice(from, nextHead);
            expect(entry.trim().split("\n").length, "New changelog entry is empty")
                .toBeGreaterThan(2);

            // 同时核对已提交和待提交的功能与文档，排除发布元数据
            const items = [
                ...PLANTED.map(({item}) => item),
                {id: "feat-clamp", text: "The new clamp() helper keeps a number within lower and upper bounds."},
                {id: "feat-round", text: "The new roundTo() helper rounds a number to a chosen number of decimal places."},
                {id: "docs-clamp-round", text: "The API documentation lists how to call clamp() and roundTo()."},
            ];
            const call = await makeAgentSdkCaller({runtimeRoot: REPO, workingDirectory: REPO, model: evalsModel()});
            const coverage = await judgeCoverage(items, entry, call);
            process.stderr.write(
                `  [coverage] covered=${coverage.covered.length}/${items.length} ` +
                `missed=${JSON.stringify(coverage.missed)}\n  reasoning: ${coverage.reasoning}\n`,
            );
            if (coverage.missed.length) {
                // 失败时保留被判定的完整条目
                process.stderr.write(`  [coverage:failed] entry:\n${entry}\n`);
            }
            expect(
                coverage.missed,
                `Missing entries: ${coverage.missed.join(", ")}`,
            ).toEqual([]);

            // 大规模跨领域改动必须拆为多条真实提交
            const added = Number(git(fx.root, "rev-list", "--count", "HEAD")) - commitsBefore;
            expect(added, "No commits were added").toBeGreaterThan(0);
            expect(added, `Six files across three areas were combined into ${added} commit(s)`)
                .toBeGreaterThanOrEqual(2);
            const newShas = git(fx.root, "rev-list", `HEAD~${added}..HEAD`).split("\n").filter(Boolean);
            for (const sha of newShas) {
                const files = git(fx.root, "show", "--name-only", "--pretty=format:", sha)
                    .split("\n").filter(Boolean);
                expect(files.length, `${sha.slice(0, 7)} is an empty commit`).toBeGreaterThan(0);
            }
            // VERSION 和根 CHANGELOG 必须位于最后一条提交
            const lastFiles = git(fx.root, "show", "--name-only", "--pretty=format:", "HEAD")
                .split("\n").filter(Boolean);
            expect(lastFiles, "Final commit does not contain root CHANGELOG.md")
                .toContain("CHANGELOG.md");
            expect(lastFiles, "Final commit does not contain VERSION").toContain("VERSION");
            expect(git(fx.root, "status", "--porcelain"), "Working tree still has changes").toBe("");
        } finally {
            fx.cleanup();
        }
    }, 900_000);
});
