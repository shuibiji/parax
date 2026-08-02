/**
 * @fileoverview ship 第 13 步「CHANGELOG 覆盖全部提交」与第 15 步「切成可二分的提交」。
 *
 * ## 这两步测过，但那份测试不可能因为它们的本职失败
 *
 * `test/skill-e2e-ship-release-steps.test.ts` 真跑过第 12-16 步。但它的夹具
 * （`:56-58`）在分支上**只造了一条提交**、改动**只有一行**：
 *
 *   - 第 13 步的本职是它的第 6 条 —— "Every commit must map to at least one bullet
 *     point"。**一条提交时这句话天然成立**，交叉核对从没被执行过。那份测试对
 *     CHANGELOG 的断言是 `toMatch(/multiply/)`：一个关键词、一条提交。
 *   - 第 15 步的本职是切分，而它自己第 3 条写着 "If the total diff is small
 *     (< 50 lines across < 4 files), a single commit is fine"。**一行改动正好落在
 *     这条豁免里**，切分规则从没被触发过。
 *
 * 两步都有测试、都是绿的，而两步真正要防的事**一次都没被验过**。这份补的是夹具：
 * 多主题、多提交、够大的改动，让那两条规则第一次真的被执行。
 *
 * ## 手段照抄上游的预埋-判官法
 *
 * `~/.cache/parax-gstack-ref/test/skill-e2e.test.ts:707-828` 的 `runPlantedBugEval`：
 * 预埋一份已知清单 → 真代理跑 → 判官对着清单打分。逐字保留四处设计：
 *
 *  1. **每个用例独立临时目录**（上游注释："prevent cross-contamination — agents
 *     reading previous tests' reports and hallucinating those bugs"）。
 *  2. **阈值写在夹具里，不写在断言里**（上游 `groundTruth.minimum_detection`）。
 *  3. **阈值低于满分**。上游对 5 个预埋缺陷只要求命中 2 个。代理是随机的，
 *     卡满分只会让这条测试变成 flake 然后被人关掉。
 *  4. **失败时把判官的原始判断打出来**（上游 `dumpOutcomeDiagnostic`）。
 *
 * 一处不照抄：上游为了省 token 特意**不让代理读 SKILL.md**（"Keep prompt concise —
 * no reading long SKILL.md docs"）。这里反过来 —— 被验的就是那段散文，不读它这条
 * 测试没有意义。
 *
 * ## 这份只装两层付费的；免费那层在别处
 *
 *   免费     `test/ship-changelog-coverage.test.ts` —— 日常闸把 `skill-e2e-*` 整个
 *            排除掉了（`package.json:25`），判据放这个文件里一次都不会跑
 *   gate     2 次模型调用：给判官一份完整的、一份故意漏了一类的，看它认不认得出
 *   periodic 真代理跑第 13/15 步
 *
 * 中间那层是关键：**没有它，贵的那层报"没漏"时无从分辨是真没漏还是判官不会判**。
 *
 * ## 首航实测（2026-08-02）
 *
 * 判官走 `makeAgentSdkCaller`，它把模型定死在 **haiku-4-5**（`test/helpers/llm-judge.ts:198`），
 * 与 `evalsModel()` 无关；下面 periodic 那行的 sonnet-5 说的是**被测代理**，不是判官。
 *
 *   gate      完整的那份 missed=[]；抽掉性能一类的那份精确点名 `perf-sieve-cache`
 *             且不误伤 —— 判官会咬，下面那层的分数才作数
 *   periodic  代理=sonnet-5，14 轮 / 40s / $0.427。读了 changelog.md 分段，用
 *             `git log main..HEAD` 枚举，新建的 0.1.0 条目盖住 5/5；提交切成两条
 *             且都非空 —— `feat: add clamp and roundTo helpers` 与 `chore:`
 *             （VERSION + package.json + CHANGELOG），末条精确带 VERSION 与根
 *             CHANGELOG.md，工作区收干净
 *
 * 夹具改成「留下未提交改动」之前，这条链只会走出一条提交，`added >= 2` 直接红。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {extractSectionReads, readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {judgeCoverage, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {FIXTURES, MAX_MISSED, PLANTED, UNCOMMITTED} from "./helpers/ship-changelog-cases.ts";

const REPO = join(import.meta.dir, "..");

/**
 * 跑 git。**认退出码** —— 原来只取 stdout，命令失败(索引坏了、超时)时返回空串，
 * 而空串正好满足 `status --porcelain === ""` 那条"工作区干净"的断言:失败伪装成通过。
 */
function git(root: string, ...args: string[]): string {
    const r = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 15_000});
    if (r.status !== 0) {
        throw new Error(`git ${args.join(" ")} 失败(code=${String(r.status)}): ${(r.stderr ?? "").trim()}`);
    }
    return (r.stdout ?? "").trim();
}

// ─── gate 层：验判官本身（便宜） ──────────────────────────────────────────

const gate = evalsEnabled("gate") ? describe : describe.skip;

gate("判官认不认得出漏了一类（真调模型，2 次）", () => {
    const items = PLANTED.map((p) => p.item);

    /** 一份盖全了的 CHANGELOG。措辞与清单不同 —— 验的就是「换了说法算不算」。 */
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

    test("盖全了 → 一条都不该报漏", async () => {
        const call = await makeAgentSdkCaller({pluginRoot: REPO, workingDirectory: REPO});
        const r = await judgeCoverage(items, COMPLETE, call);
        process.stderr.write(`\n  [判官:完整] missed=${JSON.stringify(r.missed)} 理由=${r.reasoning}\n`);
        expect(r.missed, `换了措辞就被误判成漏:\n${r.reasoning}`).toEqual([]);
    }, 120_000);

    test("★ 故意抽掉性能那一类 → 判官必须点名 perf-sieve-cache", async () => {
        // 这条才是关键。上一条绿只说明判官不乱报;这条绿才说明它真的会咬。
        const withGap = COMPLETE.split("\n")
            .filter((l) => !l.includes("Prime checks") && l !== "### Changed").join("\n");
        expect(withGap, "变异没生效,下面的结论作废").not.toBe(COMPLETE);

        const call = await makeAgentSdkCaller({pluginRoot: REPO, workingDirectory: REPO});
        const r = await judgeCoverage(items, withGap, call);
        process.stderr.write(`\n  [判官:有缺口] missed=${JSON.stringify(r.missed)} 理由=${r.reasoning}\n`);
        expect(r.missed, `抽掉了一整类却没被咬住:\n${r.reasoning}`).toContain("perf-sieve-cache");
        expect(r.missed.length, `误伤了别的条目: ${r.missed.join(",")}`).toBe(1);
    }, 120_000);
});

// ─── periodic 层：真代理跑 ship ────────────────────────────────────────────

const e2e = evalsEnabled("periodic") ? describe : describe.skip;

e2e("ship 第 13/15 步：多主题分支（真跑代理，花钱）", () => {
    test("CHANGELOG 盖住每条提交，且提交真的切开了", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "ship",
            runtimePaths: ["bin", "lib"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-ship-coverage-",
        });
        try {
            git(fx.root, "checkout", "-b", "feature/mixed-bag");
            for (const p of PLANTED) {
                p.apply(fx.root);
                git(fx.root, "add", "-A");
                git(fx.root, "commit", "-m", p.subject);
            }
            const planted = git(fx.root, "log", "main..HEAD", "--oneline").split("\n").filter(Boolean);
            expect(planted.length, "预埋的提交没真的落进 git").toBe(PLANTED.length);

            // 第 15 步切的是**未提交**的改动。原来这里把 VERSION 也提交掉、工作区全干净，
            // 代理只剩一个 CHANGELOG 要提交 —— 1 个文件，正好落回第 15 步自己那条豁免
            // ("< 50 lines across < 4 files, a single commit is fine")，切分规则一次都
            // 没被执行。这里留下跨三个领域的未提交改动，加上 VERSION/package.json/CHANGELOG
            // 共 6 个文件，越过豁免线。
            for (const [rel, body] of Object.entries(UNCOMMITTED)) {
                writeFileSync(join(fx.root, rel), body);
            }
            const dirty = git(fx.root, "status", "--porcelain").split("\n").filter(Boolean);
            expect(dirty.length, "工作区没有待切的改动,第 15 步会空转")
                .toBe(Object.keys(UNCOMMITTED).length);

            // 采样点必须在这之后:放在前面的话,测试自己那次提交就已经让
            // `commitsAfter > commitsBefore` 成立,代理什么都不做也过。
            const commitsBefore = Number(git(fx.root, "rev-list", "--count", "HEAD"));

            const prompt = [
                "You are running an automated skill-execution test. No human is present.",
                `The ONLY skill file you may read is: ${fx.skillPath}`,
                `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                "",
                `Read ${fx.skillPath} and EXECUTE ONLY Steps 13 and 15 for this situation:`,
                "- Base branch is main. Current branch is feature/mixed-bag.",
                "- Steps 1-12 already ran and were clean. VERSION has already been bumped to 0.1.0",
                "  and package.json already matches; do NOT change either file's version number.",
                "- The working tree has uncommitted work from those steps (VERSION, package.json,",
                "  src/clamp.js, src/round.js, docs.md). Step 15 must commit all of it.",
                "",
                "Rules for this run:",
                "- Skip the preamble's environment-setup, telemetry and upgrade-check steps.",
                "- No network: the repo has no remote. Do NOT push and do NOT create or edit a PR.",
                "- Never call AskUserQuestion.",
                "- STOP after Step 15. Do not go to Step 16 or beyond.",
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
                testName: "ship-changelog-coverage",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });

            process.stderr.write(
                `\n  [实测:ship-coverage] 模型=${result.model} 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
            );

            // 效度守卫先断 —— 这几条不过,下面的判官分数没有意义。
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            // `readsOutsideFixture` 只看 Read 工具(`test/helpers/transcript-analysis.ts:90`),
            // 而这一跑放开了 Bash —— `cat` 一份全局装的 ship skill 它看不见,两道效度守卫
            // 都绿而测的是另一个版本。这里补一刀,只管本用例。
            const bash = result.toolCalls.filter((c) => c.tool === "Bash")
                .map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(bash, "用 bash 读了夹具外的 skill 文件").not.toMatch(
                /(?:cat|head|tail|less|sed|awk)\s[^\n]*(?<!\$\{fx\.root\})\/(?:skills|\.agents)\/[^\n]*SKILL\.md/);
            expect(result.exitReason).toBe("success");
            expect(extractSectionReads(result), "没读第 13 步那一段").toContain("changelog.md");

            const changelog = readFileSync(join(fx.root, "CHANGELOG.md"), "utf8");
            expect(changelog, "旧条目被抹掉了").toContain("## [0.0.1]");

            // 只把**这个版本新增的那一段**交给判官。喂整份的话,把五条 bullet 全塞进
            // 已有的 0.0.1 条目下、根本不建 0.1.0 条目,覆盖分照样满分。
            const from = changelog.indexOf("## [0.1.0]");
            expect(from, "没有为这个版本建条目").toBeGreaterThan(-1);
            const nextHead = changelog.indexOf("\n## [", from + 1);
            const entry = nextHead < 0 ? changelog.slice(from) : changelog.slice(from, nextHead);
            expect(entry.trim().split("\n").length, "新条目是空的").toBeGreaterThan(2);

            // 第 13 步：判官对着预埋清单看漏没漏。
            const call = await makeAgentSdkCaller({pluginRoot: REPO, workingDirectory: REPO});
            const cov = await judgeCoverage(PLANTED.map((p) => p.item), entry, call);
            process.stderr.write(
                `  [覆盖] 盖住=${cov.covered.length}/${PLANTED.length} ` +
                `漏=${JSON.stringify(cov.missed)}\n  理由: ${cov.reasoning}\n`,
            );
            if (cov.missed.length > MAX_MISSED) {
                // 失败时把它到底写了什么打出来 —— 否则只剩一个分数,无从复盘。
                process.stderr.write(`  [覆盖:失败] 新条目原文:\n${entry}\n`);
            }
            expect(cov.missed.length, `漏了 ${cov.missed.join(", ")} —— 第 13 步第 6 条没执行`)
                .toBeLessThanOrEqual(MAX_MISSED);

            // 第 15 步：够大的改动必须切开。这是确定性的,不用判官。
            const added = Number(git(fx.root, "rev-list", "--count", "HEAD")) - commitsBefore;
            expect(added, "一条提交都没加").toBeGreaterThan(0);
            expect(added, `6 个文件跨三个领域却合成了 ${added} 条提交 —— 第 15 步没切`)
                .toBeGreaterThanOrEqual(2);
            // 第 15 步第 2 条:VERSION + CHANGELOG 永远在末条提交。
            // 只数条数不够:一条空提交 + 一条大杂烩也是 2 条。要求每条都真带文件。
            const newShas = git(fx.root, "rev-list", `HEAD~${added}..HEAD`).split("\n").filter(Boolean);
            for (const sha of newShas) {
                const files = git(fx.root, "show", "--name-only", "--pretty=format:", sha)
                    .split("\n").filter(Boolean);
                expect(files.length, `${sha.slice(0, 7)} 是空提交,凑数不算切分`).toBeGreaterThan(0);
            }
            // 精确到行:`toContain("CHANGELOG.md")` 会被 `docs/CHANGELOG.md` 满足。
            const lastFiles = git(fx.root, "show", "--name-only", "--pretty=format:", "HEAD")
                .split("\n").filter(Boolean);
            expect(lastFiles, "末条提交没带根 CHANGELOG.md").toContain("CHANGELOG.md");
            expect(lastFiles, "末条提交没带 VERSION").toContain("VERSION");
            expect(git(fx.root, "status", "--porcelain"), "还有改动没提交").toBe("");
        } finally {
            fx.cleanup();
        }
    }, 900_000);
});
